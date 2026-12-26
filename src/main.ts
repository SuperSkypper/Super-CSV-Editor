import { processCsv } from "./ui/processCsv.ts";
import { registerReadingCards } from "./ui/readingCards.ts";
import { invalidateEmbedFile } from "./ui/embedDocument.ts";
import {
	Notice,
	Plugin,
	parseLinktext,
	type App,
	type EventRef,
	type TAbstractFile,
	TFile,
	TFolder,
} from "obsidian";
import { linkRename, retryRenameAccess, rewriteCsvLinks } from "./ui/renameLinks.ts";
import { detectDelimiter } from "./parser/detect.ts";
import { CsvSaveQueue, type CsvSource } from "./ui/saveQueue.ts";
import { CsvView, CSV_VIEW_TYPE } from "./ui/view.ts";
import { SuperCsvSettingTab } from "./settings.ts";
import { isCsvPath, CSV_EXTENSION } from "./ui/guard.ts";
import { CsvEmbedComponent, type EmbedRegistry } from "./ui/embed.ts";
import { csvViewFragment } from "./parser/savedViews.ts";
import { NEW_CSV_CONTENT, untitledCsvPath } from "./ui/csvPath.ts";
import { MIN_COLUMN_WIDTH } from "./ui/columns.ts";

export interface SuperCsvSettings {
	/** "auto" guesses the delimiter from the file contents. */
	delimiter: string;
	/** Whether columns auto-fit to their content width (up to maxColumnWidth). */
	autoFitColumns: boolean;
	/** Minimum column width in pixels. */
	minColumnWidth: number;
	/** Maximum column width in pixels. 0 means no limit. */
	maxColumnWidth: number;
	/**
	 * Whether an embed shows the "+ New row" / "+" strips. Off makes a
	 * `![[file.csv]]` inside a note read as a plain table; the buttons
	 * remain reachable from the cell and header context menus.
	 */
	embedShowAddButtons: boolean;
	/** Whether an embed shows the rows/columns/delimiter readout. */
	embedShowStatusBar: boolean;
	showLinkedMentions: boolean;
}

/** "add-row" → "Add row", so command names stay consistent. */
function humanize(id: string): string {
	const words = id.split("-");
	const [head, ...tail] = words;
	return `${head!.charAt(0).toUpperCase()}${head!.slice(1)} ${tail.join(" ")}`;
}

const DEFAULT_SETTINGS: SuperCsvSettings = {
	delimiter: "auto",
	autoFitColumns: true,
	minColumnWidth: MIN_COLUMN_WIDTH,
	maxColumnWidth: 0,
	// Minimal inside a note: the readout is workspace chrome and the
	// add-row strip is a full-view affordance.
	embedShowAddButtons: false,
	embedShowStatusBar: false,
	showLinkedMentions: true,
};

/**
 * `app.plugins` is not part of the public API surface, but it is the registry
 * the Settings → Community plugins screen itself drives. Obsidian exposes no
 * public equivalent for reloading a single plugin.
 */
interface PluginRegistry {
	disablePlugin(id: string): Promise<void>;
	enablePlugin(id: string): Promise<boolean | void>;
}

/**
 * `app.setting` is the Settings modal. Disabling the plugin tears its tab
 * down, and Obsidian never reopens it after `enablePlugin` — which is what
 * dropped the user out of the settings screen on restart. Reopening it is the
 * same trick the settings tab of the other Super plugins uses.
 */
interface SettingsManager {
	open?(): void;
	openTabById?(id: string): void;
}

/**
 * The options `Workspace.getRecentFiles` accepts. The method is not in the
 * public typings, but the Quick Switcher's recent list is built from it, so
 * only the members this plugin reads are declared here.
 */
interface RecentFilesOptions {
	showMarkdown?: boolean;
	showNonAttachments?: boolean;
	showNonImageAttachments?: boolean;
	showImages?: boolean;
	maxCount?: number;
}

export default class SuperCsvEditorPlugin extends Plugin {
	settings!: SuperCsvSettings;
	private renameQueue = Promise.resolve();
	private saveQueue!: CsvSaveQueue;
	private repaintLinksTimer: number | null = null;
	private restarting = false;
	private unloading = false;

