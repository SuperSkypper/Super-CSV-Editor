import { acquireEmbedFile, releaseEmbedFile } from "./embedDocument.ts";
import { Component, type TFile } from "obsidian";
import type { CsvTable } from "../parser/csv.ts";
import { configuredViews, csvViewFragment, findNamedView, ORIGINAL_VIEW_NAME, viewWithSharedColumns } from "../parser/savedViews.ts";
import type { EmbedDocument } from "./embedDocument.ts";
import { EDITOR_SELECTOR, GridController } from "./grid.ts";
import type SuperCsvEditorPlugin from "../main.ts";

/**
 * The embed of a `![[file.csv]]` link. Obsidian calls the factory registered
 * with `embedRegistry.registerExtension("csv", ...)` and renders whatever this
 * component mounts.
 *
 * It mounts the same `GridController` the standalone file view uses, so the
 * embed is not a preview: it has inline editing, keyboard navigation,
 * multi-selection, clipboard, undo/redo, sorting, column drag/resize and
 * clickable wikilinks, and it writes back to the CSV file. Editing it here
 * therefore behaves exactly like opening the file in its own tab.
 */
/**
 * Cancels a mousedown inside an embed, so the events never reach the
 * `![[file.csv]]` anchor Obsidian wraps it in and the hover-preview popover
 * does not open over the table.
 *
 * The cell editor is exempt. preventDefault on a mousedown inside a <textarea>
 * stops the browser placing the caret where the user clicked, which made
 * clicking a cell put the cursor at the start of the value; typing then
 * overwrote the wrong end of it.
 */
export function guardEmbedMouse(event: MouseEvent): void {
	if ((event.target as HTMLElement | null)?.closest(EDITOR_SELECTOR)) return;
	event.preventDefault();
	event.stopPropagation();
}

/**
 * Cancels selectstart for the same reason as guardEmbedMouse: a drag that
 * began inside the embed must not extend a text selection out into the
 * surrounding markdown. The editor is exempt — the user has to be able to
 * select the text they are editing.
 */
export function guardEmbedSelectStart(event: Event): void {
	if ((event.target as HTMLElement | null)?.closest(EDITOR_SELECTOR)) return;
	event.preventDefault();
}

export class CsvEmbedComponent extends Component {
	private source?: ReturnType<typeof acquireEmbedFile>;
	private loading?: Promise<void>;
	private unloaded = false;
	private grid: GridController | null = null;
	/** The CSV this embed renders; read by the plugin to match disk changes. */
	readonly file: TFile;
	private readonly fragment: string;

	constructor(
		private containerEl: HTMLElement,
		private plugin: SuperCsvEditorPlugin,
		file: TFile,
		private options: { subpath?: string; sourcePath?: string } = {},
	) {
		super();
		this.file = file;
		this.fragment = csvViewFragment(options.subpath);
	}

	override onload(): void {
		// The plugin needs to reach this embed when a settings toggle flips,
		// so it has to know which components are alive.
		this.unloaded = false;
		this.plugin.trackEmbed(this);
		if (this.fragment && this.options.sourcePath) {
			const note = this.plugin.app.vault.getAbstractFileByPath?.(this.options.sourcePath);
			if (note) {
				this.registerEvent(this.plugin.app.vault.on("rename", file => {
					if (file !== note) return;
					this.options.sourcePath = file.path;
					const grid = this.grid;
					if (!grid) return;
					this.syncNamedView(grid);
				}));
			}
		}
		void this.loadFile();
	}

	override onunload(): void {
		this.unloaded = true;
		if (this.source) releaseEmbedFile(this.file);
		this.source = undefined;
		this.plugin.untrackEmbed(this);
		void this.flushPendingEdits();
		this.grid?.dispose();
		this.grid = null;
	}

	/**
	 * The embedRegistry contract calls `loadFile` when rendering the embed.
	 * It mirrors the built-in file-embed fallback, so this method must exist.
	 */
	loadFile(): Promise<void> {
		if (this.grid || this.unloaded) return Promise.resolve();
		return this.loading ??= this.mountGrid().finally(() => { this.loading = undefined; });
	}

