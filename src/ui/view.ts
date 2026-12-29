import { processCsv } from "./processCsv.ts";
import {
	EditableFileView,
	FuzzySuggestModal,
	Menu,
	Notice,
	Scope,
	TFile,
	setIcon,
	type TAbstractFile,
	type ViewStateResult,
	type WorkspaceLeaf,
} from "obsidian";
import { isCsvPath, csvGuardMessage, CSV_EXTENSION } from "./guard.ts";
import { GridController, CSV_VIEW_TYPE } from "./grid.ts";
import { LinksPanel } from "./linksPanel.ts";
import { columnCount, parseCsv, writeCsvViews, type CsvTable } from "../parser/csv.ts";
import { editCombinedCsv, type CombinedCellOrigin } from "../parser/combinedCsv.ts";
import { setCell } from "../parser/table.ts";
import { detectDelimiter } from "../parser/detect.ts";
import { availableViewName, configuredViews, csvViewFragment, displayedViewColumns, findNamedView, INITIAL_VIEW_NAME, ORIGINAL_VIEW_NAME, orderedViewColumnIndexes, savedViewFilter, setViewSourcePaths, viewColumn, viewColumnKey, viewColumns, viewColumnTypes, viewGroups, viewGroupSettings, viewSorts, viewSortSettings, viewWithSharedColumns, type SharedVirtualColumn, type VirtualColumnContents, type ButtonOptions, type SavedCsvView, type ViewColumnReference, type ViewColumnType, type ViewOrderRule } from "../parser/savedViews.ts";
import type { FilterGroup } from "../parser/viewFilters.ts";
import { columnLabel, columnPresentation } from "./columnPresentation.ts";
import { mountOrderingControls, type OrderingKind } from "./viewOrdering.ts";
import { wirePropertyReorder } from "./propertyReorder.ts";
import { mountViewFilters } from "./viewFilterMenu.ts";
import { compileObsidianFormula } from "./obsidianFormula.ts";
import { mountPropertyAutosave } from "./propertyAutosave.ts";
import { compileRowButton } from "./rowButton.ts";
import { createFormulaInput } from "./formulaInput.ts";
import { mountButtonEditor } from "./viewButtonEditor.ts";
import { BUTTON_ICON, FORMULA_ICON, formulaSources, namedFormulaSources } from "./logDuration.ts";
import type SuperCsvEditorPlugin from "../main.ts";

export { CSV_VIEW_TYPE };

const ORIGINAL_VIEW = Symbol("Original");
type ViewSelection = string | typeof ORIGINAL_VIEW;

interface PendingViewState {
	file: unknown;
	selection?: ViewSelection;
	fragment?: string;
	sourcePath?: string;
	/** CSV sources kept in the workspace layout by earlier versions, before they moved into the CSV. */
	legacySources?: { additional: Map<string, string[]>; hidden: Map<string, string[]> };
}

interface CsvSourceChange {
	file: TFile;
	before: string;
	after: string;
}

class CsvSourcePicker extends FuzzySuggestModal<TFile> {
	constructor(app: CsvView["app"], private readonly files: TFile[], private readonly choose: (file: TFile) => void) {
		super(app);
		this.setPlaceholder("Choose a CSV file");
	}

	getItems(): TFile[] { return this.files; }
	getItemText(file: TFile): string { return file.path; }
	onChooseItem(file: TFile): void { this.choose(file); }
}

function savedViewLabel(name: string): string {
	return name.toLowerCase() === ORIGINAL_VIEW_NAME.toLowerCase() ? `${name} (saved view)` : name;
}

function readSourcePaths(value: unknown, allowPrimary: boolean): Map<string, string[]> {
	if (!value || typeof value !== "object") return new Map<string, string[]>();
	return new Map(Object.entries(value as Record<string, unknown>).flatMap(([name, paths]) =>
		Array.isArray(paths) ? [[name, [...new Set(paths.filter((path: unknown): path is string =>
			typeof path === "string" && (isCsvPath(path) || (allowPrimary && path === ""))))]]] : []));
}

/**
 * Uses Obsidian's editable file view for the file lifecycle and header rename.
 *
 * The view holds no grid logic: it owns a leaf, delegates everything to a
 * `GridController`, and bridges Obsidian's file protocol to the plugin's save
 * queue. `CsvEmbedComponent` mounts the very same controller, which is why an
 * embedded CSV edits, sorts, clips and links exactly like the opened file.
 */
export class CsvView extends EditableFileView {
	private additionalSources = new Map<string, string[]>();
	private hiddenSources = new Map<string, string[]>();
	private sourceSectionOpen = true;
	private sourceRevision = 0;
	private sourceSnapshots: { file: TFile; text: string; delimiter: string }[] = [];
	private sourceRefreshPending = false;
	private sourceUndo: CsvSourceChange[][] = [];
	private sourceRedo: CsvSourceChange[][] = [];
	private grid: GridController | null = null;
	private gridHost: HTMLElement | null = null;
	private linksPanel: LinksPanel | null = null;
	private headerMenuWired = false;
	private activeViewName: ViewSelection = "";
	private pendingViewState?: PendingViewState;
	private viewFilterSourcePath?: string;
	private viewNameEl: HTMLElement | null = null;
	private viewPicker: HTMLDetailsElement | null = null;
	private openOrderingMenu: HTMLDetailsElement | null = null;
	private propertiesMenu: HTMLDetailsElement | null = null;
	private editButtonProperty?: (col: number) => void;
	private sortButton: HTMLElement | null = null;
	private filterMenu: HTMLDetailsElement | null = null;
	private viewList: HTMLElement | null = null;
	private viewSearch: HTMLInputElement | null = null;
	private viewConfiguration: HTMLElement | null = null;
	private originalViewButton: HTMLButtonElement | null = null;
	private viewCount: HTMLElement | null = null;
	private rowCountMenu: HTMLDetailsElement | null = null;
	/** The Bases-style Search toolbar button and the row it reveals. */
	private searchButtonEl: HTMLElement | null = null;
	private searchRowEl: HTMLElement | null = null;
	private searchInputEl: HTMLInputElement | null = null;
	private searchScopeEl: HTMLElement | null = null;
	private searchCountEl: HTMLElement | null = null;
	private searchReplaceInputEl: HTMLInputElement | null = null;
	/** Whether the search row is showing, so the button can toggle it. */
	private searchOpen = false;
	/** Column index the search is scoped to, or null for all columns. */
	private searchColumn: number | null = null;
	/**
	 * The scope carrying Ctrl/Cmd+F. Obsidian's own Mod+F is a command on the
	 * app scope, and `onTrigger` consumes the key for the first matching command
	 * even when that command's check returns undefined — so the ONLY way to win
	 * Ctrl+F is for a scope to sit ABOVE the app scope. That means pushing it
	 * while this leaf is active, and popping it when it is not.
	 */
	private searchScope: Scope | null = null;
	private searchScopePushed = false;

	constructor(
		leaf: WorkspaceLeaf,
		private plugin: SuperCsvEditorPlugin,
	) {
		super(leaf);
	}

	// ── FileView protocol ──────────────────────────────────────────────────

	getViewType(): string {
		return CSV_VIEW_TYPE;
	}

	override getDisplayText(): string {
		return this.file?.name ?? "CSV";
	}

	override getIcon(): string {
		return "table";
	}

	override getState(): Record<string, unknown> {
		const state = super.getState();
		const pending = this.pendingViewState;
		const selection = pending && pending.file === state.file ? pending.selection : this.activeViewName;
		// Null identifies the built-in Original, even if an older CSV has a named view called Original.
		const sourcePath = pending && pending.file === state.file ? pending.sourcePath : this.viewFilterSourcePath;
		if (!state.file) return state;
		return {
			...state,
			...(selection && { csvView: selection === ORIGINAL_VIEW ? null : selection }),
			...(sourcePath && { csvSourcePath: sourcePath }),
		};
	}

	override async setState(state: unknown, result: ViewStateResult): Promise<void> {
		const saved = state && typeof state === "object" ? state as { file?: unknown; csvView?: unknown; csvViewFragment?: unknown; csvSourcePath?: unknown; csvViewSources?: unknown; csvHiddenSources?: unknown } : {};
		const legacyAdditional = readSourcePaths(saved.csvViewSources, false);
		const legacyHidden = readSourcePaths(saved.csvHiddenSources, true);
		const pending: PendingViewState = {
			file: saved.file,
			selection: saved.csvView === null ? ORIGINAL_VIEW : typeof saved.csvView === "string" ? saved.csvView : undefined,
			fragment: typeof saved.csvViewFragment === "string" ? saved.csvViewFragment : undefined,
			sourcePath: typeof saved.csvSourcePath === "string" ? saved.csvSourcePath : undefined,
			legacySources: legacyAdditional.size || legacyHidden.size ? { additional: legacyAdditional, hidden: legacyHidden } : undefined,
		};
		const previousFile = this.file;
		this.pendingViewState = pending;
		try {
			await super.setState(saved, result);
			// FileView does not call onLoadFile when restoring a different view of the same file.
			if (this.pendingViewState === pending && this.file && this.file === previousFile && this.file.path === pending.file && (pending.fragment || pending.selection !== undefined)) {
				const selection = this.resolveViewSelection(pending);
				if (selection !== this.activeViewName || pending.sourcePath !== this.viewFilterSourcePath) {
					this.viewFilterSourcePath = pending.sourcePath;
					this.activateView(selection);
					if (pending.fragment) this.app.workspace.requestSaveLayout();
				}
			}
		} finally {
			if (this.pendingViewState === pending) this.pendingViewState = undefined;
		}
	}

	override setEphemeralState(state: unknown): void {
		super.setEphemeralState(state);
		const subpath = state && typeof state === "object" && "subpath" in state ? state.subpath : undefined;
		if (typeof subpath !== "string" || !this.file || !this.grid) return;
		const fragment = csvViewFragment(subpath);
		if (!fragment) return;
		this.viewFilterSourcePath = undefined;
		this.activateView(this.resolveViewSelection({ file: this.file.path, fragment }));
		this.app.workspace.requestSaveLayout();
	}

	private resolveViewSelection(pending?: PendingViewState): ViewSelection {
		if (!pending?.fragment) return pending?.selection ?? "";
		const named = findNamedView(this.getViews(), pending.fragment);
		if (named) return named.name;
		if (pending.fragment.toLowerCase() === ORIGINAL_VIEW_NAME.toLowerCase()) return ORIGINAL_VIEW;
		new Notice(`View “${pending.fragment}” was not found in ${this.getDisplayText()}.`);
		return "";
	}

	getViewData(): string {
		return this.grid?.getViewData() ?? "";
	}

	/**
	 * Only .csv. Returning true here made Obsidian hand this view EVERY file it
	 * was asked to open, and the view then wrote the parsed result back through
	 * vault.modify() — which is how following a wikilink used to overwrite the
	 * target note with CSV. Refusing here means the view never sees the file.
	 */
	canAcceptExtension(extension: string): boolean {
		return extension.toLowerCase() === CSV_EXTENSION;
	}

	async onLoadFile(file: TFile): Promise<void> {
		// Second line of defence: canAcceptExtension should have kept this file
		// away, so reaching here with a non-CSV means the protocol handed it over
		// anyway. Refuse without reading, so nothing can be written back later.
		if (!isCsvPath(file.path)) {
			new Notice(csvGuardMessage(file.path));
			this.file = null;
			this.grid?.reset();
			this.activeViewName = "";
			this.syncSavedViews();
			return;
		}

		this.ensureGrid();
		const grid = this.grid;
		if (!grid) return;
		grid.file = file;
		const text = await this.app.vault.read(file);
		if (this.grid !== grid || this.file !== file) return;
		grid.loadText(text, this.plugin.settings.delimiter);
		this.sourceRefreshPending = false;
		this.sourceUndo = [];
		this.sourceRedo = [];
		if (this.viewPicker) this.viewPicker.open = false;
		if (this.rowCountMenu) this.rowCountMenu.open = false;
		if (this.openOrderingMenu) this.openOrderingMenu.open = false;
		if (this.propertiesMenu) this.propertiesMenu.open = false;
		if (this.filterMenu) this.filterMenu.open = false;
		const pending = this.pendingViewState?.file === file.path ? this.pendingViewState : undefined;
		this.viewFilterSourcePath = pending?.sourcePath;
		this.activeViewName = this.resolveViewSelection(pending);
		this.syncSavedViews();
		// The grid drops any filter on load, so the box must forget its query
		// too or the two would disagree.
		this.resetSearch();
		this.linksPanel?.setFile(file.path);
		if (pending?.legacySources) await this.adoptLegacySources(pending.legacySources);
		void this.refreshAdditionalSources();
	}