	async onload(): Promise<void> {
		const loaded = (await this.loadData()) as (Partial<SuperCsvSettings> & { saveDelayMs?: number }) | null;
		if (loaded) delete loaded.saveDelayMs;
		this.settings = { ...DEFAULT_SETTINGS, ...loaded };
		this.saveQueue = new CsvSaveQueue(this.app.vault, message => { new Notice(message); });
		await this.saveData(this.settings);

		this.registerView(CSV_VIEW_TYPE, (leaf) => new CsvView(leaf, this));
		registerReadingCards(this);
		// Start saving while the host still owns the view, before an unawaited unload.
		this.registerDomEvent(document, "visibilitychange", () => {
			if (document.visibilityState === "hidden" && !this.unloading) void this.flushPendingSaves();
		});
		this.registerDomEvent(window, "pagehide", () => {
			if (!this.unloading) void this.flushPendingSaves();
		});
		this.addSettingTab(new SuperCsvSettingTab(this));

		// CSV files open in the grid rather than the raw text editor.
		this.registerExtensions(["csv"], CSV_VIEW_TYPE);
		this.patchRecentFiles();
		this.registerCsvViewLinks();

		this.registerCommands();

		// Right-click in the file explorer: offer to create a CSV in the
		// folder that was clicked (or next to the clicked file).
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file: TAbstractFile) => {
				menu.addItem((item) => {
					item
						.setSection("action-primary")
						.setTitle("New CSV")
						.setIcon("table")
						.onClick(() => void this.createCsv(file));
				});
			}),
		);

		// Re-colour the wikilinks in every open grid when the vault's link
		// resolution changes, so a link stops being grey the moment its note is
		// created (and starts being grey the moment its note is deleted) without
		// reopening the file. This is what Obsidian does for notes; without it
		// the grid would keep showing whatever was true when it was drawn.
		// Debounced so rapid metadataCache "resolved" bursts (startup, sync,
		// bulk edits) coalesce into one pass instead of scanning resolvedLinks
		// for every open CSV on each individual note save.
		const repaintLinks = (): void => {
			if (this.repaintLinksTimer !== null) {
				window.clearTimeout(this.repaintLinksTimer);
			}
			this.repaintLinksTimer = window.setTimeout(() => {
				this.repaintLinksTimer = null;
				for (const view of this.views()) {
					view.refreshLinks();
					view.refreshLinksPanel();
				}
				for (const embed of this.liveEmbeds) embed.refreshLinks();
			}, 300);
		};
		// Both registrations are guarded: a missing event API must never take the
		// whole plugin down over what is only a cosmetic refresh. An onload that
		// throws leaves the user with no CSV editor at all.
		const cache = this.app.metadataCache as unknown as {
			on?: (name: string, callback: () => void) => EventRef;
		};
		if (typeof cache.on === "function") {
			// 'resolved' fires once the link index is rebuilt after an add/remove
			// or a rename, which is exactly when an unresolved link changes state.
			this.registerEvent(cache.on("resolved", repaintLinks));
		}
		const vaultEvents = this.app.vault as unknown as {
			on?: (name: string, callback: (file: TFile) => void) => EventRef;
		};
		if (typeof vaultEvents.on === "function") {
			// A rename can leave the grid showing an old target; redraw from data.
			this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
				repaintLinks();
				if (!(file instanceof TFile) || file.extension.toLowerCase() !== "md" || !/\.md$/i.test(oldPath)) return;
				const { vault } = this.app;
				const rename = linkRename(oldPath, file.path,
					vault.getMarkdownFiles().filter(note => note !== file).map(note => note.path));
				for (const host of [...this.views(), ...this.liveEmbeds]) {
					const source = host.file?.path;
					if (source) host.renameLinks(value => rename(value, source));
				}
				const oldName = oldPath.slice(oldPath.lastIndexOf("/") + 1, -3).toLowerCase();
				const quotedName = oldName.replace(/"/g, '""');
				const files = vault.getFiles().filter(csv => isCsvPath(csv.path));
				this.renameQueue = this.renameQueue.then(async () => {
					for (const csv of files) {
						try {
							const update = (text: string): string => {
								if (!text.includes("[[")) return text;
								const delimiter = this.settings.delimiter === "auto" ? detectDelimiter(text) : this.settings.delimiter;
								return rewriteCsvLinks(text, delimiter, value => rename(value, csv.path));
							};
							let firstRead = true;
							await retryRenameAccess(async () => {
								if (vault.getAbstractFileByPath(csv.path) !== csv) return;
								const read = firstRead ? vault.cachedRead(csv) : vault.read(csv);
								firstRead = false;
								const text = await read;
								const lower = text.toLowerCase();
								if (!lower.includes(oldName) && !lower.includes(quotedName)) return;
								if (update(text) !== text) await processCsv(vault, csv, update);
							}, ms => new Promise(resolve => window.setTimeout(resolve, ms)));
						} catch (error) {
							new Notice(`Could not update links in ${csv.path} after renaming ${oldPath}. ${String(error)}`);
						}
					}
				});
			}));
			// Something outside Obsidian wrote to a CSV we have on screen (an
			// editor, a script, a sync client). Re-read it so the view and any
			// embeds of it stay truthful instead of showing stale rows.
			// The guard inside reloadFromDisk skips a grid with unsaved edits,
			// so this can never overwrite what the user is in the middle of.
			this.registerEvent(
				vaultEvents.on("modify", (file: TFile) => {
					void this.reloadFileFromDisk(file);
				}),
			);
		}


		// `![[file.csv]]` embeds are delegated to this plugin through the
		// embedRegistry, which is the only way to take over an embed: the public
		// API has no equivalent, and Obsidian would otherwise show its
		// "no handler" placeholder. The registered component mounts the same
		// GridController as the file view, so the embed is fully editable.
		const registry = (this.app as App & { embedRegistry?: EmbedRegistry }).embedRegistry;
		if (registry && !registry.isExtensionRegistered("csv")) {
			// Record that *we* added the registry entry. If another plugin
			// registered a "csv" embed first, `onunload` must leave it alone —
			// unregistering it would silently kill embeds for that plugin the
			// moment this one is disabled.
			this.registeredEmbedExtension = true;
			registry.registerExtension("csv", (context, file, subPath) => {
				return new CsvEmbedComponent(context.containerEl, this, file, {
					subpath: subPath,
					sourcePath: context.sourcePath,
				});
			});
		}

	}

	/** Keep Obsidian's native link routing and pass the CSV view through its open state. */
	private registerCsvViewLinks(): void {
		const workspace: { openLinkText: App["workspace"]["openLinkText"] } = this.app.workspace;
		const open = workspace.openLinkText;
		const openCsvView: typeof open = (linktext, sourcePath, newLeaf, openViewState) => {
			const { path, subpath } = parseLinktext(linktext);
			const fragment = csvViewFragment(subpath);
			if (!fragment || !path || (!isCsvPath(path) && !isCsvPath(this.app.metadataCache.getFirstLinkpathDest(path, sourcePath)?.path ?? ""))) {
				return open.call(workspace, linktext, sourcePath, newLeaf, openViewState);
			}
			return open.call(workspace, path, sourcePath, newLeaf, {
				...openViewState,
				state: { ...openViewState?.state, csvViewFragment: fragment, csvSourcePath: sourcePath },
			});
		};
		workspace.openLinkText = openCsvView;
		this.register(() => {
			if (workspace.openLinkText === openCsvView) workspace.openLinkText = open;
		});
	}

	/** Every embed currently on screen, so a settings toggle can reach them. */
	private liveEmbeds = new Set<CsvEmbedComponent>();

	trackEmbed(embed: CsvEmbedComponent): void {
		this.liveEmbeds.add(embed);
	}

	untrackEmbed(embed: CsvEmbedComponent): void {
		this.liveEmbeds.delete(embed);
	}

	/**
	 * Pushes the embed appearance settings onto the embeds already rendered.
	 *
	 * Without this a toggle would only affect embeds created afterwards, and
	 * the note the user is looking at would keep its old chrome until it
	 * happened to re-render.
	 */
	applyEmbedSettings(): void {
		for (const embed of this.liveEmbeds) {
			embed.applySettings({
				showAddButtons: this.settings.embedShowAddButtons,
				showStatus: this.settings.embedShowStatusBar,
			});
		}
	}

	/** Re-renders open views and embeds so new column width limits take effect immediately. */
	applyLinkedMentionsSetting(): void {
		for (const view of this.views()) view.applyLinkedMentionsSetting();
	}

	applyColumnWidthSettings(): void {
		this.refreshOpenGrids();
	}

	/**
	 * Makes CSVs show up in the Quick Switcher's recent files.
	 *
	 * Obsidian builds that list from `workspace.getRecentFiles`, and a `.csv`
	 * only comes back when the caller asks for non-image attachments — i.e. only
	 * when "Show attachments" is on. The Quick Switcher's "Show all file types"
	 * is applied AFTER the list is built, so with attachments off a CSV is
	 * dropped before that filter ever sees it, and the recents stay empty of
	 * CSVs even though typing their name finds them. Re-adding the CSVs the
	 * caller filtered out fixes exactly that and nothing else: every other
	 * attachment stays hidden, honouring the user's choice.
	 */
	private patchRecentFiles(): void {
		const workspace = this.app.workspace as unknown as {
			getRecentFiles?: (options?: RecentFilesOptions) => string[];
		};
		const original = workspace.getRecentFiles;
		if (typeof original !== "function") return;

		const bound = original.bind(workspace);
		const isCsv = (path: string): boolean =>
			path.toLowerCase().endsWith(`.${CSV_EXTENSION}`);
		workspace.getRecentFiles = (options?: RecentFilesOptions): string[] => {
			const result = bound(options);
			const max = options?.maxCount ?? 10;
			// The unfiltered list keeps recency order, so a CSV is spliced back
			// into its true position instead of being appended at the end.
			const full = bound({
				...options,
				showNonImageAttachments: true,
				maxCount: 200,
			});
			const kept = new Set(result);
			return full
				.filter((path) => kept.has(path) || isCsv(path))
				.slice(0, max);
		};

		this.register(() => {
			workspace.getRecentFiles = original;
		});
	}

	/**
	 * Disables and re-enables this plugin, which re-runs onload/onunload
	 * without restarting Obsidian. Pending edits are flushed first so a
	 * restart never discards the last cell the user typed.
	 */
	async restartPlugin(): Promise<void> {
		if (this.restarting) return;
		this.restarting = true;
		const registry = this.app as App & {
			plugins: PluginRegistry;
			setting?: SettingsManager;
		};
		const { id } = this.manifest;
		const tabs = this.app.workspace.getLeavesOfType(CSV_VIEW_TYPE).map(leaf => ({
			leaf,
			state: leaf.getViewState(),
		}));
		try {
			if (!await this.flushPendingSaves()) {
				new Notice("The plugin could not restart because a CSV still has unsaved edits.");
				return;
			}
			// Keep the leaves in place while closing their views. Obsidian reacts
			// to view registration changes by reloading matching leaves itself.
			for (const { leaf } of tabs) await leaf.setViewState({ type: "empty" });
			await registry.plugins.disablePlugin(id);
			if (await registry.plugins.enablePlugin(id) === false) {
				throw new Error("Obsidian could not enable the plugin.");
			}
			for (const { leaf, state } of tabs) {
				if (leaf.getViewState().type === "empty") await leaf.setViewState(state);
			}
			registry.setting?.open?.();
			registry.setting?.openTabById?.(id);
			new Notice("Plugin restarted");
		} catch (error) {
			for (const { leaf, state } of tabs) {
				if (leaf.getViewState().type === "empty") {
					await leaf.setViewState(state).catch(() => {});
				}
			}
			new Notice(`Could not restart the plugin: ${error instanceof Error ? error.message : String(error)}`);
		} finally {
			this.restarting = false;
		}
	}

	private registerCommands(): void {
		const run = (fn: (view: CsvView) => void) => () => {
			// Only the CSV in front of the user. Running the command on every
			// open CSV meant an edit in one tab silently rewrote the others.
			const view = this.activeView();
			if (view) fn(view);
		};

		const commands: Array<[string, (view: CsvView) => void]> = [
			["add-row", (v) => v.addRow()],
			["remove-row", (v) => v.removeRow()],
			["add-column", (v) => v.addColumn()],
			["remove-column", (v) => v.removeColumn()],
			["move-row-up", (v) => v.moveRowUp()],
			["move-row-down", (v) => v.moveRowDown()],
			["move-column-left", (v) => v.moveColumnLeft()],
			["move-column-right", (v) => v.moveColumnRight()],
			["edit-cell", (v) => v.editFocusedCell()],
			["undo", (v) => v.undo()],
			["redo", (v) => v.redo()],
		];

		for (const [name, fn] of commands) {
			this.addCommand({
				id: name,

				name: humanize(name),
				callback: run(fn),
			});
		}

		this.addCommand({
			id: "save-csv",
			name: "Save CSV now",
			callback: () => {
				void (async () => {
					for (const view of this.views()) await this.saveView(view);
				})();
			},
		});

		this.addCommand({
			id: "create-csv",
			name: "Create new CSV",
			callback: () => {
				void this.createCsv();
			},
		});

	}

	/**
	 * Creates a new sheet and opens it in the grid.
	 *
	 * The only command that does not act on an open CSV — it is how a user gets
	 * a first one. Follows Obsidian's own "new file" behaviour: no prompt, the
	 * file is `Untitled.csv` (bumped to `Untitled 2.csv`, … when one already
	 * exists) in the folder of the file in front of the user, and it opens on a
	 * 1x1 sheet so there is a cell to click rather than an empty pane.
	 */
	private async createCsv(target?: TAbstractFile): Promise<void> {
		let folderPath = "";
		if (target) {
			folderPath =
				target instanceof TFolder ? target.path : (target.parent?.path ?? "");
		} else {
			const active = this.app.workspace.getActiveFile();
			folderPath = active?.parent?.path ?? "";
		}

		const path = untitledCsvPath(
			(candidate) => this.app.vault.getAbstractFileByPath(candidate) !== null,
			folderPath,
		);

		try {
			await this.app.vault.create(path, NEW_CSV_CONTENT);
		} catch (error) {
			new Notice(
				`Could not create ${path}: ${error instanceof Error ? error.message : String(error)}`,
			);
			return;
		}

		await this.app.workspace.openLinkText(path, "", false, {
			eState: { type: CSV_VIEW_TYPE },
		});
	}

	/**
	 * Redraws every open grid so link colouring reflects the current vault.
	 *
	 * Only presentation is redrawn: `refresh()` re-renders from the in-memory
	 * table, so no edit is lost and nothing is written to disk.
	 */
	private refreshOpenGrids(): void {
		for (const view of this.views()) view.refresh();
		for (const embed of this.liveEmbeds) embed.refresh();
	}

	/**
	 * Re-reads a CSV that changed on disk, into every view and embed showing it.
	 *
	 * Only CSVs are considered. A grid holding unsaved edits keeps them in place,
	 * and the save queue checks whether the data on disk has changed.
	 */
	private async reloadFileFromDisk(file: TFile): Promise<void> {
		if (!isCsvPath(file.path)) return;
		invalidateEmbedFile(file);
		for (const view of this.views()) {
			if (view.file?.path === file.path) await view.reloadFromDisk();
		}
		for (const embed of this.liveEmbeds) {
			if (embed.file.path === file.path) await embed.reloadFromDisk();
		}
	}

	/**
	 * Whether this instance registered the "csv" embed in the app-wide
	 * registry, so `onunload` knows it may remove it again.
	 */
	private registeredEmbedExtension = false;

	private views(): CsvView[] {
		return this.app.workspace
			.getLeavesOfType(CSV_VIEW_TYPE)
			.map((leaf) => leaf.view)
			.filter((view): view is CsvView => view instanceof CsvView);
	}

	/**
	 * The CSV the user is actually looking at.
	 *
	 * Edit commands used to loop over every open view, which meant "add row"
	 * silently added a row to CSVs in other tabs. The active leaf decides which
	 * file the user means; a side pane or a second column is still a CSV, so any
	 * visible CSV leaf counts, with the focused one first.
	 */
	private activeView(): CsvView | undefined {
		const active = this.app.workspace.getActiveViewOfType(CsvView);
		if (active) return active;
		// The user may be in another tab with the CSV in a side pane; any open
		// CSV leaf still counts, and the first one is a sane fallback.
		const leaves = this.app.workspace
			.getLeavesOfType(CSV_VIEW_TYPE)
			.filter((leaf) => leaf.view instanceof CsvView);
		const first = leaves[0];
		return first ? (first.view as CsvView) : undefined;
	}

	private async flushPendingSaves(): Promise<boolean> {
		const views = this.views();
		for (const view of views) view.commitPendingEdit();
		const embeds = Array.from(this.liveEmbeds, embed => embed.flushPendingEdits());
		await Promise.all(views.map(view => this.saveView(view)));
		return (await Promise.all(embeds)).every(Boolean) && views.every(view => !view.isDirty());
	}

	requestSave(view: CsvView): void {
		if (!this.unloading) void this.saveView(view);
	}

	saveView(source: CsvSource): Promise<boolean> {
		return this.saveQueue.save(source);
	}

	onunload(): void {
		this.unloading = true;
		if (this.repaintLinksTimer !== null) {
			window.clearTimeout(this.repaintLinksTimer);
			this.repaintLinksTimer = null;
		}
		const registry = (this.app as App & { embedRegistry?: EmbedRegistry }).embedRegistry;
		// Only remove the entry this instance added — see the note where it is
		// registered.
		if (registry && this.registeredEmbedExtension) {
			registry.unregisterExtension("csv");
			this.registeredEmbedExtension = false;
		}
		// Obsidian does not await onunload, so start flushing queued edits here.
		void this.flushPendingSaves();
	}
}