	private async mountGrid(): Promise<void> {
		try {
			const source = this.source ??= acquireEmbedFile(this.file);
			const document = await source.document(this.plugin.settings.delimiter, () => this.plugin.app.vault.read(this.file));
			if (this.source !== source || this.unloaded) return;
			const grid = new GridController(this.containerEl, this.plugin.app, {
				onChange: () => { void this.plugin.saveView(grid); },
				getSourcePath: () => this.file.path,
				getUnavailableMessage: table => this.unavailableView(table),
				getColumnWidthLimits: () => ({
					autoFit: this.plugin.settings.autoFitColumns,
					min: this.plugin.settings.minColumnWidth,
					max: this.plugin.settings.maxColumnWidth,
				}),
			});
			grid.file = this.file;
			this.containerEl.addClass("super-csv-editor-embed");
			// Obsidian's Live Preview embed widget wires a click handler
			// (`hookClickHandler`) that SELECTS the whole embed unless an
			// ancestor of the click carries `interactive-child`. Selecting it
			// centered the note on the embed and revealed the `![[file.csv]]`
			// link, shoving the table down — the reported "click a cell and it
			// grabs the wikilink" bug. This is the same marker the built-in
			// Bases embed puts on itself, and it is what makes a custom embed
			// own its clicks the way an image embed already does.
			this.containerEl.addClass("interactive-child");
			// Obsidian renders `![[file.csv]]` embeds inside an <a> wrapper with
			// the file's own href. Events inside the grid were bubbling up to
			// that anchor: the link text got selected/highlighted and a stray
			// click could navigate. The grid handles its own input; the
			// note-level link must never see it.
			//
			// preventDefault on mousedown also stops Obsidian from opening its
			// hover-preview popover, which was the reported bug: clicking a
			// cell to edit triggered the preview widget (showing the link text
			// and pushing the table down). Cells' own mousedown listeners run
			// first — they are deeper in the tree — so selection and editing
			// are unaffected.
			this.registerDomEvent(this.containerEl, "mousedown", guardEmbedMouse);
			this.registerDomEvent(this.containerEl, "click", (event) =>
				event.stopPropagation(),
			);
			this.registerDomEvent(this.containerEl, "selectstart", guardEmbedSelectStart);
			grid.mount();
			this.loadGrid(grid, document);
			this.grid = grid;
		} catch {
			// A read failure leaves the embed empty; the user can open the file.
		}
	}

	private linkedView(table: CsvTable) {
		if (!this.fragment) return;
		const views = configuredViews(table.savedViews);
		const view = findNamedView(views, this.fragment);
		return view && viewWithSharedColumns(view, views[0]?.sharedVirtualColumns);
	}

	private unavailableView(table: CsvTable): string | undefined {
		if (!this.fragment || this.fragment.toLowerCase() === ORIGINAL_VIEW_NAME.toLowerCase() || this.linkedView(table)) return;
		return "View “" + this.fragment + "” was not found.";
	}

	private loadGrid(grid: GridController, document: EmbedDocument): void {
		const selected = this.linkedView(document.table);
		grid.loadText(document.text, this.plugin.settings.delimiter, {
			showStatus: this.plugin.settings.embedShowStatusBar,
			showAddButtons: this.plugin.settings.embedShowAddButtons,
			document,
			view: {
				selected,
				allFilters: selected && document.table.savedViews?.[0]?.allViewFilters,
				sourcePath: this.options.sourcePath,
			},
		});
	}

	private syncNamedView(grid: GridController): void {
		const table = grid.getTable();
		const selected = this.linkedView(table);
		grid.setSavedView(selected, selected && table.savedViews?.[0]?.allViewFilters, this.options.sourcePath);
	}

	/**
	 * Applies the embed appearance settings to an already-rendered grid, so a
	 * toggle in Settings does not need the note to be reopened.
	 */
	applySettings(options: { showAddButtons: boolean; showStatus: boolean }): void {
		const grid = this.grid;
		if (!grid) return;
		grid.applyChrome(options);
	}

	/** Redraws from the in-memory table, e.g. when column width settings changed. */
	refresh(): void {
		this.grid?.refresh();
	}

	/** Updates wikilink resolved/unresolved styling in place without rebuilding the table. */
	renameLinks(rewrite: (value: string) => string): void {
		this.grid?.renameLinks(rewrite);
	}

	refreshLinks(): void {
		this.grid?.refreshLinks();
	}

	/**
	 * Pulls the file's on-disk contents into the embed's grid, because another
	 * program wrote to it. Returns false when the grid held unsaved edits.
	 */
	async reloadFromDisk(): Promise<boolean> {
		const grid = this.grid;
		if (!grid || !this.source) return false;
		const document = await this.source.document(this.plugin.settings.delimiter, () => this.plugin.app.vault.read(this.file));
		if (this.grid !== grid) return false;
		const wasUnavailable = !!this.unavailableView(grid.getTable());
		if (!grid.reload(document.text, document)) return false;
		this.syncNamedView(grid);
		if (wasUnavailable !== !!this.unavailableView(grid.getTable())) grid.refresh();
		return true;
	}

	async flushPendingEdits(): Promise<boolean> {
		const grid = this.grid;
		if (!grid) return true;
		grid.commitPendingEdit();
		await this.plugin.saveView(grid);
		return !grid.isDirty();
	}
}

export interface EmbedRegistryContext {
	sourcePath: string;
	containerEl: HTMLElement;
}

export interface EmbedRegistry {
	isExtensionRegistered(ext: string): boolean;
	registerExtension(
		ext: string,
		factory: (context: EmbedRegistryContext, file: TFile, subPath?: string) => Component,
	): void;
	unregisterExtension(ext: string): void;
}