	async onUnloadFile(file: TFile): Promise<void> {
		this.sourceRevision++;
		// A refused file has no table worth writing; saving here is what used to
		// flatten a note into CSV on the way out.
		if (!isCsvPath(file.path)) return;
		this.commitPendingEdit();
		await this.grid?.waitForCombinedWrite();
		await this.plugin.saveView(this);
	}

	commitPendingEdit(): void {
		this.grid?.commitPendingEdit();
	}

	override async onRename(file: TFile): Promise<void> {
		await super.onRename(file);
		this.grid?.refresh();
		this.linksPanel?.setFile(file.path);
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
	 * Adopts the text just written to disk as the saved baseline, so the grid
	 * stops reporting "modified" and external reloads are allowed again.
	 */
	markSaved(text: string, submittedText: string): void {
		this.grid?.markSaved(text, submittedText);
		if (text !== submittedText) this.syncSavedViews();
	}

	setSaving(saving: boolean): void {
		this.grid?.setSaving(saving);
	}

	getSavedDiskText(): string {
		return this.grid?.getSavedDiskText() ?? "";
	}

	getDelimiter(): string {
		return this.grid?.getDelimiter() ?? ",";
	}

	/**
	 * Pulls the file's current on-disk contents into the grid, because another
	 * program wrote to it. Returns false when the grid had unsaved edits, in
	 * which case the caller leaves it untouched rather than discarding them.
	 */
	async reloadFromDisk(): Promise<boolean> {
		const grid = this.grid;
		const file = this.file;
		if (!grid || !file) return false;
		const text = await this.app.vault.read(file);
		if (this.file === file && this.grid === grid && grid.hasOpenEditor() && this.currentSourcePaths().length) {
			this.sourceRefreshPending = true;
		}
		if (this.file !== file || this.grid !== grid || !grid.reload(text)) return false;
		this.syncSavedViews();
		return true;
	}

	// ── Lifecycle ──────────────────────────────────────────────────────────

	override async onOpen(): Promise<void> {
		await super.onOpen();
		this.ensureGrid();
		this.ensureSearchChrome();
		this.registerSearchScope();
		const refreshSource = (file: TAbstractFile) => {
			if (this.currentSourcePaths().includes(file.path)) void this.refreshAdditionalSources();
		};
		this.registerEvent(this.app.vault.on("modify", refreshSource));
		this.registerEvent(this.app.vault.on("delete", refreshSource));
		this.registerEvent(this.app.vault.on("create", refreshSource));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			if (!(file instanceof TFile) || ![...this.additionalSources.values()].some(paths => paths.includes(oldPath))) return;
			const replacement = isCsvPath(file.path) ? [file.path] : [];
			for (const [name, paths] of this.additionalSources) {
				this.additionalSources.set(name, paths.flatMap(path => path === oldPath ? replacement : [path]));
			}
			for (const [name, paths] of this.hiddenSources) {
				this.hiddenSources.set(name, paths.flatMap(path => path === oldPath ? replacement : [path]));
			}
			void this.persistSourcePaths().catch(error => {
				new Notice(error instanceof Error ? error.message : String(error));
			});
			void this.refreshAdditionalSources();
		}));
	}

	override async onClose(): Promise<void> {
		this.sourceRevision++;
		this.setSearchScopeActive(false);
		this.commitPendingEdit();
		await this.grid?.waitForCombinedWrite();
		if (this.isDirty()) await this.plugin.saveView(this);
		await super.onClose();
		this.grid?.dispose();
		this.grid = null;
		this.linksPanel?.dispose();
		this.linksPanel = null;
		this.gridHost?.remove();
		this.gridHost = null;
		this.viewNameEl = null;
		this.viewPicker = null;
		this.openOrderingMenu = null;
		this.propertiesMenu = null;
		this.editButtonProperty = undefined;
		this.sortButton = null;
		this.filterMenu = null;
		this.viewList = null;
		this.viewSearch = null;
		this.viewConfiguration = null;
		this.originalViewButton = null;
		this.viewCount = null;
		this.rowCountMenu = null;
		this.searchButtonEl = null;
		this.searchRowEl = null;
		this.searchInputEl = null;
		this.searchScopeEl = null;
		this.searchCountEl = null;
		this.searchOpen = false;
		this.searchColumn = null;
	}

	private ensureGrid(): void {
		if (this.grid) return;
		// The grid's render() calls container.empty() on every edit, so it must
		// own a wrapper of its own. The links panel is a SIBLING of that wrapper,
		// not a child of the grid, which is the only reason it survives a
		// keystroke — mounted inside, it would be destroyed on the first edit.
		this.contentEl.addClass("super-csv-editor-window");
		// The search chrome sits above the grid, and OUTSIDE the
		// grid's own container: render() empties that container on every edit,
		// so chrome kept inside would vanish on the first keystroke.
		this.ensureSearchChrome();
		this.wireHeaderMenu();
		this.gridHost = this.contentEl.createDiv({ cls: "super-csv-editor-window-main" });
		this.grid = new GridController(this.gridHost, this.app, {
			combinedCellWriter: origin => this.sourceCellWriter(origin),
			writeCombinedRows: updates => this.writeSources(updates),
			replayCombinedEdit: direction => this.replaySourceEdit(direction),
			onCombinedEditEnd: saved => {
				if (!saved && !this.sourceRefreshPending) return undefined;
				this.sourceRefreshPending = false;
				return this.reloadFromDisk().then(() => this.refreshAdditionalSources()).catch(() => {
					new Notice("Could not refresh the CSV sources.");
				});
			},
			onChange: () => {
				this.plugin.requestSave(this);
				// An edit can move a row in or out of the filter, so the counts
				// in the toolbar and the search row are refreshed with it.
				this.updateSearchCount();
				// The links panel is deliberately NOT refreshed here. It lists
				// backlinks, which are written in OTHER notes, so editing this
				// sheet cannot change it — and rebuilding it mid-click tore the
				// backlink out from under the pointer, so clicking a note while
				// a cell was being edited never opened it. Vault-level changes
				// (a note added, removed or renamed) repaint it through
				// `repaintLinks` in main.ts, which is what actually moves the
				// list.
			},
			getSourcePath: () => this.file?.path,
			onSearchColumn: (col: number) => this.openSearchInColumn(col),
			onHideColumn: col => this.hideViewColumn(col),
			onSetColumnTitleHidden: (col, hidden) => {
				const column = this.grid?.getColumnReference(col);
				const view = this.currentView();
				if (!this.file || !view || !column) return;
				void this.setColumnTitleHidden(this.file, view.name, column, hidden)
					.catch(error => new Notice(error instanceof Error ? error.message : String(error)));
			},
			onEditButtonColumn: col => this.editButtonProperty?.(col),
			onDeleteButtonColumn: col => {
				const column = this.grid?.getColumnReference(col);
				const view = this.currentView();
				if (!this.file || !view || !column?.virtual) return;
				void this.removeColumnButton(this.file, view.name, column)
					.catch(error => new Notice(error instanceof Error ? error.message : String(error)));
			},
			onSortColumn: (col: number, direction) => this.sortViewColumn(col, direction),
			allowViewTransforms: () => this.activeViewName !== ORIGINAL_VIEW,
			getColumnWidthLimits: () => ({
				autoFit: this.plugin.settings.autoFitColumns,
				min: this.plugin.settings.minColumnWidth,
				max: this.plugin.settings.maxColumnWidth,
			}),
		});
		this.grid.file = this.file;
		this.grid.mount();
		this.applyLinkedMentionsSetting();
	}

	private currentSourcePaths(): string[] {
		return this.additionalSources.get(this.currentSourceKey()) ?? [];
	}

	private currentSourceKey(): string {
		return this.activeViewName === ORIGINAL_VIEW ? "" : this.activeViewName;
	}

	/**
	 * Rebuilds the per-view source lists from the saved views, which is where
	 * they live: the CSV footer keeps them alongside the view's other settings,
	 * so they survive closing the pane and travel with the file.
	 */
	private syncSourcePaths(): void {
		const views = this.grid?.getTable().savedViews ?? [];
		const additional = new Map<string, string[]>();
		const hidden = new Map<string, string[]>();
		const read = (name: string, sources?: string[], hiddenSources?: string[]) => {
			const paths = [...new Set((sources ?? []).filter(path => isCsvPath(path)))];
			const hiddenPaths = [...new Set((hiddenSources ?? []).filter(path => path === "" || isCsvPath(path)))];
			if (paths.length) additional.set(name, paths);
			if (hiddenPaths.length) hidden.set(name, hiddenPaths);
		};
		for (const view of views) read(view.name, view.sources, view.hiddenSources);
		if (views[0]) read("", views[0].originalSources, views[0].originalHiddenSources);
		this.additionalSources = additional;
		this.hiddenSources = hidden;
	}

	/** Writes the source lists held in memory into the CSV footer. */
	private persistSourcePaths(): Promise<void> {
		const file = this.file;
		if (!file) return Promise.resolve();
		return this.saveViewSettings(file, views => {
			const names = new Set(views.map(view => view.name));
			for (const name of new Set([...this.additionalSources.keys(), ...this.hiddenSources.keys()])) {
				if (name !== "" && !names.has(name)) continue;
				setViewSourcePaths(views, name, this.additionalSources.get(name) ?? [], this.hiddenSources.get(name) ?? []);
			}
		});
	}

	/**
	 * Moves sources that versions before 0.0.16 kept in the workspace layout
	 * into the CSV footer, so an open pane does not lose them on upgrade.
	 */
	private async adoptLegacySources(legacy: { additional: Map<string, string[]>; hidden: Map<string, string[]> }): Promise<void> {
		const names = new Set(this.getViews().map(view => view.name));
		let changed = false;
		for (const [name, paths] of legacy.additional) {
			if ((name !== "" && !names.has(name)) || this.additionalSources.get(name)?.length) continue;
			const valid = paths.filter(path => isCsvPath(path) && path !== this.file?.path);
			if (!valid.length) continue;
			this.additionalSources.set(name, valid);
			changed = true;
		}
		for (const [name, paths] of legacy.hidden) {
			if ((name !== "" && !names.has(name)) || this.hiddenSources.get(name)?.length) continue;
			const valid = paths.filter(path => path === "" || isCsvPath(path));
			if (!valid.length) continue;
			this.hiddenSources.set(name, valid);
			changed = true;
		}
		if (!changed) return;
		try {
			await this.persistSourcePaths();
		} catch {
			new Notice("Could not save the CSV sources to this file.");
		}
	}

	private async refreshAdditionalSources(): Promise<void> {
		const grid = this.grid;
		const file = this.file;
		const revision = ++this.sourceRevision;
		if (!grid || !file) return;
		const paths = this.currentSourcePaths();
		const results = await Promise.allSettled(paths.map(async path => {
			const source = this.app.vault.getFileByPath(path);
			if (!source || source === file || !isCsvPath(source.path)) return;
			const text = await this.app.vault.read(source);
			const setting = this.plugin.settings.delimiter;
			const delimiter = setting === "auto" ? detectDelimiter(text) : setting;
			return { file: source, text, delimiter, table: parseCsv(text, delimiter) };
		}));
		if (revision !== this.sourceRevision || this.file !== file || this.grid !== grid || grid.isDirty()) return;
		if (grid.hasOpenEditor()) {
			this.sourceRefreshPending = true;
			return;
		}
		const snapshots = results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : []);
		this.sourceSnapshots = snapshots;
		const tables = snapshots.map(snapshot => snapshot.table);
		const hidden = new Set(this.hiddenSources.get(this.currentSourceKey()));
		const hiddenIndexes = new Set<number>();
		if (hidden.has("")) hiddenIndexes.add(0);
		for (const [index, snapshot] of snapshots.entries()) {
			if (hidden.has(snapshot.file.path)) hiddenIndexes.add(index + 1);
		}
		grid.setAdditionalTables(tables, hiddenIndexes);
		this.contentEl.toggleClass("has-additional-csv-sources", tables.length > 0 || hiddenIndexes.has(0));
		this.syncSavedViews();
	}

	private sourceCellWriter(origin: CombinedCellOrigin): ((value: string) => Promise<void>) | undefined {
		const write = this.sourceWriter(origin.source);
		return write && (async value => {
			const change = await write(table => setCell(table, origin.row, origin.col, value));
			this.recordSourceEdit([change]);
		});
	}

	private sourceWriter(index: number): ((update: (table: CsvTable) => CsvTable) => Promise<CsvSourceChange>) | undefined {
		const file = this.file;
		const grid = this.grid;
		if (!file || !grid) return;
		const source = index === 0
			? { file, text: grid.getSavedDiskText(), delimiter: grid.getDelimiter() }
			: this.sourceSnapshots[index - 1];
		if (!source) return;

		return async update => {
			if (!isCsvPath(source.file.path) || this.app.vault.getFileByPath(source.file.path) !== source.file) {
				throw new Error("The source CSV is no longer available.");
			}
			let before = source.text;
			const after = await processCsv(this.app.vault, source.file, current => {
				before = current;
				return editCombinedCsv(current, source.text, source.delimiter, update);
			});
			return { file: source.file, before, after };
		};
	}

	private recordSourceEdit(changes: CsvSourceChange[]): void {
		const edited = changes.filter(change => change.before !== change.after);
		if (!edited.length) return;
		this.sourceUndo.push(edited);
		if (this.sourceUndo.length > 20) this.sourceUndo.shift();
		this.sourceRedo = [];
	}

	private async writeSources(updates: { source: number; update: (table: CsvTable) => CsvTable }[]): Promise<void> {
		const results = await Promise.allSettled(updates.map(async ({ source, update }) => {
			const write = this.sourceWriter(source);
			if (!write) throw new Error("The source CSV is no longer available.");
			return write(update);
		}));
		this.recordSourceEdit(results.flatMap(result => result.status === "fulfilled" ? [result.value] : []));
		const failed = results.filter(result => result.status === "rejected").length;
		if (failed) throw new Error(`Could not update ${failed} of ${updates.length} CSV sources. Refresh the view and try again.`);
	}

	private async replaySourceEdit(direction: "undo" | "redo"): Promise<void> {
		const from = direction === "undo" ? this.sourceUndo : this.sourceRedo;
		const to = direction === "undo" ? this.sourceRedo : this.sourceUndo;
		const changes = from.at(-1);
		if (!changes) throw new Error(direction === "undo" ? "Nothing to undo." : "Nothing to redo.");
		const results = await Promise.allSettled(changes.map(async ({ file, before, after }) => {
			if (!isCsvPath(file.path) || this.app.vault.getFileByPath(file.path) !== file) {
				throw new Error("The source CSV is no longer available.");
			}
			await processCsv(this.app.vault, file, current => {
				if (current !== (direction === "undo" ? after : before)) throw new Error("The source CSV changed.");
				return direction === "undo" ? before : after;
			});
		}));
		const applied = changes.filter((_, index) => results[index]?.status === "fulfilled");
		const failed = changes.filter((_, index) => results[index]?.status === "rejected");
		if (applied.length) to.push(applied);
		from.pop();
		if (failed.length) {
			from.push(failed);
			throw new Error(`Could not ${direction} changes in ${failed.length} CSV source(s).`);
		}
	}

	private mountCsvSources(parent: HTMLElement, file: TFile, view: string): void {
		const section = parent.createEl("details", { cls: "super-csv-editor-filter-section super-csv-source-settings" });
		section.open = this.sourceSectionOpen;
		section.ontoggle = () => { if (section.isConnected) this.sourceSectionOpen = section.open; };
		const summary = section.createEl("summary");
		setIcon(summary.createSpan("super-csv-editor-filter-disclosure"), "chevron-right");
		summary.createSpan({ text: "CSV sources" });
		const list = section.createDiv("super-csv-source-list");
		const current = () => ({
			sources: this.additionalSources.get(view) ?? [],
			hidden: this.hiddenSources.get(view) ?? [],
		});
		const update = async (sources: string[], hidden: string[]) => {
			if (this.file !== file || this.currentSourceKey() !== view) return;
			this.commitPendingEdit();
			await this.grid?.waitForCombinedWrite();
			if (this.isDirty()) await this.plugin.saveView(this);
			if (this.file !== file || this.currentSourceKey() !== view || this.isDirty() || this.grid?.hasOpenEditor()) {
				render();
				return;
			}
			try {
				// Sources belong to the view, so they are saved with its other
				// settings in the CSV instead of the pane's workspace state.
				await this.saveViewSettings(file, views => setViewSourcePaths(views, view, sources, hidden));
			} catch (error) {
				new Notice(error instanceof Error ? error.message : String(error));
			}
			render();
			await this.refreshAdditionalSources();
		};
		const render = () => {
			list.empty();
			const { sources: storedSources, hidden: storedHidden } = current();
			const paths = storedSources.filter(path => path !== file.path);
			const hidden = new Set(storedHidden);
			for (const path of ["", ...paths]) {
				const fullPath = path || file.path;
				const label = fullPath.split("/").pop() ?? fullPath;
				const row = list.createDiv("super-csv-source-row");
				const toggle = row.createEl("label", { cls: "super-csv-source-toggle", attr: { title: fullPath } });
				const checkbox = toggle.createEl("input", { attr: { type: "checkbox", "aria-label": "Show rows from " + fullPath } });
				checkbox.checked = !hidden.has(path);
				toggle.createSpan({ cls: "super-csv-source-name", text: label });
				checkbox.onchange = () => {
					const { sources, hidden: currentHidden } = current();
					const next = new Set(currentHidden);
					if (checkbox.checked) next.delete(path);
					else next.add(path);
					void update(sources, [...next]);
				};
				if (path) {
					const remove = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", title: "Remove source", "aria-label": "Remove " + fullPath } });
					setIcon(remove, "x");
					remove.onclick = () => {
						const { sources, hidden: currentHidden } = current();
						void update(sources.filter(source => source !== path), currentHidden.filter(source => source !== path));
					};
				} else {
					row.createSpan({ cls: "super-csv-source-primary", text: "Primary" });
				}
			}
		};
		this.toolbarButton(section, "Add CSV", "plus", () => {
			const { sources, hidden } = current();
			const files = this.app.vault.getFiles().filter(source => source !== file && isCsvPath(source.path) && !sources.includes(source.path));
			new CsvSourcePicker(this.app, files, source => void update([...new Set([...sources, source.path])], hidden)).open();
		});
		render();
	}

	/**
	 * Right-clicking the pane's own title bar. Obsidian wires this for its tab
	 * headers but not for the header inside a custom view, so the menu is built
	 * here — the same one the tab and the "more options" button produce.
	 */
	private wireHeaderMenu(): void {
		if (this.headerMenuWired) return;
		this.headerMenuWired = true;
		// `headerEl` is created by the base View but is not in the public typings.
		const headerEl = (this as unknown as { headerEl?: HTMLElement }).headerEl;
		if (!headerEl) return;
		this.registerDomEvent(headerEl, "contextmenu", (event: MouseEvent) => {
			if (!this.file) return;
			const menu = Menu.forEvent(event);
			menu.setParentElement(headerEl);
			this.onPaneMenu(menu, "more-options");
		});
	}

	applyLinkedMentionsSetting(): void {
		if (this.plugin.settings.showLinkedMentions === false) {
			this.linksPanel?.dispose();
			this.linksPanel = null;
		} else if (this.grid && !this.linksPanel) {
			this.linksPanel = new LinksPanel(this.app, this.contentEl);
			this.linksPanel.setFile(this.file?.path ?? null);
		}
	}

	/** Redraws the links panel from the vault, e.g. after a link-index rebuild. */
	refreshLinksPanel(): void {
		this.linksPanel?.refresh();
	}

	// ── Search (Bases-style) ────────────────────────────────────────────────

	/**
	 * The "Search" button in the toolbar above the grid, plus the "Find..." row
	 * it reveals.
	 *
	 * Modelled on Obsidian Bases: searching FILTERS the sheet down to the rows
	 * that match, rather than jumping between highlights — so the box stays put
	 * and the table shrinks to the results.
	 */
	private ensureSearchChrome(): void {
		if (this.searchRowEl) return;
		const toolbar = this.contentEl.createDiv({ cls: "super-csv-editor-toolbar" });
		const context = toolbar.createDiv({ cls: "super-csv-editor-view-context" });
		this.buildViewPicker(context);
		this.buildRowCountMenu(context);
		const actions = toolbar.createDiv({ cls: "super-csv-editor-view-actions" });
		this.buildOrderingMenu(actions, "sort", "Sort", "arrow-up-down");
		this.buildOrderingMenu(actions, "group", "Group", "lucide-stretch-horizontal");
		this.buildFilterMenu(actions);
		this.buildPropertiesMenu(actions);
		const button = actions.createEl("button", {
			cls: "clickable-icon super-csv-editor-search-button super-csv-editor-view-transform",
			attr: { type: "button", "aria-label": "Search this sheet", title: "Search this sheet" },
		});
		setIcon(button, "search");
		button.createSpan({ cls: "super-csv-editor-search-button-label", text: "Search" });
		button.addEventListener("click", () => this.toggleSearch());
		this.searchButtonEl = button;
		this.toolbarButton(actions, "New", "plus", () => this.grid?.addRowAtStart()).addClass("super-csv-add-row-action");

		const row = this.contentEl.createDiv({ cls: "super-csv-editor-search is-hidden" });
		const icon = row.createSpan({ cls: "super-csv-editor-search-icon" });
		setIcon(icon, "search");
		const scopeChip = row.createEl("button", {
			cls: "super-csv-editor-search-scope is-hidden",
		});
		scopeChip.type = "button";
		scopeChip.setAttribute("aria-label", "Clear column filter and search all columns");
		scopeChip.addEventListener("click", () => {
			this.searchColumn = null;
			this.updateSearchScope();
			this.applySearch();
			this.searchInputEl?.focus();
		});
		this.searchScopeEl = scopeChip;
		const input = row.createEl("input", { cls: "super-csv-editor-search-input" });
		input.type = "text";
		input.spellcheck = false;
		input.placeholder = "Find...";
		input.setAttribute("aria-label", "Find rows");
		input.addEventListener("input", () => this.applySearch());
		input.addEventListener("keydown", (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				this.closeSearch();
				return;
			}
			// Ctrl/Cmd+F again re-selects the box instead of bubbling to the
			// keymap, which would re-run the shortcut for no visible change.
			if ((event.ctrlKey || event.metaKey) && (event.key === "f" || event.key === "F")) {
				event.preventDefault();
				input.focus();
				input.select();
			}
		});
		this.searchInputEl = input;
		this.searchCountEl = row.createDiv({ cls: "super-csv-editor-search-count" });
		const replaceInput = row.createEl("input", { cls: "super-csv-editor-search-input" });
		replaceInput.type = "text";
		replaceInput.spellcheck = false;
		replaceInput.placeholder = "Replace...";
		replaceInput.setAttribute("aria-label", "Replace with");
		this.searchReplaceInputEl = replaceInput;
		const replaceAllBtn = row.createEl("button", { cls: "clickable-icon super-csv-editor-search-replace-all" });
		replaceAllBtn.type = "button";
		replaceAllBtn.setText("Replace all");
		replaceAllBtn.setAttribute("aria-label", "Replace all matches");
		replaceAllBtn.addEventListener("click", () => {
			const query = this.searchInputEl?.value ?? "";
			const replacement = replaceInput.value;
			const n = this.grid?.replaceAll(query, replacement, this.searchColumn) ?? 0;
			this.applySearch();
			this.updateSearchCount();
			new Notice(n === 0 ? "No matches" : `Replaced ${n}`);
		});
		this.searchRowEl = row;
	}

	private toolbarButton(parent: HTMLElement, label: string, icon: string, action: (event: MouseEvent) => void): HTMLButtonElement {
		const button = parent.createEl("button", { cls: "clickable-icon super-csv-editor-search-button", attr: { type: "button", "aria-label": label, title: label } });
		setIcon(button, icon);
		button.createSpan({ cls: "super-csv-editor-search-button-label", text: label });
		button.addEventListener("click", action);
		return button;
	}

	private buildRowCountMenu(toolbar: HTMLElement): void {
		const menu = toolbar.createEl("details", { cls: "super-csv-editor-row-count-menu" });
		this.rowCountMenu = menu;
		const summary = menu.createEl("summary", { cls: "clickable-icon super-csv-editor-search-button super-csv-editor-view-count" });
		this.viewCount = summary.createSpan({ cls: "super-csv-editor-view-count-label", attr: { "aria-live": "polite" } });
		setIcon(summary.createSpan({ cls: "super-csv-editor-view-count-icon", attr: { "aria-hidden": "true" } }), "list-ordered");
		const panel = menu.createDiv({ cls: "super-csv-editor-row-count-popup" });
		const resultCount = panel.createDiv({ cls: "super-csv-editor-row-count-heading" });
		const label = panel.createEl("label", { cls: "super-csv-editor-view-transform" });
		label.createSpan({ text: "Limit number of results" });
		const input = label.createEl("input", { attr: { type: "number", min: "1", step: "1", placeholder: "For example, 10" } });
		const actions = panel.createDiv({ cls: "super-csv-editor-row-count-actions" });
		let pending = Promise.resolve();
		const updateLimit = (limit?: number) => {
			const file = this.file;
			const name = this.activeViewName;
			if (!file || name === ORIGINAL_VIEW) return;
			pending = pending.then(async () => {
				if (this.file !== file) return;
				const previous = this.getViews().find(view => view.name === name);
				if (!previous || previous.limit === limit) return;
				await this.replaceView(file, previous, { ...previous, limit });
			}).catch(error => {
				if (this.file === file && this.activeViewName === name) input.value = String(this.currentView()?.limit ?? "");
				new Notice(error instanceof Error ? error.message : String(error));
			}).finally(() => {
				if (menu.open) showAll.disabled = this.currentView()?.limit === undefined;
			});
		};
		const showAll = this.toolbarButton(actions, "Show all", "rotate-ccw", () => {
			input.value = "";
			updateLimit();
		});
		showAll.addClass("super-csv-editor-view-transform");
		const copy = this.toolbarButton(actions, "Copy to clipboard", "copy", () => {
			const file = this.file;
			const name = this.activeViewName;
			void pending.then(async () => {
				if (this.file === file && this.activeViewName === name) await this.grid?.copyVisibleRows();
			});
			menu.open = false;
			summary.focus();
		});
		input.addEventListener("change", () => {
			const limit = input.valueAsNumber;
			if (!input.validity.valid || (input.value && !Number.isSafeInteger(limit))) {
				input.value = String(this.currentView()?.limit ?? "");
				new Notice("Enter a positive whole number.");
				return;
			}
			updateLimit(input.value ? limit : undefined);
		});
		input.addEventListener("keydown", event => {
			if (event.key !== "Enter") return;
			event.preventDefault();
			input.blur();
		});
		menu.addEventListener("toggle", () => {
			if (!menu.open) return;
			resultCount.setText(this.viewCount?.textContent ?? "");
			const current = this.currentView();
			const limit = current?.limit;
			input.value = String(limit ?? "");
			showAll.disabled = limit === undefined;
			this.fitToolbarPopup(panel);
			(current ? input : copy).focus();
		});
		menu.addEventListener("keydown", event => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			menu.open = false;
			summary.focus();
		});
		this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
			if (menu.open && !event.composedPath().includes(menu)) menu.open = false;
		});
	}

	private fitToolbarPopup(panel: HTMLElement): void {
		const bounds = this.contentEl.getBoundingClientRect();
		panel.setCssProps({ "--super-csv-popup-width": `${Math.max(0, bounds.width - 16)}px`, "--super-csv-popup-shift": "0px" });
		if (panel.classList.contains("super-csv-editor-properties-popup") && panel.parentElement) {
			const viewport = panel.ownerDocument.documentElement.clientHeight;
			const anchor = panel.parentElement.getBoundingClientRect();
			const below = viewport - anchor.bottom - 14;
			const above = anchor.top - 14;
			const openAbove = below < 240 && above > below;
			panel.toggleClass("is-above", openAbove);
			panel.setCssProps({ "--super-csv-properties-height": `${Math.max(0, openAbove ? above : below)}px` });
		}
		const popup = panel.getBoundingClientRect();
		const shift = Math.max(bounds.left + 8, Math.min(popup.left, bounds.right - 8 - popup.width)) - popup.left;
		if (shift) panel.setCssProps({ "--super-csv-popup-shift": `${shift}px` });
	}

	private describeViewColumns(table: CsvTable, view: SavedCsvView): (col: number) => ReturnType<typeof columnPresentation> {
		const count = columnCount(table);
		const types = viewColumnTypes(table.headers, count, view);
		const formulas = formulaSources(table.headers, count, view);
		return col => {
			const value = columnPresentation(table.rows, col, types.get(col));
			return formulas.has(col) ? { ...value, icon: FORMULA_ICON } : value;
		};
	}

	override onResize(): void {
		for (const menu of [this.viewPicker, this.rowCountMenu, this.openOrderingMenu, this.filterMenu, this.propertiesMenu]) {
			if (!menu?.open) continue;
			const panel = menu.querySelector<HTMLElement>(":scope > div");
			if (panel) this.fitToolbarPopup(panel);
		}
	}

	private buildOrderingMenu(parent: HTMLElement, kind: OrderingKind, label: string, icon: string): void {
		const menu = parent.createEl("details", { cls: "super-csv-editor-order-menu" });
		menu.toggleClass("super-csv-editor-view-transform", kind === "group");
		const summary = menu.createEl("summary", { cls: "clickable-icon super-csv-editor-search-button", attr: { "aria-label": label, title: label } });
		if (kind === "sort") this.sortButton = summary;
		setIcon(summary, icon);
		summary.createSpan({ cls: "super-csv-editor-search-button-label", text: label });
		const panel = menu.createDiv({ cls: "super-csv-editor-order-popup" });
		menu.addEventListener("toggle", () => {
			if (!menu.open) {
				if (this.openOrderingMenu === menu) this.openOrderingMenu = null;
				return;
			}
			const file = this.file;
			const table = this.grid?.getTable();
			const selected = this.currentView();
			const fileSort = kind === "sort" && this.activeViewName === ORIGINAL_VIEW;
			if (!file || !table || (!selected && !fileSort)) {
				menu.open = false;
				return;
			}
			if (this.openOrderingMenu && this.openOrderingMenu !== menu) this.openOrderingMenu.open = false;
			this.openOrderingMenu = menu;
			panel.empty();
			if (!selected) {
				this.mountFileSort(panel, table, () => {
					menu.open = false;
					summary.focus();
				});
				return;
			}
			let current = selected;
			mountOrderingControls(panel, table, kind, kind === "sort" ? viewSorts(current) : viewGroups(current), async rules => {
				const settings = kind === "sort" ? viewSortSettings(rules) : viewGroupSettings(rules);
				const next = { ...current, ...settings };
				await this.replaceView(file, current, next);
				current = next;
			}, () => this.fitToolbarPopup(panel), this.describeViewColumns(table, selected));
		});
		menu.addEventListener("keydown", event => {
			if (event.key !== "Escape" || !menu.open) return;
			event.stopPropagation();
			menu.open = false;
			summary.focus();
		});
		this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
			if (menu.open && !event.composedPath().includes(menu)) menu.open = false;
		});
	}

	private mountFileSort(panel: HTMLElement, table: CsvTable, close: () => void): void {
		const file = this.file;
		const count = columnCount(table);
		const columns = Array.from({ length: count }, (_, index) => {
			const header = table.headers[index] ?? "";
			const label = columnLabel(header, index);
			return { value: String(index), label: header && viewColumn(table.headers, header) < 0 ? `${label} (${index + 1})` : label, index };
		});
		let rules: ViewOrderRule[] = [];
		mountOrderingControls(panel, table, "sort", [], next => {
			rules = next;
			apply.disabled = !next.length;
		}, () => this.fitToolbarPopup(panel), undefined, columns);
		const apply = panel.createEl("button", { cls: "mod-cta", text: "Sort CSV file", attr: { type: "button" } });
		apply.disabled = true;
		apply.addEventListener("click", () => {
			const grid = this.grid;
			if (!grid || this.file !== file || this.activeViewName !== ORIGINAL_VIEW) return;
			const current = grid.getTable();
			if (columnCount(current) !== count || JSON.stringify(current.headers) !== JSON.stringify(table.headers)) {
				new Notice("The CSV columns changed. Select the sort columns again.");
			} else {
				grid.sortFileRows(rules.map(({ column, direction }) => ({ col: Number(column), direction })));
			}
			close();
		});
		this.fitToolbarPopup(panel);
	}

	private buildViewPicker(toolbar: HTMLElement): void {
		const picker = toolbar.createEl("details", { cls: "super-csv-editor-view-picker" });
		this.viewPicker = picker;
		const summary = picker.createEl("summary", { attr: { "aria-label": "Choose a view" } });
		setIcon(summary.createSpan(), "table");
		this.viewNameEl = summary.createSpan({ text: INITIAL_VIEW_NAME });
		setIcon(summary.createSpan({ cls: "super-csv-editor-view-picker-chevron" }), "chevrons-up-down");
		const options = picker.createDiv({ cls: "super-csv-editor-view-options" });
		const browse = options.createDiv();
		const searchBox = browse.createDiv({ cls: "super-csv-editor-view-search" });
		setIcon(searchBox.createSpan({ attr: { "aria-hidden": "true" } }), "search");
		const search = searchBox.createEl("input", { attr: { type: "search", placeholder: "Find a view…", "aria-label": "Find a view" } });
		this.viewSearch = search;
		this.viewList = browse.createDiv({ cls: "super-csv-editor-view-list" });
		this.viewConfiguration = options.createDiv({ cls: "super-csv-editor-view-configuration" });
		const footer = browse.createDiv({ cls: "super-csv-editor-view-footer" });
		this.toolbarButton(footer, "Add view", "plus", () => {
			const file = this.file;
			if (!file) return;
			void this.saveViewSettings(file, views => {
				const name = availableViewName(views, INITIAL_VIEW_NAME);
				views.push({ name });
				return name;
			}).then(() => {
				const current = this.currentView();
				if (current && picker.open && this.file === file) this.configureView(current);
			}).catch(error => new Notice(String(error)));
		});
		this.originalViewButton = this.toolbarButton(footer, ORIGINAL_VIEW_NAME, "table", () => this.selectView(ORIGINAL_VIEW));
		this.originalViewButton.addClass("super-csv-editor-original-view");
		search.addEventListener("input", () => this.renderViewList());
		picker.addEventListener("toggle", () => {
			if (!picker.open) return;
			search.value = "";
			this.viewConfiguration?.empty();
			browse.hidden = false;
			this.renderViewList();
			this.fitToolbarPopup(options);
			search.focus();
		});
		picker.addEventListener("keydown", event => {
			if (event.key !== "Escape") return;
			event.stopPropagation();
			picker.open = false;
			summary.focus();
		});
		this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
			if (picker.open && !event.composedPath().includes(picker)) picker.open = false;
		});
	}

	private renderViewList(): void {
		const list = this.viewList;
		if (!list) return;
		const scrollTop = list.scrollTop;
		list.empty();
		this.originalViewButton?.setAttribute("aria-pressed", String(this.activeViewName === ORIGINAL_VIEW));
		const query = this.viewSearch?.value.trim().toLowerCase() ?? "";
		const rowsContainer = list.createDiv();
		const rows: { row: HTMLElement; handle: HTMLButtonElement; name: string }[] = [];
		for (const view of this.getViews()) {
			const label = savedViewLabel(view.name);
			if (!label.toLowerCase().includes(query)) continue;
			const row = rowsContainer.createDiv({ cls: "super-csv-editor-view-option" });
			const selected = view.name === this.activeViewName;
			row.toggleClass("is-current", selected);
			const handle = row.createEl("button", {
				cls: "clickable-icon super-csv-editor-view-handle",
				attr: { type: "button", "aria-label": `Move view: ${label}`, "data-view-name": view.name },
			});
			setIcon(handle, "table");
			const select = row.createEl("button", {
				cls: "super-csv-editor-view-select",
				attr: { type: "button", "aria-pressed": String(selected) },
			});
			select.createSpan({ cls: "super-csv-editor-view-label", text: label, attr: { title: label } });
			select.addEventListener("click", () => this.selectView(view.name));
			const edit = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": `Configure view: ${label}` } });
			setIcon(edit, "chevron-right");
			edit.addEventListener("click", () => this.configureView(view));
			rows.push({ row, handle, name: view.name });
		}
		list.scrollTop = scrollTop;
		wirePropertyReorder(rowsContainer, rows, (from, to) => {
			const file = this.file;
			const source = rows[from];
			const target = rows[to];
			if (!file || !source || !target || source === target) return;
			void this.saveViewSettings(file, views => {
				const sourceIndex = views.findIndex(view => view.name === source.name);
				if (sourceIndex < 0 || !views.some(view => view.name === target.name)) {
					throw new Error("The list of views changed. Open it again to reorder the views.");
				}
				const [moved] = views.splice(sourceIndex, 1);
				const targetIndex = views.findIndex(view => view.name === target.name);
				views.splice(targetIndex + Number(from < to), 0, moved!);
			}).then(() => {
				if (this.file !== file || !this.viewPicker?.open) return;
				Array.from(list.querySelectorAll<HTMLButtonElement>(".super-csv-editor-view-handle"))
					.find(handle => handle.dataset.viewName === source.name)?.focus({ preventScroll: true });
			}).catch(error => new Notice(error instanceof Error ? error.message : String(error)));
		}, list.parentElement ?? list);
	}

	private selectView(name: ViewSelection): void {
		const previous = this.activeViewName;
		this.activateView(name);
		if (this.activeViewName !== previous) this.app.workspace.requestSaveLayout();
		this.viewNameEl?.parentElement?.focus();
	}

	private activateView(name: ViewSelection): void {
		this.activeViewName = name;
		if (this.viewPicker) this.viewPicker.open = false;
		if (this.openOrderingMenu) this.openOrderingMenu.open = false;
		if (this.rowCountMenu) this.rowCountMenu.open = false;
		if (this.propertiesMenu) this.propertiesMenu.open = false;
		if (this.filterMenu) this.filterMenu.open = false;
		if (name === ORIGINAL_VIEW) {
			this.resetSearch();
			this.grid?.setFilter("", null);
		}
		this.syncSavedViews();
		void this.refreshAdditionalSources();
	}

	private syncSavedViews(): void {
		this.syncSourcePaths();
		const views = this.getViews();
		const current = this.currentView(views);
		if (current) this.activeViewName = current.name;
		this.contentEl.toggleClass("is-original-view", this.activeViewName === ORIGINAL_VIEW);
		const allFilters = current && this.grid?.getTable().savedViews?.[0]?.allViewFilters;
		this.grid?.setSavedView(current && viewWithSharedColumns(current, views[0]?.sharedVirtualColumns), allFilters, this.viewFilterSourcePath);
		this.sortButton?.toggleClass("has-sort", viewSorts(current).length > 0);
		this.filterMenu?.toggleClass("has-filter", !!(allFilters || savedViewFilter(current) || this.currentSourcePaths().length));
		const label = current ? savedViewLabel(current.name) : ORIGINAL_VIEW_NAME;
		this.viewNameEl?.setText(label);
		this.viewNameEl?.parentElement?.setAttribute("title", label);
		if (this.viewPicker?.open) this.renderViewList();
		this.updateSearchCount();
	}

	private getViews(): SavedCsvView[] {
		return configuredViews(this.grid?.getTable().savedViews);
	}

	private currentView(views = this.getViews()): SavedCsvView | undefined {
		if (this.activeViewName === ORIGINAL_VIEW) return;
		return views.find(view => view.name === this.activeViewName) ?? views.find(view => view.default)!;
	}

	private configureView(view: SavedCsvView): void {
		const file = this.file;
		const panel = this.viewConfiguration;
		const search = this.viewSearch;
		const browse = this.viewList?.parentElement;
		if (!file || !panel || !search || !browse) return;
		browse.hidden = true;
		panel.empty();
		const back = () => {
			panel.empty();
			browse.hidden = false;
			search.focus();
		};
		const header = panel.createDiv({ cls: "super-csv-editor-view-config-header" });
		const backButton = header.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Back to views" } });
		setIcon(backButton, "chevron-left");
		backButton.addEventListener("click", back);
		header.createSpan({ text: "Configure view" });
		const more = header.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "View actions", "aria-haspopup": "menu" } });
		setIcon(more, "ellipsis-vertical");
		const close = header.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Close view configuration" } });
		setIcon(close, "x");
		close.addEventListener("click", () => {
			if (this.viewPicker) this.viewPicker.open = false;
			this.viewNameEl?.parentElement?.focus();
		});
		const name = panel.createEl("input", { attr: { type: "text", "aria-label": "View name" }, value: view.name });
		const label = panel.createEl("label", { cls: "super-csv-editor-view-row-numbers" });
		const rowNumbers = label.createEl("input", { attr: { type: "checkbox" } });
		rowNumbers.checked = !view.hideRowNumbers;
		label.appendText("Show row numbers");
		const emptyColumnsLabel = panel.createEl("label", { cls: "super-csv-editor-view-row-numbers" });
		const emptyColumns = emptyColumnsLabel.createEl("input", { attr: { type: "checkbox" } });
		emptyColumns.checked = view.hideEmptyColumns === true;
		emptyColumnsLabel.appendText("Hide empty columns");

		let current = view;
		let pending = Promise.resolve();
		const run = (operation: () => Promise<void>) => {
			pending = pending.then(operation).catch(error => {
				name.value = current.name;
				rowNumbers.checked = !current.hideRowNumbers;
				emptyColumns.checked = current.hideEmptyColumns === true;
				new Notice(error instanceof Error ? error.message : String(error));
			});
		};
		const update = async (next: SavedCsvView) => {
			await this.replaceView(file, current, next);
			current = next;
		};
		name.addEventListener("change", () => {
			const next = name.value.trim();
			name.value = next;
			run(async () => { await update({ ...current, name: next }); });
		});
		name.addEventListener("keydown", event => {
			if (event.key === "Enter") name.blur();
		});
		rowNumbers.addEventListener("change", () => {
			const hideRowNumbers = !rowNumbers.checked || undefined;
			run(async () => { await update({ ...current, hideRowNumbers }); });
		});
		emptyColumns.addEventListener("change", () => {
			const hideEmptyColumns = emptyColumns.checked || undefined;
			run(async () => { await update({ ...current, hideEmptyColumns }); });
		});
		const widths = panel.createDiv({ cls: "super-csv-editor-view-widths" });
		for (const [key, caption] of [["minColumnWidth", "Min width (px)"], ["maxColumnWidth", "Max width (px)"]] as const) {
			const field = widths.createEl("label", { text: caption });
			const input = field.createEl("input", {
				attr: { type: "text", inputmode: "numeric", placeholder: String(this.plugin.settings[key] ?? "") },
				value: String(view[key] ?? ""),
			});
			input.addEventListener("change", () => {
				const text = input.value.trim();
				const value = text === "" ? undefined : Number(text);
				run(async () => {
					try {
						if (value !== undefined && (!/^\d+$/.test(text) || !Number.isSafeInteger(value))) {
							throw new Error("Enter a whole number of pixels or leave the width blank.");
						}
						if (value !== current[key]) await update({ ...current, [key]: value });
					} finally {
						if (input.value.trim() === text) input.value = String(current[key] ?? "");
					}
				});
			});
			input.addEventListener("keydown", event => {
				if (event.key === "Enter") input.blur();
			});
		}
		panel.createDiv({ cls: "super-csv-editor-view-width-hint", text: "Blank uses plugin settings. A maximum of 0 is unlimited." });
		more.addEventListener("click", event => {
			const menu = Menu.forEvent(event).setParentElement(panel);
			menu.addItem(item => item.setTitle("Default view").setIcon("layers").setChecked(current.default === true).onClick(() => run(async () => {
				if (current.default) return;
				await this.saveViewSettings(file, views => {
					const index = this.viewIndex(views, current);
					views.forEach((saved, i) => { views[i] = { ...saved, default: i === index || undefined }; });
				});
				current = { ...current, default: true };
			})));
			menu.addItem(item => item.setTitle("Duplicate view").setIcon("copy").onClick(() => run(async () => {
				await this.saveViewSettings(file, views => {
					const source = views[this.viewIndex(views, current)]!;
					const copyName = availableViewName(views, `${source.name} copy`);
					views.push({ ...source, name: copyName, default: undefined });
					return copyName;
				});
				const selected = this.currentView();
				if (selected && this.viewPicker?.open && this.file === file && panel.contains(more)) this.configureView(selected);
			})));
			menu.addSeparator();
			menu.addItem(item => item.setTitle("Delete view").setIcon("trash-2").setWarning(true).onClick(() => run(async () => {
				await this.saveViewSettings(file, views => {
					const removed = views.splice(this.viewIndex(views, current), 1)[0];
					const first = views[0];
					if (first && current.default) views[0] = { ...first, default: true };
					// The first footer view also carries the Original view's sources.
					if (removed && (removed.originalSources?.length || removed.originalHiddenSources?.length)) {
						if (views[0]) views[0] = { ...views[0], originalSources: removed.originalSources, originalHiddenSources: removed.originalHiddenSources };
						else views.push({ name: INITIAL_VIEW_NAME, default: true, originalSources: removed.originalSources, originalHiddenSources: removed.originalHiddenSources });
					}
				});
				if (this.viewPicker?.open && panel.contains(more)) back();
			})));
			const bounds = more.getBoundingClientRect();
			menu.showAtPosition({ x: bounds.left, y: bounds.bottom }, more.ownerDocument);
		});
		name.focus();
		name.select();
	}

	private buildFilterMenu(parent: HTMLElement): void {
		const menu = parent.createEl("details", { cls: "super-csv-editor-order-menu super-csv-editor-filter-menu" });
		this.filterMenu = menu;
		const summary = menu.createEl("summary", { cls: "clickable-icon super-csv-editor-search-button", attr: { "aria-label": "Filter", title: "Filter" } });
		setIcon(summary, "list-filter");
		summary.createSpan({ cls: "super-csv-editor-search-button-label", text: "Filter" });
		const panel = menu.createDiv({ cls: "super-csv-editor-order-popup super-csv-editor-filter-popup" });
		const close = () => {
			const active = panel.ownerDocument.activeElement as HTMLElement | null;
			if (active && panel.contains(active)) active.blur();
			menu.open = false;
		};
		menu.addEventListener("toggle", () => {
			if (!menu.open) { panel.empty(); return; }
			const file = this.file;
			const table = this.grid?.getTable();
			const view = this.currentView();
			if (!file || !table) { menu.open = false; return; }
			if (this.openOrderingMenu) this.openOrderingMenu.open = false;
			if (this.propertiesMenu) this.propertiesMenu.open = false;
			panel.empty();
			this.mountCsvSources(panel, file, this.currentSourceKey());
			if (!view) {
				this.fitToolbarPopup(panel);
				return;
			}
			const describe = this.describeViewColumns(table, view);
			mountViewFilters(panel, table, { all: table.savedViews?.[0]?.allViewFilters, current: savedViewFilter(view) }, async (scope, filter) => {
				if (scope === "all") return this.saveViewSettings(file, () => {}, { filter });
				await this.updateNamedView(file, view.name, current => ({ ...current, noteTitleSearch: undefined, filter: undefined, filters: filter }));
			}, col => describe(col).icon);
			this.fitToolbarPopup(panel);
			panel.querySelector<HTMLElement>(".super-csv-editor-filter-section summary")?.focus();
		});
		menu.addEventListener("keydown", event => {
			if (event.key !== "Escape" || !menu.open) return;
			event.stopPropagation();
			close();
			summary.focus();
		});
		this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
			if (menu.open && !event.composedPath().includes(menu)) close();
		});
	}

	private viewIndex(views: SavedCsvView[], previous: SavedCsvView): number {
		const index = views.findIndex(view => view.name === previous.name && JSON.stringify(view) === JSON.stringify(previous));
		if (index < 0) throw new Error("This view changed elsewhere. Open its settings again.");
		return index;
	}

	private replaceView(file: TFile, previous: SavedCsvView, next: SavedCsvView): Promise<void> {
		return this.saveViewSettings(file, views => {
			const index = this.viewIndex(views, previous);
			if (!next.name) throw new Error("Enter a view name.");
			if (next.name.toLowerCase() === ORIGINAL_VIEW_NAME.toLowerCase() && next.name.toLowerCase() !== previous.name.toLowerCase()) {
				throw new Error("Original is a built-in view name.");
			}
			if (availableViewName(views.filter((_, i) => i !== index), next.name) !== next.name) {
				throw new Error("A view with this name already exists.");
			}
			views[index] = next;
			return this.activeViewName === previous.name ? next.name : undefined;
		});
	}

	private async saveViewSettings(file: TFile, update: (views: SavedCsvView[], table: CsvTable, virtualColumns: SharedVirtualColumn[]) => string | void, shared?: { filter?: FilterGroup }): Promise<void> {
		if (this.file !== file || !isCsvPath(file.path)) throw new Error("Reopen the CSV to change this view.");
		const setting = this.plugin.settings.delimiter;
		const selection: { name?: string } = {};
		const text = await processCsv(this.app.vault, file, current => {
			const delimiter = setting === "auto" ? detectDelimiter(current) : setting;
			const table = parseCsv(current, delimiter);
			const views = configuredViews(table.savedViews);
			const virtualColumns = [...(views[0]?.sharedVirtualColumns ?? [])];
			selection.name = update(views, table, virtualColumns) ?? undefined;
			const allFilters = shared ? shared.filter : table.savedViews?.[0]?.allViewFilters;
			if ((allFilters || virtualColumns.length) && !views.length) views.push({ name: INITIAL_VIEW_NAME, default: true });
			const first = views[0];
			if (first) views[0] = { ...first, allViewFilters: allFilters, sharedVirtualColumns: virtualColumns.length ? virtualColumns : undefined };
			for (let i = 1; i < views.length; i++) {
				const view = views[i]!;
				if (view.allViewFilters || view.sharedVirtualColumns) views[i] = { ...view, allViewFilters: undefined, sharedVirtualColumns: undefined };
			}
			const keepsSources = !!(first && (first.sources?.length || first.hiddenSources?.length || first.originalSources?.length || first.originalHiddenSources?.length));
			if (!virtualColumns.length && !keepsSources && views.length === 1 && first?.name === INITIAL_VIEW_NAME && !savedViewFilter(first) && !allFilters && !viewSorts(first).length && first.group === undefined && !first.hideRowNumbers && !first.hideEmptyColumns && !first.hiddenColumns?.length && !first.hiddenColumnTitles?.length && !first.columnOrder?.length && !first.columnFormulas?.length && !first.columnTypes?.length && first.limit === undefined && first.minColumnWidth === undefined && first.maxColumnWidth === undefined) views.pop();
			return writeCsvViews(current, table, delimiter, views);
		});
		const grid = this.grid;
		if (this.file !== file || !grid) return;
		grid.syncSavedViewSettings(text);
		const previous = this.activeViewName;
		if (selection.name) this.activeViewName = selection.name;
		this.syncSavedViews();
		if (this.activeViewName !== previous) this.app.workspace.requestSaveLayout();
	}

	private updateNamedView(file: TFile, name: string, update: (view: SavedCsvView, table: CsvTable) => SavedCsvView): Promise<void> {
		return this.saveViewSettings(file, (views, table) => {
			const index = views.findIndex(candidate => candidate.name === name);
			if (index < 0) throw new Error("This view changed elsewhere. Open its settings again.");
			views[index] = update(views[index]!, table);
		});
	}

	private sortViewColumn(col: number, direction: ViewOrderRule["direction"]): void {
		const file = this.file;
		const view = this.currentView();
		const headers = this.grid?.getTable().headers;
		const column = headers?.[col];
		if (!file || !view || !headers || column === undefined || viewColumn(headers, column) !== col) return;
		void this.updateNamedView(file, view.name, current => {
			const rules = [{ column, direction }, ...viewSorts(current).filter(rule => rule.column !== column)];
			return { ...current, ...viewSortSettings(rules) };
		}).catch(error => new Notice(error instanceof Error ? error.message : String(error)));
	}

	private hideViewColumn(col: number): void {
		const file = this.file;
		const view = this.currentView();
		const column = this.grid?.getColumnReference(col);
		if (!file || !view || !column) return;
		void this.setColumnVisibility(file, view.name, column, false)
			.catch(error => new Notice(error instanceof Error ? error.message : String(error)));
	}

	private setColumnTitleHidden(file: TFile, name: string, column: ViewColumnReference, hide: boolean): Promise<void> {
		const key = viewColumnKey(column);
		return this.updateNamedView(file, name, view => {
			const hidden = (view.hiddenColumnTitles ?? []).filter(reference => viewColumnKey(reference) !== key);
			if (hide) hidden.push(column);
			return { ...view, hiddenColumnTitles: hidden.length ? hidden : undefined };
		});
	}

	private setColumnVisibility(file: TFile, name: string, column: ViewColumnReference, show: boolean): Promise<void> {
		const key = viewColumnKey(column);
		return this.updateNamedView(file, name, view => {
			if (column.virtual) {
				const shown = (view.shownVirtualColumns ?? []).filter(reference => viewColumnKey(reference) !== key);
				if (show) shown.push(column);
				return { ...view, shownVirtualColumns: shown.length ? shown : undefined };
			}
			const hidden = (view.hiddenColumns ?? []).filter(reference => viewColumnKey(reference) !== key);
			if (!show) hidden.push(column);
			return { ...view, hiddenColumns: hidden.length ? hidden : undefined };
		});
	}

	private formulaDefinitions(table: CsvTable, viewName?: string) {
		const views = configuredViews(table.savedViews);
		const selected = viewName === undefined ? this.currentView(views) : views.find(view => view.name === viewName);
		const effective = selected && viewWithSharedColumns(selected, views[0]?.sharedVirtualColumns);
		return namedFormulaSources(table.headers, columnCount(table), effective);
	}

	private validateColumnFormula(table: CsvTable, name: string, expression: string, viewName?: string): void {
		const formulas = this.formulaDefinitions(table, viewName);
		if (name) formulas.set(name.toLowerCase(), { source: expression });
		compileObsidianFormula(expression, table.headers, undefined, { formulas });
	}

	private setColumnFormula(file: TFile, view: string, name: string, expression: string, existing?: ViewColumnReference): Promise<void> {
		if (!existing || existing.virtual) return this.updateVirtualColumn(file, view, name, existing, table => {
			if (!expression) return;
			this.validateColumnFormula(table, name, expression, view);
			return { expression };
		});
		const key = viewColumnKey(existing);
		return this.updateNamedView(file, view, (saved, table) => {
			const rules = (saved.columnFormulas ?? []).filter(rule => viewColumnKey(rule.column) !== key);
			if (expression) {
				this.validateColumnFormula(table, name, expression, view);
				rules.push({ column: existing, expression });
			}
			return { ...saved, columnFormulas: rules.length ? rules : undefined };
		});
	}

	private saveColumnButton(file: TFile, view: string, options: ButtonOptions, name: string, existing?: ViewColumnReference): Promise<void> {
		return this.updateVirtualColumn(file, view, name, existing, table => {
			compileRowButton(options, table.headers, undefined, this.formulaDefinitions(table, view));
			return options;
		});
	}

	private removeColumnButton(file: TFile, view: string, column: ViewColumnReference): Promise<void> {
		return this.updateVirtualColumn(file, view, column.header, column, () => undefined);
	}

	private updateVirtualColumn(
		file: TFile,
		view: string,
		name: string,
		existing: ViewColumnReference | undefined,
		getContents: (table: CsvTable) => VirtualColumnContents | undefined,
	): Promise<void> {
		return this.saveViewSettings(file, (views, table, columns) => {
			const origin = views.findIndex(candidate => candidate.name === view);
			if (origin < 0) throw new Error("This view changed elsewhere. Open its settings again.");
			const key = existing && viewColumnKey(existing);
			const index = columns.findIndex(rule => viewColumnKey(rule.column) === key);
			if (existing && index < 0) throw new Error("This column changed elsewhere. Open its settings again.");
			const contents = getContents(table);
			const column: ViewColumnReference = { occurrence: existing?.occurrence ?? 1, header: name, virtual: true };
			if (contents) {
				if (!name) throw new Error("Enter a column name.");
				const references = [...viewColumns(table.headers, columnCount(table)), ...columns.map(rule => rule.column)];
				if (references.some(reference => viewColumnKey(reference) !== key && reference.header.trim().toLowerCase() === name.toLowerCase())) {
					throw new Error("A column with this name already exists.");
				}
				if (index < 0) {
					columns.push({ column, ...contents });
					const current = views[origin]!;
					views[origin] = { ...current, shownVirtualColumns: [...(current.shownVirtualColumns ?? []), column] };
					return;
				}
				columns[index] = { column, ...contents };
				if (existing?.header === name) return;
			} else if (index >= 0) columns.splice(index, 1);
			else return;

			const replace = (references?: ViewColumnReference[]) => references?.flatMap(reference =>
				viewColumnKey(reference) !== key ? [reference] : contents ? [column] : []);
			for (const [position, current] of views.entries()) {
				views[position] = {
					...current,
					columnOrder: replace(current.columnOrder),
					hiddenColumnTitles: replace(current.hiddenColumnTitles),
					shownVirtualColumns: replace(current.shownVirtualColumns),
				};
			}
		});
	}

	private mountFormulaEditor(
		form: HTMLFormElement,
		name: HTMLInputElement,
		initial: string | undefined,
		save: (name: string, expression: string) => Promise<void>,
		remove?: { label: string; run: () => Promise<void> },
		trackName = true,
	): { input: HTMLTextAreaElement; commit: () => void } {
		const input = createFormulaInput(form, initial);
		const status = form.createDiv({ cls: "super-csv-editor-formula-feedback", attr: { role: "status" } });
		const validate = (source: string) => {
			const table = this.grid?.getTable();
			if (table) this.validateColumnFormula(table, name.value.trim(), source);
		};
		if (initial !== undefined) {
			try {
				validate(initial);
				status.setText("Valid formula");
				status.dataset.state = "success";
			} catch (error) {
				status.setText(error instanceof Error ? error.message : String(error));
				status.dataset.state = "error";
			}
		}
		const originalName = name.value.trim();
		const commit = mountPropertyAutosave(form, status, () => {
			const title = trackName ? name.value.trim() : originalName;
			const expression = input.value.trim();
			if ((trackName && !title) || !expression) {
				if (initial !== undefined) throw new Error(!title && trackName ? "Enter a column name." : "Enter a formula.");
				return;
			}
			validate(expression);
			return { title, expression };
		}, ({ title, expression }) => save(title, expression),
			initial !== undefined ? { title: originalName, expression: initial.trim() } : undefined, "Valid formula");
		if (remove) {
			const button = form.createEl("button", { text: remove.label, attr: { type: "button" } });
			button.addEventListener("click", () => {
				if (button.disabled) return;
				button.disabled = true;
				void remove.run().catch(error => {
					status.setText(error instanceof Error ? error.message : String(error));
					status.dataset.state = "error";
				}).finally(() => { button.disabled = false; });
			});
		}
		return { input, commit };
	}

	private buildPropertiesMenu(parent: HTMLElement): void {
		const menu = parent.createEl("details", { cls: "super-csv-editor-properties-menu super-csv-editor-view-transform" });
		this.propertiesMenu = menu;
		const summary = menu.createEl("summary", { cls: "clickable-icon super-csv-editor-search-button", attr: { "aria-label": "Properties", title: "Properties" } });
		setIcon(summary, "list");
		summary.createSpan({ cls: "super-csv-editor-search-button-label", text: "Properties" });
		const panel = menu.createDiv({ cls: "super-csv-editor-properties-popup" });
		let pending = Promise.resolve();
		let backFromRename: (() => void) | undefined;
		let commitEditor: (() => void) | undefined;
		const queuePropertyUpdate = (operation: () => Promise<void>) => {
			const result = pending.then(operation);
			pending = result.catch(() => {});
			return result;
		};
		const finishEditing = () => {
			const commit = commitEditor;
			commitEditor = undefined;
			commit?.();
		};
		const close = () => {
			finishEditing();
			menu.open = false;
			summary.focus();
		};
		const showProperties = (query = "", focusColumn?: number, editColumn = false) => {
			if (!menu.open) return;
			const grid = this.grid;
			const file = this.file;
			const views = this.getViews();
			const selected = this.currentView(views);
			if (!grid || !file || !selected) {
				menu.open = false;
				return;
			}
			const view = viewWithSharedColumns(selected, views[0]?.sharedVirtualColumns);
			backFromRename = undefined;
			commitEditor = undefined;
			panel.empty();
			panel.style.removeProperty("--super-csv-popup-min-width");
			const browse = panel.createDiv();
			const searchBox = browse.createDiv({ cls: "super-csv-editor-view-search" });
			setIcon(searchBox.createSpan({ attr: { "aria-hidden": "true" } }), "search");
			const search = searchBox.createEl("input", { attr: { type: "search", "aria-label": "Find a column", placeholder: "Find a column…" } });
			search.value = query;
			const list = browse.createDiv({ cls: "super-csv-editor-properties-list" });
			const table = grid.getTable();
			const formulas = formulaSources(table.headers, columnCount(table), view);
			const definitions = namedFormulaSources(table.headers, columnCount(table), view, formulas);
			const buttons = new Map(view.columnButtons?.map(button => [viewColumnKey(button.column), button]));
			const types = viewColumnTypes(table.headers, columnCount(table), view);
			const hidden = new Set(view.hiddenColumns?.map(viewColumnKey));
			const references = displayedViewColumns(table.headers, columnCount(table), view);
			const propertyRows = orderedViewColumnIndexes(references, view.columnOrder).map(col => {
				const reference = references[col]!;
				const label = columnLabel(reference.header, col);
				const key = viewColumnKey(reference);
				const row = list.createDiv({ cls: "super-csv-editor-properties-row" });
				const toggle = row.createEl("label", { cls: "super-csv-editor-properties-visibility" });
				const checkbox = toggle.createEl("input", { attr: { type: "checkbox", "aria-label": `Show column ${col + 1}: ${label}` } });
				const handle = row.createEl("button", { cls: "clickable-icon super-csv-editor-property-handle", attr: { type: "button", "aria-label": `Move column ${col + 1}: ${label}` } });
				const columnButton = buttons.get(key);
				setIcon(handle, columnButton ? BUTTON_ICON : formulas.has(col) ? FORMULA_ICON : columnPresentation(table.rows, col, types.get(col)).icon);
				const button = row.createEl("button", { cls: "clickable-icon super-csv-editor-search-button", attr: { type: "button", title: label } });
				button.createSpan({ cls: "super-csv-editor-view-label", text: label });
				const reflectVisibility = () => {
					row.toggleClass("is-column-hidden", !checkbox.checked);
					button.setAttribute("aria-pressed", String(checkbox.checked));
				};
				checkbox.checked = !hidden.has(key);
				reflectVisibility();
				checkbox.addEventListener("change", () => {
					const show = checkbox.checked;
					reflectVisibility();
					pending = pending.then(() => this.file === file ? this.setColumnVisibility(file, view.name, reference, show) : undefined).catch(error => {
						const views = this.getViews();
						const persisted = views.find(candidate => candidate.name === view.name);
						const effective = persisted && viewWithSharedColumns(persisted, views[0]?.sharedVirtualColumns);
						checkbox.checked = !effective?.hiddenColumns?.some(column => viewColumnKey(column) === key);
						reflectVisibility();
						new Notice(error instanceof Error ? error.message : String(error));
					});
				});
				button.addEventListener("click", () => { checkbox.click(); });
				row.addEventListener("click", event => {
					if (event.target === row) checkbox.click();
				});
				const edit = row.createEl("button", { cls: "clickable-icon super-csv-editor-property-edit", attr: { type: "button", "aria-label": `Edit column ${col + 1}: ${label}` } });
				setIcon(edit, "pencil");
				edit.addEventListener("click", () => {
					browse.hidden = true;
					const form = panel.createEl("form", { cls: "super-csv-editor-property-rename" });
					const header = form.createDiv({ cls: "super-csv-editor-view-config-header" });
					const back = header.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Back to properties" } });
					setIcon(back, "chevron-left");
					const editorTitle = header.createSpan({ cls: "super-csv-editor-view-label", text: `Edit ${label}` });
					const dismiss = header.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": "Close properties" } });
					setIcon(dismiss, "x");
					const field = form.createEl("label", { text: "Column name" });
					const name = field.createEl("input", { attr: { type: "text" }, value: reference.header });
					let currentReference = reference;
					const hideTitleField = form.createEl("label", { cls: "super-csv-editor-view-row-numbers" });
					const hideTitle = hideTitleField.createEl("input", { attr: { type: "checkbox" } });
					hideTitleField.appendText("Hide title");
					const titleIsHidden = () => this.getViews().find(candidate => candidate.name === view.name)
						?.hiddenColumnTitles?.some(column => viewColumnKey(column) === viewColumnKey(currentReference)) ?? false;
					hideTitle.checked = titleIsHidden();
					hideTitle.addEventListener("change", () => {
						const checked = hideTitle.checked;
						pending = pending.then(() => this.setColumnTitleHidden(file, view.name, currentReference, checked)).catch(error => {
							hideTitle.checked = titleIsHidden();
							new Notice(error instanceof Error ? error.message : String(error));
						});
					});
					const initialFormula = formulas.get(col);
					let formulaInput: HTMLTextAreaElement | undefined;
					const refreshList = () => {
						finishEditing();
						void pending.then(() => {
							if (!menu.open || !panel.contains(form)) return;
							const matches = columnLabel(currentReference.header, col).toLowerCase().includes(search.value.trim().toLowerCase());
							showProperties(matches ? search.value : "", col);
						});
					};
					if (columnButton) {
						commitEditor = mountButtonEditor(form, name, columnButton, table.headers, definitions, (next, options) => queuePropertyUpdate(async () => {
							await this.saveColumnButton(file, view.name, options, next, currentReference);
							currentReference = { ...currentReference, header: next };
						}), close, () => queuePropertyUpdate(async () => {
							await this.removeColumnButton(file, view.name, currentReference);
							if (panel.contains(form)) {
								commitEditor = undefined;
								if (menu.open) showProperties(search.value);
							}
						}));
					} else if (initialFormula !== undefined) {
						const editor = this.mountFormulaEditor(form, name, initialFormula, (next, expression) => queuePropertyUpdate(async () => {
							const title = currentReference.virtual ? next : currentReference.header;
							await this.setColumnFormula(file, view.name, title, expression, currentReference);
							currentReference = { ...currentReference, header: title };
						}), reference.virtual ? {
							label: "Remove formula",
							run: () => queuePropertyUpdate(async () => {
								await this.setColumnFormula(file, view.name, currentReference.header, "", currentReference);
								if (panel.contains(form)) {
									commitEditor = undefined;
									if (menu.open) showProperties(search.value);
								}
							}),
						} : undefined, reference.virtual === true);
						commitEditor = editor.commit;
						formulaInput = editor.input;
					} else {
						const typeLabel = form.createEl("label", { cls: "super-csv-editor-formula-field", text: "Property type" });
						const select = typeLabel.createEl("select", { cls: "dropdown" });
						for (const [value, text] of [["text", "Text"], ["date", "Date"], ["number", "Number"]]) select.createEl("option", { value, text });
						select.value = columnPresentation(table.rows, col, types.get(col)).type;
						select.addEventListener("change", () => {
							const type = select.value as ViewColumnType;
							pending = pending.then(async () => {
								await this.updateNamedView(file, view.name, saved => {
									const currentKey = viewColumnKey(currentReference);
									const rules = (saved.columnTypes ?? []).filter(rule => viewColumnKey(rule.column) !== currentKey);
									return { ...saved, columnTypes: [...rules, { column: currentReference, type }] };
								});
								types.set(col, type);
								setIcon(handle, columnPresentation(table.rows, col, type).icon);
							}).catch(error => {
								select.value = columnPresentation(table.rows, col, types.get(col)).type;
								new Notice(error instanceof Error ? error.message : String(error));
							});
						});
					}
					if (!reference.virtual) {
						const status = form.createDiv({ cls: "super-csv-editor-formula-feedback", attr: { role: "status" } });
						let submittedName = name.value;
						const commitProperty = commitEditor;
						const commitName = mountPropertyAutosave(form, status, () => name.value, next => {
							submittedName = next;
							return queuePropertyUpdate(async () => {
								if (this.file !== file || this.grid !== grid) throw new Error("Reopen the CSV to rename this column.");
								const table = grid.getTable();
								const index = viewColumns(table.headers, columnCount(table)).findIndex(column => viewColumnKey(column) === viewColumnKey(currentReference));
								if (index < 0) throw new Error("This column changed elsewhere. Open its settings again.");
								grid.renameColumn(index, next);
								const renamed = grid.getTable();
								currentReference = viewColumns(renamed.headers, columnCount(renamed))[index]!;
								if (grid.isDirty()) await this.plugin.saveView(this);
								if (grid.isDirty()) throw new Error("The column name could not be saved.");
								editorTitle.setText("Edit " + columnLabel(currentReference.header, index));
							});
						}, name.value, "Column name updated");
						commitEditor = () => {
							commitName();
							commitProperty?.();
						};
						name.addEventListener("keydown", event => {
							if (event.key === "Escape") name.value = submittedName;
						});
					}
					backFromRename = refreshList;
					back.addEventListener("click", refreshList);
					dismiss.addEventListener("click", close);
					if (formulaInput) formulaInput.focus({ preventScroll: true });
					else {
						name.focus();
						name.select();
					}
				});
				return { row, handle, edit, col, label: label.toLowerCase() };
			});
			const empty = list.createDiv({ cls: "super-csv-editor-order-column-empty", text: "No matching columns" });
			empty.hidden = propertyRows.length > 0;
			const byColumn = new Map(propertyRows.map(item => [item.col, item]));
			wirePropertyReorder(list, propertyRows, (from, to) => {
				const source = propertyRows[from];
				const target = propertyRows[to];
				if (!source || !target || source === target) return;
				pending = pending.then(async () => {
					const previous = this.getViews().find(candidate => candidate.name === view.name);
					if (!previous || this.file !== file) return;
					const indexes = orderedViewColumnIndexes(references, previous.columnOrder);
					indexes.splice(indexes.indexOf(source.col), 1);
					indexes.splice(indexes.indexOf(target.col) + Number(from < to), 0, source.col);
					const columnOrder = indexes.some((col, index) => col !== index) ? indexes.map(col => references[col]!) : undefined;
					await this.replaceView(file, previous, { ...previous, columnOrder });
					propertyRows.splice(0, propertyRows.length, ...indexes.map(col => byColumn.get(col)!));
					const focused = panel.ownerDocument.activeElement === source.handle;
					for (const { row } of propertyRows) list.insertBefore(row, empty);
					if (focused) source.handle.focus({ preventScroll: true });
				}).catch(error => {
					new Notice(error instanceof Error ? error.message : String(error));
				});
			});
			const filterProperties = () => {
				const query = search.value.trim().toLowerCase();
				let hasMatch = false;
				for (const { row, label } of propertyRows) {
					row.hidden = !label.includes(query);
					hasMatch ||= !row.hidden;
				}
				empty.hidden = hasMatch;
			};
			search.addEventListener("input", filterProperties);
			const footer = browse.createDiv({ cls: "super-csv-editor-view-footer" });
			for (const type of ["formula", "button"] as const) {
				const label = type === "formula" ? "Add formula" : "Add button";
				this.toolbarButton(footer, label, type === "formula" ? FORMULA_ICON : BUTTON_ICON, () => {
					browse.hidden = true;
					const form = panel.createEl("form", { cls: "super-csv-editor-property-rename" });
					const header = form.createDiv({ cls: "super-csv-editor-view-config-header" });
					const showList = () => {
						finishEditing();
						void pending.then(() => {
							if (menu.open && panel.contains(form)) showProperties(search.value);
						});
					};
					const back = this.toolbarButton(header, "Back to properties", "chevron-left", showList);
					back.querySelector(".super-csv-editor-search-button-label")?.remove();
					header.createSpan({ text: label });
					backFromRename = showList;
					const field = form.createEl("label", { cls: "super-csv-editor-formula-field", text: "Column name" });
					const name = field.createEl("input", { attr: { type: "text", ...(type === "button" && { placeholder: "Finish" }) } });
					let reference: ViewColumnReference | undefined;
					if (type === "formula") {
						const editor = this.mountFormulaEditor(form, name, undefined, (title, expression) => queuePropertyUpdate(async () => {
							await this.setColumnFormula(file, view.name, title, expression, reference);
							reference = { header: title, occurrence: 1, virtual: true };
						}));
						commitEditor = editor.commit;
					} else {
						commitEditor = mountButtonEditor(form, name, undefined, table.headers, definitions, (title, options) => queuePropertyUpdate(async () => {
							await this.saveColumnButton(file, view.name, options, title, reference);
							reference = { header: title, occurrence: 1, virtual: true };
						}), close);
					}
					name.focus();
				});
			}
			this.toolbarButton(footer, "Add column", "plus", () => {
				close();
				if (this.file === file) grid.addColumnAtEnd();
			});
			this.fitToolbarPopup(panel);
			panel.style.setProperty("--super-csv-popup-min-width", `${panel.getBoundingClientRect().width}px`);
			filterProperties();
			const edit = focusColumn === undefined ? undefined : byColumn.get(focusColumn)?.edit;
			if (editColumn && edit) edit.click();
			else (edit ?? search).focus();
		};
		let editOnOpen: number | undefined;
		this.editButtonProperty = col => {
			if (menu.open) {
				finishEditing();
				void pending.then(() => showProperties("", col, true));
			} else {
				editOnOpen = col;
				menu.open = true;
			}
		};
		menu.addEventListener("toggle", () => {
			const col = editOnOpen;
			editOnOpen = undefined;
			if (menu.open) showProperties("", col, col !== undefined);
			else finishEditing();
		});
		menu.addEventListener("keydown", event => {
			if (!menu.open) return;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				if (backFromRename) backFromRename();
				else close();
				return;
			}
			if (backFromRename) return;
			if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
			const controls = Array.from(panel.querySelectorAll<HTMLElement>("button, input")).filter(control => !control.closest("[hidden]"));
			const index = controls.indexOf(event.target as HTMLElement);
			const next = event.key === "ArrowDown" ? controls[index + 1] : controls[index < 0 ? controls.length - 1 : index - 1];
			event.preventDefault();
			(next ?? summary).focus();
		});
		this.registerDomEvent(this.contentEl.ownerDocument, "pointerdown", event => {
			if (menu.open && !event.composedPath().includes(menu)) {
				finishEditing();
				menu.open = false;
			}
		});
	}

	/**
	 * Binds Ctrl/Cmd+F to the search box.
	 *
	 * The scope is assigned to `this.scope` (the documented view hotkey slot)
	 * AND pushed onto the keymap while this leaf is active. The push is what
	 * actually wins: Obsidian binds Mod+F to `editor:open-search` on the app
	 * scope, and the hotkey manager consumes the key for that command whether or
	 * not it can run — so a view-scope-only binding never gets a look in. Popping
	 * it when the leaf goes inactive is what lets a note keep its own Ctrl+F.
	 */
	private registerSearchScope(): void {
		if (this.searchScope) return;
		const scope = new Scope(this.app.scope);
		scope.register(["Mod"], "f", (event: KeyboardEvent) => {
			event.preventDefault();
			this.openSearch();
			// Returning false CONSUMES the key, so Obsidian's own Mod+F does not
			// also fire.
			return false;
		});
		this.searchScope = scope;
		this.scope = scope;
		this.register(() => this.setSearchScopeActive(false));
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf: WorkspaceLeaf | null) => {
				this.setSearchScopeActive(leaf === this.leaf);
			}),
		);
		// A restored layout can make a CSV tab active without emitting the
		// event; focusing the view is proof enough that it is the one in front.
		this.registerDomEvent(this.containerEl, "focusin", () => this.setSearchScopeActive(true));
		// Last line of defence, and the most reliable one: handle Mod+F on the
		// window in the capture phase whenever it comes from inside this view.
		// Obsidian's keymap runs first but only calls `stopPropagation` (not
		// `stopImmediatePropagation`), so this listener still fires even when
		// the keymap has already "consumed" the key for its own editor search.
		this.registerDomEvent(
			window,
			"keydown",
			(event: KeyboardEvent) => {
				if (event.key !== "f" && event.key !== "F") return;
				if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
				const target = event.target as Node | null;
				if (!target || !this.containerEl.contains(target)) return;
				event.preventDefault();
				this.openSearch();
			},
			{ capture: true },
		);
		this.setSearchScopeActive(
			this.app.workspace.getActiveViewOfType(CsvView) === this,
		);
	}

	private setSearchScopeActive(active: boolean): void {
		const scope = this.searchScope;
		if (!scope) return;
		if (active && !this.searchScopePushed) {
			this.app.keymap.pushScope(scope);
			this.searchScopePushed = true;
		} else if (!active && this.searchScopePushed) {
			this.app.keymap.popScope(scope);
			this.searchScopePushed = false;
		}
	}

	/** Shows the search row if it is hidden, hides it if it is already up. */
	toggleSearch(): void {
		if (this.searchOpen) this.closeSearch();
		else this.openSearch();
	}

	/** Reveals the search row and puts the caret in it. */
	openSearch(): void {
		const row = this.searchRowEl;
		const input = this.searchInputEl;
		if (!row || !input || (this.activeViewName === ORIGINAL_VIEW && !this.currentSourcePaths().length)) return;
		row.removeClass("is-hidden");
		this.searchOpen = true;
		// The button reads as "on" while the box is up, the way a toggled icon
		// control does everywhere else in Obsidian.
		this.searchButtonEl?.addClass("is-active");
		this.updateSearchScope();
		input.focus();
		input.select();
	}

	/** Opens the search bar scoped to a single column. */
	openSearchInColumn(col: number): void {
		if (this.activeViewName === ORIGINAL_VIEW && !this.currentSourcePaths().length) return;
		this.searchColumn = col;
		this.openSearch();
		this.applySearch();
	}

	/** Hides the search row and drops the filter, so the whole sheet returns. */
	closeSearch(): void {
		if (!this.searchRowEl) return;
		this.searchRowEl.addClass("is-hidden");
		this.searchOpen = false;
		this.searchColumn = null;
		this.searchButtonEl?.removeClass("is-active");
		if (this.searchInputEl) this.searchInputEl.value = "";
		if (this.searchReplaceInputEl) this.searchReplaceInputEl.value = "";
		this.updateSearchScope();
		this.grid?.setFilter("", null);
		this.updateSearchCount();
		this.gridHost?.focus();
	}

	/** Clears the box without stealing focus; used when a new file is loaded. */
	private resetSearch(): void {
		if (this.searchInputEl) this.searchInputEl.value = "";
		if (this.searchReplaceInputEl) this.searchReplaceInputEl.value = "";
		this.searchRowEl?.addClass("is-hidden");
		this.searchOpen = false;
		this.searchColumn = null;
		this.searchButtonEl?.removeClass("is-active");
		this.updateSearchScope();
		this.updateSearchCount();
	}

	private updateSearchScope(): void {
		const chip = this.searchScopeEl;
		const input = this.searchInputEl;
		if (this.searchColumn === null) {
			chip?.addClass("is-hidden");
			if (input) input.placeholder = "Find...";
			return;
		}
		const header =
			this.grid?.getTable().headers[this.searchColumn]?.trim() ||
			`Column ${this.searchColumn + 1}`;
		if (chip) {
			chip.removeClass("is-hidden");
			chip.setText(`${header} ×`);
		}
		if (input) input.placeholder = `Find in "${header}"...`;
	}

	private applySearch(): void {
		this.grid?.setFilter(this.searchInputEl?.value ?? "", this.searchColumn);
		this.updateSearchCount();
	}

	/**
	 * Keeps the search row's readout in step with the grid: how many of the
	 * sheet's rows the filter kept.
	 */
	private updateSearchCount(): void {
		const query = this.searchInputEl?.value ?? "";
		const filtered = query.trim() !== "";
		const { shown, total } = this.grid?.filterCounts() ?? { shown: 0, total: 0 };
		const rowCount = this.file ? `${shown} ${shown === 1 ? "row" : "rows"}` : "";
		this.viewCount?.setText(rowCount);
		this.viewCount?.parentElement?.setAttribute("aria-label", rowCount || "Row count");
		this.viewCount?.parentElement?.setAttribute("title", rowCount || "Row count");
		if (this.rowCountMenu?.open) this.rowCountMenu.querySelector<HTMLElement>(".super-csv-editor-row-count-heading")?.setText(rowCount);
		if (this.searchCountEl) {
			this.searchCountEl.setText(
				!filtered ? "" : shown === 0 ? "No results" : `${shown} of ${total} rows`,
			);
		}
	}

	// ── Delegated actions (commands, menus, plugins) ────────────────────────

	addRow(): void {
		this.grid?.addRow();
	}

	removeRow(): void {
		this.grid?.removeRow();
	}

	addColumn(): void {
		this.grid?.addColumn();
	}

	addColumnAtEnd(): void {
		this.grid?.addColumnAtEnd();
	}

	removeColumn(): void {
		this.grid?.removeColumn();
	}

	moveRowUp(): void {
		this.grid?.moveRowUp();
	}

	moveRowDown(): void {
		this.grid?.moveRowDown();
	}

	moveColumnLeft(): void {
		this.grid?.moveColumnLeft();
	}

	moveColumnRight(): void {
		this.grid?.moveColumnRight();
	}

	editFocusedCell(): void {
		this.grid?.editFocusedCell();
	}

	undo(): void {
		this.grid?.undo();
	}

	redo(): void {
		this.grid?.redo();
	}

	isDirty(): boolean {
		return this.grid?.isDirty() ?? false;
	}

	/** The parsed table, for link scanning. */
	getTable(): CsvTable | null {
		return this.grid?.getTable() ?? null;
	}
}
