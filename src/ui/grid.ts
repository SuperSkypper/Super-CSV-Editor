import type { CsvSource } from "./saveQueue.ts";
import type { EmbedDocument } from "./embedDocument.ts";
import { rewriteCsvLinks } from "./renameLinks.ts";
import { VirtualRows } from "./virtualRows.ts";
import { combineCsvTables, type CombinedCellOrigin, type CombinedRowOrigin } from "../parser/combinedCsv.ts";
import {
	Modal,
	Notice,
	Platform,
	Setting,
	Menu,
	setIcon,
	type App,
	type TFile,
} from "obsidian";
import { detectDelimiter } from "../parser/detect.ts";
import {
	columnCount,
	csvDataText,
	parseCsv,
	stringifyCsv,
	type CsvTable,
} from "../parser/csv.ts";
import { displayedViewColumns, orderedViewColumnIndexes, savedViewFilter, viewColumn, viewColumnKey, viewColumnTypes, viewSorts, viewButtonActions, type SavedCsvView, type ViewColumnButton, type ViewColumnReference, type ViewColumnType } from "../parser/savedViews.ts";
import type { FilterGroup } from "../parser/viewFilters.ts";
import { columnPresentation } from "./columnPresentation.ts";
import {
	clone,
	deleteColumns,
	deleteRows,
	duplicateRow,
	insertColumn,
	insertRow,
	moveColumn,
	moveRow,
	renameColumn,
	setCell,
	setCellInPlace,
	reindexRagged,
	sortRows,
	reorderRows,
	rowComparator,
	type SortDirection,
} from "../parser/table.ts";
import {
	clampFocus,
	nextFocus,
	skipHiddenRows,
	type Direction,
	type Focus,
} from "./navigation.ts";
import { compileRowFilter, matchingRowIndexes, resolveFilterValue } from "./filter.ts";
import {
	clearedSelection,
	rangeBetween,
	selectedCells,
	shiftTo,
	toggleExtra,
	isSelected,
	type Selection,
} from "./selection.ts";
import { cellDisplayWidth, formatDisplayValue, stripInvisible } from "./format.ts";
import { BUTTON_ICON, FORMULA_ICON, formulaSources, namedFormulaSources, logDurationColumns, type LogDurationColumns } from "./logDuration.ts";
import { compileRowButton } from "./rowButton.ts";
import { compileObsidianFormula } from "./obsidianFormula.ts";
import { splitWikilinks } from "./wikilinks.ts";
import {
	canPasteGrid,
	clearCells,
	isMarkdownTable,
	parseMarkdownTable,
	copyToClipboard,
	serializeMarkdownTable,
	cutToClipboard,
	parseClipboardGrid,
	pasteGrid,
	fillSelection,
} from "./clipboard.ts";
import { isCsvPath } from "./guard.ts";
import { LinkSuggestPopover } from "./linkSuggestPopover.ts";
import { linkResolution } from "./linkResolution.ts";
import { clampVisibleRow, visibleRowCount, type RowLimit } from "./rowLimit.ts";
import {
	widestTextsByColumn,
	AutoFitTextCache,
	widestTextInColumn,
	resizeWidth,
	clampColumnWidth,
	DEFAULT_COLUMN_WIDTH,
	GHOST_COLUMN_WIDTH,
	MIN_COLUMN_WIDTH,
	type ColumnWidthLimits,
	type ManualWidths,
} from "./columns.ts";

/** Class of the inline cell editor; gesture guards exempt it by selector. */
export const EDITOR_CLASS = "super-csv-editor-cell-editor";

/** Matches the inline cell editor, wherever the gesture was aimed. */
export const EDITOR_SELECTOR = `.${EDITOR_CLASS}`;

/**
 * Obsidian renders its own menus, modals, suggestion lists and popovers
 * outside the grid. A click in one of them is not "clicking away from the
 * grid", so the selection must survive it.
 */
const OVERLAY_SELECTORS = [
	".menu-container",
	".menu",
	".modal-container",
	".suggestion-container",
	".popover",
];

function isObsidianOverlay(target: EventTarget | null): boolean {
	const el = target as Element | null;
	if (!el || typeof el.closest !== "function") return false;
	return OVERLAY_SELECTORS.some((selector) => el.closest(selector) !== null);
}

/**
 * True when the keystroke is aimed at somewhere the user types: a text field,
 * a `<select>`, or any editable box. The grid's keyboard lock must let these
 * through — the rename-column dialog (and the quick switcher, search boxes and
 * so on) live outside the grid, so a cell selection left the lock swallowing
 * every character and the field could not be written in.
 */
function isTextEntry(target: EventTarget | null): boolean {
	const el = target as HTMLElement | null;
	if (!el || typeof el.closest !== "function") return false;
	if (el.isContentEditable) return true;
	return el.closest("input, textarea, select, [contenteditable]") !== null;
}

export const CSV_VIEW_TYPE = "super-csv-editor-view";

/**
 * Extra pixels per column so a measured width never lands a pixel short.
 *
 * Under `table-layout: fixed` a cell's client width is border-box, so a column
 * sized to exactly text + padding + its own borders is still one border short:
 * the adjacent cell's border consumes the last pixel and the final character
 * renders as an ellipsis. Verified against the vault's own CSVs, where every
 * column clipped by exactly this amount.
 */
const CELL_BORDER_SLACK_PX = 2;

/** How many undo steps are kept. */
const UNDO_LIMIT = 50;

const VIRTUAL_ROW_THRESHOLD = 1000;

/**
 * Width of the row-number gutter on the left.
 *
 * It is presentation only: the numbers are never part of the CSV, so the gutter
 * is not a column of the table and cannot be edited or serialised.
 */
const GUTTER_WIDTH_PX = 46;

/**
 * What the grid needs from its owner. The standalone file view and the
 * `![[file.csv]]` embed both supply this, which is what makes the embed behave
 * exactly like the opened file instead of a read-only preview.
 */
export interface GridHost {
	/** Called after every mutation that changed the data, to schedule a save. */
	onChange(): void;
	combinedCellWriter?(origin: CombinedCellOrigin): ((value: string) => Promise<void>) | undefined;
	writeCombinedRows?: (updates: { source: number; update: (table: CsvTable) => CsvTable }[]) => Promise<void>;
	replayCombinedEdit?: (direction: "undo" | "redo") => Promise<void>;
	onCombinedEditEnd?(saved: boolean): Promise<void> | void;
	/** The note a wikilink click resolves against, as a vault path. */
	getSourcePath(): string | undefined;
	/** Opens the search bar scoped to a single column, when the host has one. */
	onSearchColumn?(col: number): void;
	onHideColumn?(col: number): void;
	onSetColumnTitleHidden?(col: number, hidden: boolean): void;
	onEditButtonColumn?(col: number): void;
	onDeleteButtonColumn?(col: number): void;
	onSortColumn?(col: number, direction: "asc" | "desc"): void;
	allowViewTransforms?(): boolean;
	getUnavailableMessage?(table: CsvTable): string | undefined;
	/** Optional min/max column width bounds (in px) from plugin settings. */
	getColumnWidthLimits?(): Partial<ColumnWidthLimits>;
}

interface GridOptions {
	showStatus?: boolean;
	showAddButtons?: boolean;
	document?: EmbedDocument;
	view?: { selected?: SavedCsvView; allFilters?: FilterGroup; sourcePath?: string };
}

class RenameColumnModal extends Modal {
	private value: string;

	constructor(app: App, initial: string, private onSubmit: (name: string) => void) {
		super(app);
		this.value = initial;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		new Setting(contentEl)
			.setName("Column name")
			.addText((text) => {
				text.setValue(this.value);
				text.setPlaceholder("Column name").onChange((v) => (this.value = v));
				text.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						this.submit();
					}
				});
				window.setTimeout(() => {
					text.inputEl.focus();
					text.inputEl.select();
				}, 0);
			});
		new Setting(contentEl)
			.addButton((b) => b.setButtonText("Cancel").onClick(() => this.close()))
			.addButton((b) =>
				b.setButtonText("Rename").setCta().onClick(() => this.submit()),
			);
	}

	private submit(): void {
		this.onSubmit(this.value);
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/**
 * The CSV grid: rendering, focus, selection, inline editing, clipboard,
 * undo/redo, column sizing, reordering and sorting.
 *
 * It is deliberately not a view. Both `CsvView` (a standalone tab) and
 * `CsvEmbedComponent` (an `![[file.csv]]` inside a note) own one of these, so
 * every feature lives in exactly one place and the embed cannot drift from the
 * full view.
 */
export class GridController implements CsvSource {
	private table: CsvTable = { headers: [], rows: [], raggedRows: [] };
	private baseTable?: CsvTable;
	private extraTables: CsvTable[] = [];
	private hiddenSources: ReadonlySet<number> = new Set();
	private combinedCellOrigin?: ReturnType<typeof combineCsvTables>["cellOrigin"];
	private combinedRowOrigin?: ReturnType<typeof combineCsvTables>["rowOrigin"];
	private combinedColumnOrigin?: ReturnType<typeof combineCsvTables>["columnOrigin"];
	private combinedCellWriter?: (value: string) => Promise<void>;
	private combinedWrite?: Promise<void>;
	private delimiter = ",";
	private focus: Focus = { row: 0, col: 0 };
	/**
	 * Null means nothing is selected — which is also the state a freshly opened
	 * grid starts in. Clicking outside the grid clears it, in the standalone
	 * view as well as inside an embed.
	 */
	private selection: Selection | null = null;
	private original = "";
	private savedDiskText = "";
	private saving = false;
	/** Cached dirty flag so `updateStatus()` does not re-serialise the whole CSV. */
	private dirty = false;
	private editor: HTMLTextAreaElement | null = null;
	private editorOrigin: Focus | null = null;
	/** A redraw asked for mid-edit, held until the editor closes. */
	private refreshPending = false;
	/** The `[[` autocomplete for the open cell editor, if any. */
	private suggest: LinkSuggestPopover | null = null;
	private rowEls = new Map<number, HTMLElement>();
	private virtualRows: VirtualRows | null = null;
	private cellByKey = new Map<string, HTMLElement>();
	private paintedSelected = new Set<HTMLElement>();
	private paintedFocused: HTMLElement | null = null;
	private statusEl: HTMLElement | null = null;
	private flashTimer: number | null = null;
	private calculateLogDuration = false;
	private durationColumns?: LogDurationColumns;
	private readonly columnButtons = new Map<number, ViewColumnButton>();
	private readonly rowButtonActions = new Map<number, ReturnType<typeof compileRowButton>>();
	private readonly columnFormulas = new Map<number, ReturnType<typeof compileObsidianFormula>>();
	private columnTypes = new Map<number, ViewColumnType>();
	private durationTimer: number | null = null;
	private readonly runningFormulaCells = new Map<HTMLElement, { row: number; col: number }>();
	/** Whether this grid shows the status bar; false inside an embed. */
	private showStatus = true;
	/**
	 * Whether the host uses a slack-filler column to keep measured widths.
	 * The last visible column can take the slack itself. An embed must
	 * NOT have it, because a filler that claims all the space prevents the embed
	 * from shrink-wrapping around its table. Tied to `showStatus`, which already
	 * distinguishes the two hosts.
	 */
	private fillSlack = true;
	/** Whether the "+ New row" / "+" strips are drawn. */
	private showAddButtons = false;
	private dragging = false;
	/** Set when a column-header drag actually moved; cleared on the next mouseup. */
	private wasColumnDragged = false;
	private manualWidths: ManualWidths = {};
	private finishColumnResize?: () => void;
	private readonly buttonWidths = new Map<string, number>();
	private hiddenColumnTitles = new Set<string>();
	private undoStack: CsvTable[] = [];
	private redoStack: CsvTable[] = [];
	private detachKeydown: (() => void) | null = null;
	private detachOutsideClick: (() => void) | null = null;
	/** Removes the document-level keyboard lock listener; torn down on dispose. */
	private detachKeyboardLock: (() => void) | null = null;
	/** Clears the cell drag-selection flag on mouseup; torn down on dispose. */
	private detachDragEnd: (() => void) | null = null;
	/** Re-anchors the "+" when the table's width changes; torn down on dispose. */
	private addColObserver: ResizeObserver | null = null;
	/** Re-pins the "+" strip; set by anchorAddColumn, called by a live resize. */
	private repinAddColumn: (() => void) | null = null;
	/** Re-anchors the "+ New row" bar; torn down on dispose. */
	private addRowObserver: ResizeObserver | null = null;
	/** Removes the "+ New row" bar's scroll listener; torn down on dispose. */
	private detachAddRowScroll: (() => void) | null = null;
	/** Removes the "+ new column" strip's scroll listener; torn down on dispose. */
	private detachAddColScroll: (() => void) | null = null;

	/**
	 * The search filter driving which rows are drawn.
	 *
	 * The search box itself lives in the view's chrome (a Bases-style toolbar),
	 * not in the grid, so the same server serves the standalone view only. The
	 * grid just needs to know the query to hide the rows that do not match; an
	 * embed never sets one, so it always draws every row.
	 */
	private filterQuery = "";
	private savedView?: SavedCsvView;
	private rowFilters: FilterGroup[] = [];
	private viewFilterSourcePath?: string;
	private hiddenColumns = new Set<number>();
	private shownColumns: number[] = [];
	private editableColumns: number[] = [];
	private displayedColumns: ViewColumnReference[] = [];
	/** Column index the search filter is scoped to, or null for all columns. */
	private filterColumn: number | null = null;
	/** Data rows the active filter hides, recomputed on every render. */
	private hiddenRows = new Set<number>();

	constructor(
		private containerEl: HTMLElement,
		private app: App,
		private host: GridHost,
	) {}

	/** The file this grid writes to, when the owner has one. */
	file: TFile | null = null;

	// ── Lifecycle ─────────────────────────────────────────────────────────

	/**
	 * Starts listening for keys. The container is not a text field, so without a
	 * tabindex it never becomes document.activeElement and no shortcut reaches
	 * the handler.
	 */
	mount(): void {
		if (this.detachKeydown) return;
		this.containerEl.tabIndex = -1;
		const handler = (event: KeyboardEvent): void => this.onGridKeydown(event);
		this.containerEl.addEventListener("keydown", handler);
		this.detachKeydown = () => this.containerEl.removeEventListener("keydown", handler);

		// On the document in the capture phase, because the click that should
		// clear the selection usually happens OUTSIDE this container and would
		// never reach a listener bound to it.
		const outside = (event: MouseEvent): void => {
			this.onOutsidePointer(event);
		};
		document.addEventListener("mousedown", outside, true);
		this.detachOutsideClick = () =>
			document.removeEventListener("mousedown", outside, true);

		// Keyboard lock: whenever a cell is selected or an editor is open,
		// Obsidian's own shortcuts (command palette, note navigation, etc.)
		// must not fire while the user is working in the grid.
		//
		// Events that land INSIDE the grid are left completely alone: this is a
		// capture-phase listener, so it runs BEFORE the cell and editor
		// handlers. Stopping one of those here would silently kill typing in
		// the cell editor — which is exactly what happened when this blocked
		// unconditionally. Only keys arriving from OUTSIDE are consumed.
		const lock = (event: KeyboardEvent): void => {
			if (this.containerEl.contains(event.target as Node)) return;
			// Keys aimed at a text field or an Obsidian overlay belong to that
			// field/menu, not to the grid. This is what lets the rename-column
			// dialog be typed into while a cell is still selected.
			if (isTextEntry(event.target) || isObsidianOverlay(event.target)) return;
			// Escape while an editor is open must reach the editor's own
			// handler, which calls cancelEdit(). Consuming it here instead
			// would leave the editor open — the key never gets a chance to
			// do what it is bound to.
			if (this.editor !== null) return;
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				this.deselect();
				return;
			}
			if (this.selection !== null) {
				event.preventDefault();
				event.stopPropagation();
			}
		};
		document.addEventListener("keydown", lock, true);
		this.detachKeyboardLock = () =>
			document.removeEventListener("keydown", lock, true);

		// The drag-selection flag is raised on a cell's mousedown, but nothing
		// lowered it again, so it stayed true for the rest of the session. The
		// hover handler only extends the selection while a button is held, which
		// hid the leak — but any primary-button drag that happened to pass over
		// the grid would select cells. Clearing it on every mouseup closes that.
		const endDrag = (): void => {
			this.dragging = false;
		};
		window.addEventListener("mouseup", endDrag);
		this.detachDragEnd = () => window.removeEventListener("mouseup", endDrag);
	}

	dispose(): void {
		this.finishColumnResize?.();
		this.stopDurationTimer();
		this.detachKeydown?.();
		this.detachKeydown = null;
		this.detachOutsideClick?.();
		this.detachOutsideClick = null;
		this.detachKeyboardLock?.();
		this.detachKeyboardLock = null;
		this.detachDragEnd?.();
		this.detachDragEnd = null;
		this.addColObserver?.disconnect();
		this.addColObserver = null;
		this.repinAddColumn = null;
		this.addRowObserver?.disconnect();
		this.addRowObserver = null;
		this.detachAddRowScroll?.();
		this.detachAddRowScroll = null;
		this.detachAddColScroll?.();
		this.detachAddColScroll = null;
		if (this.flashTimer !== null) {
			window.clearTimeout(this.flashTimer);
			this.flashTimer = null;
		}
		this.virtualRows?.dispose();
		this.virtualRows = null;
		this.rowEls.clear();
		this.cellByKey.clear();
		this.paintedSelected.clear();
		this.paintedFocused = null;
		this.undoStack = [];
		this.redoStack = [];
		// The popover is attached to document.body, not to the container, so
		// nothing else removes it and it would outlive the grid.
		this.suggest?.close();
		this.suggest = null;
	}

	/** Parses raw file text into the grid and resets history and selection. */
	loadText(text: string, delimiterSetting: string, options: GridOptions = {}): void {
		this.baseTable = undefined;
		this.extraTables = [];
		this.combinedCellOrigin = undefined;
		this.combinedRowOrigin = undefined;
		this.combinedColumnOrigin = undefined;
		const { showStatus = true, showAddButtons = false, document, view } = options;
		this.savedDiskText = text;
		this.saving = false;
		this.delimiter = document?.delimiter ?? (delimiterSetting === "auto" ? detectDelimiter(text) : delimiterSetting);
		this.table = document?.table ?? parseCsv(text, this.delimiter);
		this.undoStack = [];
		this.redoStack = [];
		// Opening a file must not pre-select a cell: a highlight the user never
		// asked for reads as an edit target and gets copied or cleared by a
		// stray Ctrl+C. The focus anchor still starts at the first cell, so
		// arrow keys work immediately without selecting anything.
		this.focus = { row: 0, col: 0 };
		this.selection = null;
		// The search filter belongs to the file that was open, so a different
		// file arrives unfiltered (the view also clears its own search box).
		this.filterQuery = "";
		this.calculateLogDuration = view?.selected !== undefined;
		this.savedView = view?.selected;
		this.rowFilters = [view?.allFilters, savedViewFilter(view?.selected)].filter(group => group !== undefined);
		this.viewFilterSourcePath = view?.sourcePath;
		this.filterColumn = null;
		this.hiddenRows = new Set();
		// Widths are per-column, so they cannot carry over to a different file.
		this.manualWidths = {};
		this.buttonWidths.clear();
		this.showStatus = showStatus;
		// An embed renders no status bar, and by the same token no slack filler:
		// it is the flag that already says "this is inside a note".
		this.fillSlack = showStatus;
		this.showAddButtons = showAddButtons;
		this.render(showStatus);
		// Normalise the baseline to what the grid actually serialises, so a
		// byte-for-byte round-trip mismatch can never leave a freshly opened file
		// reporting "modified" (and saving on close) without an edit.
		this.original = document?.baseline ?? this.getViewData();
		this.dirty = false;
	}

	/**
	 * Re-renders unless a cell is being edited, in which case the rebuild is
	 * DEFERRED until the edit is committed.
	 *
	 * `render()` throws the whole grid away, so calling it while the inline
	 * editor is open destroys the textarea and loses whatever the user had
	 * typed. Every redraw that is driven by something OUTSIDE the grid — the
	 * metadata cache's "resolved"/"rename" repaints, a settings toggle — goes
	 * through here, so an edit in progress is never yanked away mid-keystroke.
	 */
	private renderOrDefer(): void {
		if (this.editor) {
			this.refreshPending = true;
			return;
		}
		this.render(this.showStatus);
	}

	/**
	 * Applies both chrome toggles in one render, so an embed reacting to a
	 * settings change rebuilds the grid once instead of twice.
	 */
	applyChrome(options: { showAddButtons: boolean; showStatus: boolean }): void {
		if (
			this.showAddButtons === options.showAddButtons &&
			this.showStatus === options.showStatus
		) {
			return;
		}
		this.showAddButtons = options.showAddButtons;
		this.showStatus = options.showStatus;
		// Keep the filler in step: it follows the status bar as the "am I an
		// embed?" flag, and a stale value here would leave a filler in an embed
		// (stopping its shrink-wrap) or drop it from the full view.
		this.fillSlack = options.showStatus;
		this.renderOrDefer();
	}

	private getRowLimit(): RowLimit {
		return this.savedView?.limit ?? null;
	}

	/** Re-renders from the current table, e.g. after settings changed. */
	refresh(): void {
		this.renderOrDefer();
	}

	/**
	 * Updates resolved/unresolved styling on rendered wikilinks in place,
	 * without rebuilding the entire table DOM.
	 */
	renameLinks(rewrite: (value: string) => string): void {
		if (this.baseTable) return;
		// Published rows may be shared with other embeds. Copy only rows whose links change.
		const updateCells = (cells: string[]): string[] => {
			let updated = cells;
			for (let col = 0; col < cells.length; col++) {
				const next = rewrite(cells[col]!);
				if (next === cells[col]) continue;
				if (updated === cells) updated = cells.slice();
				updated[col] = next;
			}
			return updated;
		};
		const update = (table: CsvTable): CsvTable => {
			const headers = updateCells(table.headers);
			let rows = table.rows;
			for (let i = 0; i < rows.length; i++) {
				const cells = updateCells(rows[i]!);
				if (cells === rows[i]) continue;
				if (rows === table.rows) rows = rows.slice();
				rows[i] = cells;
			}
			return headers === table.headers && rows === table.rows ? table : { ...table, rows, headers };
		};
		const next = update(this.table);
		const changed = next !== this.table;
		this.table = next;
		this.undoStack = this.undoStack.map(update);
		this.redoStack = this.redoStack.map(update);
		this.original = rewriteCsvLinks(this.original, this.delimiter, rewrite);
		if (this.editor) {
			const next = rewrite(this.editor.value);
			if (next !== this.editor.value) this.editor.value = next;
		}
		if (changed) this.renderOrDefer();
	}

	refreshLinks(): void {
		const links = this.containerEl.querySelectorAll<HTMLElement>(
			".super-csv-editor-wikilink",
		);
		for (let i = 0; i < links.length; i++) {
			const link = links[i];
			const target = link?.dataset.target;
			if (!link || !target) continue;
			link.classList.toggle("is-unresolved", !this.resolvesToFile(target));
		}
	}

	/**
	 * Applies the search filter in place by toggling `is-filtered-out` on the
	 * existing row elements — avoiding a full table DOM rebuild on every
	 * keystroke in the search box.
	 */
	setFilter(query: string, column: number | null = null): void {
		if (this.filterQuery === query && this.filterColumn === column) return;
		this.filterQuery = query;
		this.filterColumn = column;
		if (this.savedView?.group !== undefined || this.containerEl.hasClass("super-csv-editor-embed") || this.getRowLimit() !== null || this.visibleRows() > VIRTUAL_ROW_THRESHOLD) {
			this.renderOrDefer();
			return;
		}
		this.recomputeFilter();
		for (const [row, element] of this.rowEls) {
			element.classList.toggle(
				"is-filtered-out",
				this.hiddenRows.has(row),
			);
		}
		this.refitVisibleColumns();
		this.refreshDurationCells();
		this.paint();
		this.updateStatus();
	}

	setSavedView(view?: SavedCsvView, allViewFilters?: FilterGroup, sourcePath?: string): void {
		this.calculateLogDuration = view !== undefined;
		const duration = this.calculateLogDuration ? logDurationColumns(this.table.headers) : undefined;
		const durationChanged = duration?.now !== this.durationColumns?.now || duration?.start !== this.durationColumns?.start || duration?.end !== this.durationColumns?.end;
		const rowFilters = [allViewFilters, savedViewFilter(view)].filter(group => group !== undefined);
		if (!view?.hideRowNumbers && !view?.hideEmptyColumns && !view?.hiddenColumns?.length && !view?.hiddenColumnTitles?.length && !view?.columnOrder?.length && !view?.columnFormulas?.length && !view?.columnButtons?.length && !view?.columnTypes?.length && !rowFilters.length && !viewSorts(view).length && view?.group === undefined && view?.limit === undefined && view?.minColumnWidth === undefined && view?.maxColumnWidth === undefined) view = undefined;
		if (!durationChanged && this.viewFilterSourcePath === sourcePath && JSON.stringify(this.savedView) === JSON.stringify(view) && JSON.stringify(this.rowFilters) === JSON.stringify(rowFilters)) return;
		this.savedView = view;
		this.rowFilters = rowFilters;
		this.viewFilterSourcePath = sourcePath;
		this.focus = { ...this.focus, row: clampVisibleRow(this.focus.row, this.visibleRows()) };
		this.selection = null;
		this.renderOrDefer();
	}

	setAdditionalTables(extras: CsvTable[], hiddenSources: ReadonlySet<number> = new Set()): void {
		const combined = extras.length > 0 || hiddenSources.has(0);
		if (!this.baseTable && !combined) return;
		const base = this.baseTable ?? this.table;
		this.baseTable = combined ? base : undefined;
		this.extraTables = extras;
		this.hiddenSources = hiddenSources;
		const projection = combined ? combineCsvTables([base, ...extras], hiddenSources) : undefined;
		this.combinedCellOrigin = projection?.cellOrigin;
		this.combinedRowOrigin = projection?.rowOrigin;
		this.combinedColumnOrigin = projection?.columnOrigin;
		this.table = projection?.table ?? base;
		this.selection = null;
		this.render(this.showStatus);
	}

	private isFiltered(): boolean {
		return this.rowFilters.length > 0 || this.filterQuery.trim() !== "";
	}

	private matchingRows(): number[] {
		const rows = matchingRowIndexes(this.table, this.filterQuery, this.filterColumn);
		if (!this.rowFilters.length) return rows;
		const sourcePath = this.viewFilterSourcePath;
		const context = sourcePath ? {
			sourcePath,
			resolveLink: (target: string) => this.app.metadataCache.getFirstLinkpathDest(target, this.file?.path ?? "")?.path,
		} : undefined;
		const tests = this.rowFilters.map(group => compileRowFilter(this.table.headers, group, context));
		return rows.filter(row => tests.every(test => test(this.table.rows[row]!)));
	}

	/**
	 * How many rows the filter shows, and how many exist, for the count readout.
	 *
	 * Derived from the query rather than from `hiddenRows` so it is correct even
	 * before the next render has run — `renderOrDefer` may have deferred the
	 * rebuild, and the readout must not lag a frame behind the box.
	 */
	filterCounts(): { shown: number; total: number } {
		const total = this.visibleRows();
		if (!this.isFiltered()) return { shown: total, total };
		const shown = this.matchingRows().length;
		return { shown: visibleRowCount(shown, this.getRowLimit()), total };
	}

	/**
	 * Re-reads the file's text into the grid because something outside Obsidian
	 * changed it (an editor, a script, a sync client).
	 *
	 * `loadText` is for opening a file: it resets widths, undo and selection,
	 * which is correct on open and wrong on a reload — throwing away the user's
	 * column sizing because another program touched the file is a regression
	 * they did not ask for. This keeps both, and only the scroll position is
	 * re-pinned by the render. It returns false when the grid is skipped
	 * (unsaved edits would otherwise be silently discarded), which is the
	 * caller's cue to leave the view alone.
	 */
	reload(text: string, document?: EmbedDocument): boolean {
		// Never rebuild the grid out from under an open cell editor: the render
		// below destroys the textarea, so reloading mid-typing would silently
		// discard whatever the user had already entered.
		if (this.editor) return false;
		// The grid holds edits the file does not have yet. Overwriting them
		// with the on-disk text would lose work, so a dirty grid is left alone.
		if (this.saving || this.isDirty()) return false;
		if (this.baseTable) {
			this.delimiter = document?.delimiter ?? this.delimiter;
			this.baseTable = document?.table ?? parseCsv(text, this.delimiter);
			this.savedDiskText = text;
			this.original = document?.baseline ?? stringifyCsv(this.baseTable, this.delimiter);
			this.undoStack = [];
			this.redoStack = [];
			this.setAdditionalTables(this.extraTables, this.hiddenSources);
			return true;
		}
		this.savedDiskText = text;
		// Nothing to do when the on-disk bytes already match our baseline. This
		// is the common case for the plugin's OWN writes: `vault.modify` fires
		// the same "modify" event an external editor would, and reparsing there
		// cleared undo/redo (and re-rendered) after every single save.
		if ((text === this.original || document?.baseline === this.original) && (!document || document.delimiter === this.delimiter)) return true;
		const delimiter = document?.delimiter ?? this.delimiter;
		const table = document?.table ?? parseCsv(text, delimiter);
		const baseline = document?.baseline ?? stringifyCsv(table, delimiter);
		if (delimiter === this.delimiter && csvDataText(baseline, table) === csvDataText(this.original, this.table)) {
			this.table = { ...this.table, savedViews: table.savedViews };
			this.original = baseline;
			return true;
		}
		this.original = text;
		this.delimiter = delimiter;
		this.table = table;
		this.undoStack = [];
		this.redoStack = [];
		this.render(this.showStatus);
		// Normalise the baseline like loadText, so own writes do not look dirty.
		this.original = baseline;
		this.dirty = false;
		return true;
	}

	/** Empties the grid without writing anything back. */
	reset(): void {
		this.baseTable = undefined;
		this.extraTables = [];
		this.combinedCellOrigin = undefined;
		this.combinedRowOrigin = undefined;
		this.combinedColumnOrigin = undefined;
		this.savedView = undefined;
		this.rowFilters = [];
		this.table = { headers: [], rows: [], raggedRows: [] };
		this.original = "";
		this.savedDiskText = "";
		this.dirty = false;
		this.undoStack = [];
		this.redoStack = [];
		// An emptied grid has nothing to select, and leaving a stale rectangle
		// around would make the next file open with a highlight on it.
		this.focus = { row: 0, col: 0 };
		this.selection = null;
		this.render(this.showStatus);
	}

	// ── Serialisation ─────────────────────────────────────────────────────

	getViewData(): string {
		if (this.baseTable) return this.savedDiskText;
		const fileRows = this.table.fileRows;
		if (!fileRows) return stringifyCsv(this.table, this.delimiter);
		const order = this.table.rows.map((_, i) => i).sort((a, b) => (fileRows[a] ?? a) - (fileRows[b] ?? b));
		return stringifyCsv(reorderRows(this.table, order), this.delimiter);
	}

	getDelimiter(): string {
		return this.delimiter;
	}

	syncSavedViewSettings(text: string): void {
		if (!this.reload(text)) this.table = { ...this.table, savedViews: parseCsv(text, this.delimiter).savedViews };
	}

	/** The parsed table, so the owner can scan it for wikilinks. */
	getTable(): CsvTable {
		return this.table;
	}

	/**
	 * The cells currently selected, as a flat list.
	 *
	 * `selection` itself stays private because it is a rectangle of anchor/head
	 * coordinates whose meaning depends on how it was built; this hands out the
	 * resolved cells instead, which is what every caller actually wants (the
	 * clipboard, the context menus, and the tests).
	 */
	getSelectedCells(): Focus[] {
		const cells = selectedCells(this.selection, this.hiddenRows);
		return this.hiddenColumns.size ? cells.filter(cell => !this.hiddenColumns.has(cell.col)) : cells;
	}

	isDirty(): boolean {
		return this.dirty;
	}

	setSaving(saving: boolean): void {
		this.saving = saving;
	}

	getSavedDiskText(): string {
		return this.savedDiskText;
	}

	/** Advance to the persisted baseline even if a newer edit is queued. */
	markSaved(savedText: string, submittedText = savedText): void {
		this.savedDiskText = savedText;
		this.original = savedText;
		if (savedText !== submittedText) {
			this.table = { ...this.table, savedViews: parseCsv(savedText, this.delimiter).savedViews };
		}
		this.dirty = this.getViewData() !== savedText;
		this.updateStatus();
	}

	// ── Focus & selection ──────────────────────────────────────────────────

	/** How many rows the grid may draw, after the row limit. */
	private visibleRows(): number {
		// With a search, the limit counts matches. Their file indexes can be
		// anywhere in the CSV, so navigation still spans the full model.
		return this.isFiltered() ? this.table.rows.length : visibleRowCount(this.table.rows.length, this.getRowLimit());
	}

	/**
	 * Rebuilds the hidden-row set from the table and the search query. Only the
	 * rows the grid would draw are considered, so the set describes exactly
	 * what is on screen — and an empty query costs nothing.
	 */
	private recomputeFilter(): void {
		const hidden = new Set<number>();
		if (this.isFiltered()) {
			const matches = this.matchingRows();
			const limit = this.getRowLimit();
			const shown = new Set(limit === null ? matches : matches.slice(0, limit));
			const rows = this.visibleRows();
			for (let row = 0; row < rows; row++) if (!shown.has(row)) hidden.add(row);
		}
		this.hiddenRows = hidden;
	}

	private size() {
		// Navigation must stop at the last DRAWN row, or arrow-down walks
		// into rows a limited embed is not showing.
		return { rows: this.visibleRows(), cols: columnCount(this.table) };
	}

	/**
	 * Moving focus never rebuilds the grid. Re-rendering every cell on each
	 * click is what makes grid editors feel sluggish on large files.
	 */
	/**
	 * Moves the selection. Public so the harness can drive the grid
	 * without synthesising a real mouse event.
	 */
	setFocus(focus: Focus, extend = false, additive = false): void {
		// A null selection has no anchor to extend, so shift/ctrl start fresh.
		const base = this.selection ?? { anchor: focus, focus, extras: [] };
		const next = clampFocus(focus, this.size());
		if (this.hiddenColumns.has(next.col)) next.col = this.editableColumns.find(col => col >= next.col) ?? this.editableColumns.at(-1) ?? 0;
		if (extend) {
			this.selection = shiftTo(base, next);
		} else if (additive) {
			this.selection = { ...toggleExtra(base, next), focus: next };
		} else {
			this.selection = { anchor: next, focus: next, extras: [] };
		}
		this.focus = next;
		this.paint();
	}

	/**
	 * The row index when the selection is a single whole row (every column),
	 * else null. A whole row is a band, so Arrow Up/Down must slide the band
	 * down the sheet instead of collapsing it to one cell.
	 */
	private fullRowSelected(): number | null {
		const cells = this.getSelectedCells();
		const cols = this.editableColumns.length;
		if (cols === 0 || cells.length !== cols) return null;
		const row = cells[0]?.row;
		if (row === undefined) return null;
		return cells.every((c) => c.row === row) ? row : null;
	}

	/** Mirror of fullRowSelected for a single whole column. */
	private fullColumnSelected(): number | null {
		const cells = this.getSelectedCells();
		const rows = this.visibleRows() - this.hiddenRows.size;
		if (rows === 0 || cells.length !== rows) return null;
		const col = cells[0]?.col;
		if (col === undefined) return null;
		return cells.every((c) => c.col === col) ? col : null;
	}

	/**
	 * Steps a target focus past the rows the active filter hides, so the caret
	 * never lands on a row that is not on screen.
	 */
	private skipHidden(from: Focus, to: Focus, direction: Direction): Focus {
		// Always delegated, even with nothing hidden: the band move passes an
		// unclamped row (`row + step`), and it is `skipHiddenRows`' in-range
		// check that turns "off the top/bottom" back into "stay put".
		return skipHiddenRows(from, to, direction, this.visibleRows(), (row) =>
			this.hiddenRows.has(row),
		);
	}

	private nextCell(from: Focus, direction: Direction): Focus {
		const position = this.editableColumns.indexOf(from.col);
		const next = nextFocus({ row: from.row, col: Math.max(0, position) },
			{ rows: this.visibleRows(), cols: this.editableColumns.length }, direction);
		return { row: next.row, col: this.editableColumns[next.col] ?? 0 };
	}

	moveFocus(direction: Direction, extend: boolean): void {
		// Sliding a whole row/column selection. Shift is left to the normal
		// extend path so Shift+Arrow still grows the selection.
		if (!extend) {
			if (direction === "down" || direction === "up") {
				const row = this.fullRowSelected();
				if (row !== null) {
					const step = direction === "down" ? 1 : -1;
					const at = this.skipHidden(
						{ row, col: 0 },
						{ row: row + step, col: 0 },
						direction,
					).row;
					if (at !== row) this.selectRow(at);
					return;
				}
			} else if (direction === "left" || direction === "right") {
				const col = this.fullColumnSelected();
				if (col !== null) {
					const at = this.nextCell({ row: this.focus.row, col }, direction).col;
					if (at !== col) this.selectColumn(at);
					return;
				}
			}
		}
		const next = this.skipHidden(
			this.focus,
			this.nextCell(this.focus, direction),
			direction,
		);
		this.setFocus(next, extend, false);
	}

	private paint(revealFocus = true): void {
		if (revealFocus && this.selection) this.virtualRows?.reveal(this.focus.row);
		const nextSelected = new Set<HTMLElement>();
		for (const c of this.getSelectedCells()) {
			const el = this.cellByKey.get(`${c.row}:${c.col}`);
			if (el) nextSelected.add(el);
		}
		// Only touch cells whose selection state actually changed — O(selected)
		// instead of scanning every cell in the sheet on each arrow key or drag.
		for (const el of this.paintedSelected) {
			if (!nextSelected.has(el)) el.classList.remove("is-selected");
		}
		for (const el of nextSelected) {
			if (!this.paintedSelected.has(el)) el.classList.add("is-selected");
		}
		this.paintedSelected = nextSelected;

		// With a cleared selection nothing may keep the highlight: `is-focused`
		// draws the accent outline, so it has to follow the selection too.
		const hasSelection = this.selection !== null;
		const nextFocused = hasSelection
			? (this.cellByKey.get(`${this.focus.row}:${this.focus.col}`) ?? null)
			: null;
		if (this.paintedFocused !== nextFocused) {
			this.paintedFocused?.classList.remove("is-focused");
			nextFocused?.classList.add("is-focused");
			this.paintedFocused = nextFocused;
		}
		// Scrolling into view is only meaningful while something is selected;
		// otherwise a click elsewhere in the note would yank the grid back.
		if (revealFocus) nextFocused?.scrollIntoView({ block: "nearest", inline: "nearest" });
	}

	// ── Editing ────────────────────────────────────────────────────────────

	private startEdit(row: number, col: number): void {
		if (this.combinedWrite) return;
		if (this.editor) this.commitEdit();
		if (this.combinedWrite || this.hiddenRows.has(row) || this.hiddenColumns.has(col)) return;
		let writer: ((value: string) => Promise<void>) | undefined;
		if (this.baseTable) {
			const origin = this.combinedCellOrigin?.(this.table.fileRows?.[row] ?? row, col);
			writer = origin && this.host.combinedCellWriter?.(origin);
			if (!writer) {
				this.flashStatus("This column does not exist in the source CSV");
				return;
			}
		}
		this.virtualRows?.reveal(row);
		const cell = this.containerEl.querySelector<HTMLElement>(
			`.super-csv-editor-cell[data-row="${row}"][data-col="${col}"]`,
		);
		if (!cell) return;

		const value = this.table.rows[row]?.[col] ?? "";
		// The editor lives INSIDE the cell and fills it, so no separate popup
		// window ever appears over the grid. The rendered content is removed
		// while editing: an editing cell lets its box overflow (the editor can
		// grow past the column), and a long wikilink left behind would paint
		// over the neighbouring cells on top of their own text. It is
		// re-rendered when the editor closes.
		cell.empty();
		const editor = cell.createEl("textarea", { cls: EDITOR_CLASS });
		editor.value = value;
		editor.spellcheck = false;
		cell.classList.add("is-editing");
		this.editor = editor;
		this.editorOrigin = { row, col };
		this.combinedCellWriter = writer;
		// A fresh popover per edit: it holds the textarea it is positioned
		// against, and the previous one must not survive the cell switch.
		this.suggest?.close();
		this.suggest = new LinkSuggestPopover(this.app, (next, caret) => {
			editor.value = next;
			editor.setSelectionRange(caret, caret);
			// Keep the table in step so a commit writes the linked text even if
			// the user never fires another input event.
			editor.dispatchEvent(new Event("input"));
		});

		// Keys bind to the transient textarea itself, so no global key listener
		// is left behind when the editor is torn down.
		editor.addEventListener("keydown", (event) => {
			event.stopPropagation();
			// The suggestion list owns the arrows/Tab/Enter while it is open, so
			// those keys pick a note instead of moving the cell selection.
			if (this.suggest?.isOpen) {
				if (event.key === "ArrowDown" || event.key === "ArrowUp") {
					event.preventDefault();
					this.suggest.move(event.key === "ArrowDown" ? 1 : -1);
					return;
				}
				if (event.key === "Enter" || event.key === "Tab") {
					event.preventDefault();
					this.suggest.accept(editor);
					return;
				}
				if (event.key === "Escape") {
					event.preventDefault();
					this.suggest.close();
					return;
				}
			}
			if (event.key === "Escape") {
				event.preventDefault();
				this.cancelEdit();
			} else if (event.key === "Enter") {
				// Shift+Enter means "carry on downwards": on the last row it
				// appends a new one rather than stopping there.
				event.preventDefault();
				if (event.ctrlKey || event.metaKey) this.commitEdit();
				else if (event.shiftKey) this.commitEditDown();
				else this.commitEdit(this.nextCell({ row, col }, "down"));
			} else if (event.key === "Tab") {
				event.preventDefault();
				this.commitEdit(
					this.nextCell({ row, col }, event.shiftKey ? "prev" : "next"),
				);
			}
		});
		// Typing `[[` opens the note list; anything else keeps it in step with
		// the text, and it closes itself once the brackets are gone.
		editor.addEventListener("input", () => this.suggest?.update(editor));
		// Clicking away from the cell commits the value, like a spreadsheet
		// auto-saving the cell you just typed in. Only Escape cancels.
		//
		// The grid must NOT grab focus back here: if the click is heading for
		// another note, tab or link, that is where focus has to end up. It only
		// reclaims focus when the blur left it nowhere (see `reclaimFocusIfIdle`).
		editor.addEventListener("blur", () => {
			this.suggest?.close();
			this.commitEdit(undefined, false);
			this.reclaimFocusIfIdle();
		});

		editor.focus();
		editor.setSelectionRange(value.length, value.length);
		// A host can reclaim focus on the same tick (the note editor in an
		// embed); without a retry the cell looks open but every keystroke goes
		// elsewhere. Only re-focus while this exact editor is still the one
		// being edited, so a fast click onto another cell is never undone.
		window.setTimeout(() => {
			if (this.editor === editor && document.activeElement !== editor) {
				editor.focus();
				editor.setSelectionRange(editor.value.length, editor.value.length);
			}
		}, 0);
	}

	commitPendingEdit(): void {
		this.commitEdit(undefined, false);
	}

	waitForCombinedWrite(): Promise<void> | undefined {
		return this.combinedWrite;
	}

	hasOpenEditor(): boolean {
		return this.editor !== null;
	}

	private commitEdit(focusAfter?: Focus, reclaimFocus = true): void {
		const editor = this.editor;
		const origin = this.editorOrigin;
		if (!editor || !origin) return;
		// Captured now: renderCell below can detach the editor from its cell
		// before the closing cleanup runs.
		const cellEl = editor.parentElement;
		if (this.combinedCellWriter) {
			if (this.combinedWrite) return;
			const value = editor.value;
			const changed = value !== (this.table.rows[origin.row]?.[origin.col] ?? "");
			const finish = () => {
				if (this.editor !== editor) return undefined;
				this.combinedCellWriter = undefined;
				this.editor = null;
				this.editorOrigin = null;
				this.suggest?.close();
				this.suggest = null;
				cellEl?.classList.remove("is-editing");
				editor.remove();
				if (changed) this.table = setCell(this.table, origin.row, origin.col, value);
				const cell = this.cellByKey.get(`${origin.row}:${origin.col}`);
				if (cell) {
					const next = this.table.rows[origin.row]?.[origin.col] ?? "";
					cell.classList.toggle("is-empty", next === "");
					this.renderCell(cell, next);
				}
				if (reclaimFocus && editor.ownerDocument.activeElement === editor.ownerDocument.body) this.containerEl.focus();
				if (focusAfter) this.setFocus(focusAfter);
				if (this.refreshPending) {
					this.refreshPending = false;
					this.refresh();
				}
				return this.host.onCombinedEditEnd?.(changed);
			};
			if (!changed) { void finish(); return; }
			editor.readOnly = true;
			this.suggest?.close();
			this.combinedWrite = this.combinedCellWriter(value).then(finish).catch((error: unknown) => {
				editor.readOnly = false;
				new Notice(error instanceof Error ? error.message : "Could not save the cell.");
			}).finally(() => { this.combinedWrite = undefined; });
			return;
		}
		this.editor = null;
		this.editorOrigin = null;
		this.suggest?.close();
		this.suggest = null;

		const value = editor.value;
		const oldValue = this.table.rows[origin.row]?.[origin.col] ?? "";
		const changed = oldValue !== value;
		let headerChanged = false;
		const autoFit = this.host.getColumnWidthLimits?.()?.autoFit ?? true;
		const oldWidest =
			changed && autoFit ? widestTextInColumn(this.tableForAutoFit(), origin.col) : "";
		if (changed) {
			const previous = columnPresentation(this.table.rows, origin.col);
			this.recordUndo();
			this.table = setCell(this.table, origin.row, origin.col, value);
			headerChanged = previous.type !== columnPresentation(this.table.rows, origin.col).type;
			this.dirty = true;
			const cell = this.cellByKey.get(`${origin.row}:${origin.col}`);
			if (cell) {
				cell.classList.toggle("is-empty", value === "");
				this.renderCell(cell, value);
			}
			this.host.onChange();
			this.updateStatus();
		}

		editor.remove();
		cellEl?.classList.remove("is-editing");
		if (!changed) {
			const unchangedCell = this.cellByKey.get(`${origin.row}:${origin.col}`);
			if (unchangedCell) this.renderCell(unchangedCell, oldValue);
		}
		if (reclaimFocus) this.containerEl.focus();
		const widthChanged =
			changed &&
			autoFit &&
			widestTextInColumn(this.tableForAutoFit(), origin.col) !== oldWidest;
		const nextFileRow = focusAfter && this.table.fileRows?.[focusAfter.row];
		const needsRebuild = this.refreshPending || headerChanged || widthChanged || (changed && (this.hasViewOrder() || this.savedView?.hideEmptyColumns)) ||
			(changed && (this.containerEl.hasClass("super-csv-editor-embed") || this.getRowLimit() !== null || this.visibleRows() > VIRTUAL_ROW_THRESHOLD) && this.isFiltered());
		this.refreshPending = false;
		if (needsRebuild) {
			this.render(this.showStatus);
		} else if (changed && this.isFiltered()) {
			// Update only the edited row's filter visibility without rebuilding the table.
			this.recomputeFilter();
			this.rowEls.get(origin.row)?.classList.toggle(
				"is-filtered-out",
				this.hiddenRows.has(origin.row),
			);
			this.refitVisibleColumns();
		}
		if (focusAfter) this.setFocus(this.restoreRow(focusAfter, nextFileRow));
		else this.paint();
		if (!needsRebuild) this.refreshDurationCells();
	}

	/**
	 * Claims the keyboard back for the grid only when the blur left focus
	 * nowhere.
	 *
	 * A blur caused by clicking another note, tab, pane or link must land there;
	 * a blur caused by clicking dead space leaves `activeElement` on `<body>`,
	 * and the grid has to take it back or Enter stops reopening the cell editor.
	 * The decision is deferred one tick because the element taking focus is only
	 * knowable once the browser has finished the focus change.
	 */
	private reclaimFocusIfIdle(): void {
		window.setTimeout(() => {
			// A new cell editor already owns the focus; leave it alone.
			if (this.editor !== null) return;
			const active = document.activeElement;
			if (active === null || active === document.body) this.containerEl.focus();
		}, 0);
	}

	private commitEditDown(): void {
		const origin = this.editorOrigin;
		if (!origin) {
			this.commitEdit();
			return;
		}
		const last = this.table.rows.length - 1;
		// Only the very last row grows the table; anywhere else Shift+Enter is
		// just Enter with a different key held down, so it walks down as usual.
		if (origin.row >= last) {
			const col = origin.col;
			this.commitEdit();
			this.addRowAtEnd();
			this.startEdit(this.focus.row, col);
			return;
		}
		this.commitEdit(nextFocus(origin, this.size(), "down"));
	}

	private cancelEdit(): void {
		const editor = this.editor;
		if (!editor || this.combinedWrite) return;
		const combined = !!this.combinedCellWriter;
		const origin = this.editorOrigin;
		const cellEl = editor.parentElement;
		this.combinedCellWriter = undefined;
		this.editor = null;
		this.editorOrigin = null;
		this.suggest?.close();
		this.suggest = null;
		cellEl?.classList.remove("is-editing");
		editor.remove();
		if (origin && cellEl) this.renderCell(cellEl, this.table.rows[origin.row]?.[origin.col] ?? "");
		if (combined) void this.host.onCombinedEditEnd?.(false);
		// Same reason as commitEdit: Escape must not cost the grid its focus.
		this.containerEl.focus();
		if (this.refreshPending) {
			this.refreshPending = false;
			this.refresh();
			return;
		}
		this.refreshDurationCells();
		this.paint();
	}

	// ── Structure edits ────────────────────────────────────────────────────

	/** Snapshots the current table so undo can step back to it. */
	private recordUndo(): void {
		this.undoStack.push(this.table);
		if (this.undoStack.length > UNDO_LIMIT) this.undoStack.shift();
		this.redoStack = [];
	}

	undo(): void {
		if (this.baseTable) {
			const replay = this.host.replayCombinedEdit;
			if (replay) this.runSourceWrite(() => replay("undo"));
			return;
		}
		const previous = this.undoStack.pop();
		if (!previous) {
			this.flashStatus("Nothing to undo");
			return;
		}
		this.redoStack.push(this.table);
		this.table = { ...previous, savedViews: this.table.savedViews };
		this.dirty = this.getViewData() !== this.original;
		this.render(this.showStatus);
		this.host.onChange();
	}

	redo(): void {
		if (this.baseTable) {
			const replay = this.host.replayCombinedEdit;
			if (replay) this.runSourceWrite(() => replay("redo"));
			return;
		}
		const next = this.redoStack.pop();
		if (!next) {
			this.flashStatus("Nothing to redo");
			return;
		}
		this.undoStack.push(this.table);
		this.table = { ...next, savedViews: this.table.savedViews };
		this.dirty = this.getViewData() !== this.original;
		this.render(this.showStatus);
		this.host.onChange();
	}

	private mutate(fn: (t: CsvTable) => CsvTable, focus?: Focus): void {
		if (this.baseTable) return;
		this.recordUndo();
		this.table = fn(this.table);
		this.dirty = true;
		// this.showStatus, not the parameter: mutate() is the re-render path
		// for every edit, and an embed must not regain its status bar the
		// first time a cell is edited.
		const fileRow = focus && this.table.fileRows?.[focus.row];
		this.render(this.showStatus);
		if (focus) this.setFocus(this.restoreRow(focus, fileRow));
		this.host.onChange();
	}

	// ── Rendering ──────────────────────────────────────────────────────────

	/**
	 * `showStatus` is false for an embed: the row/column/delimiter readout is
	 * workspace chrome that makes no sense inside a note. The bar is still
	 * created when status is needed for `flashStatus`, so warnings appear.
	 */
	private restoreRow(focus: Focus, fileRow: number | undefined): Focus {
		if (fileRow === undefined || !this.table.fileRows) return focus;
		const row = this.table.fileRows.indexOf(fileRow);
		return row < 0 ? focus : { ...focus, row };
	}

	private hasViewOrder(): boolean {
		return this.savedView?.group !== undefined || viewSorts(this.savedView).length > 0;
	}

	private applyViewOrder(): void {
		if (!this.hasViewOrder() && !this.table.fileRows) return;
		const ids = this.table.fileRows ?? this.table.rows.map((_, index) => index);
		const group = this.savedView?.group;
		const groupCol = group === undefined ? -1 : viewColumn(this.table.headers, group);
		const groupSign = this.savedView?.groupDirection === "desc" ? -1 : 1;
		const groupType = this.columnTypes.get(groupCol);
		const compareGroups = groupType ? rowComparator(groupCol, this.savedView?.groupDirection ?? "asc", this.table.rows, groupType) : undefined;
		const comparators = viewSorts(this.savedView).flatMap(rule => {
			const col = viewColumn(this.table.headers, rule.column);
			return col < 0 ? [] : [rowComparator(col, rule.direction, this.table.rows, this.columnTypes.get(col))];
		});
		const collator = new Intl.Collator(undefined, { numeric: true });
		const order = this.table.rows.map((_, index) => index).sort((a, b) => {
			const first = this.table.rows[a]!;
			const second = this.table.rows[b]!;
			if (groupCol >= 0) {
				const left = first[groupCol] ?? "";
				const right = second[groupCol] ?? "";
				if (left !== right) return compareGroups?.(first, second) || groupSign * (collator.compare(left, right) || (left < right ? -1 : 1));
			}
			for (const compare of comparators) {
				const result = compare(first, second);
				if (result) return result;
			}
			return ids[a]! - ids[b]!;
		});
		const ordered = order.every((row, index) => row === index);
		if (!ordered) {
			const position = order.indexOf(this.focus.row);
			this.focus = { ...this.focus, row: Math.max(0, position) };
			this.selection = null;
		}
		this.table = ordered ? { ...this.table, fileRows: ids } : reorderRows({ ...this.table, fileRows: ids }, order);
		if (!this.hasViewOrder()) this.table = { ...this.table, fileRows: undefined };
	}

	private render(showStatus: boolean): void {
		this.stopDurationTimer();
		this.columnTypes = viewColumnTypes(this.table.headers, columnCount(this.table), this.savedView);
		this.durationColumns = this.calculateLogDuration ? logDurationColumns(this.table.headers) : undefined;
		this.columnFormulas.clear();
		this.columnButtons.clear();
		this.rowButtonActions.clear();
		const sources = this.calculateLogDuration ? formulaSources(this.table.headers, columnCount(this.table), this.savedView) : new Map<number, string>();
		const formulas = namedFormulaSources(this.table.headers, columnCount(this.table), this.savedView, sources);
		if (this.calculateLogDuration) {
			for (const [col, source] of sources) {
				try {
					this.columnFormulas.set(col, compileObsidianFormula(source, this.table.headers, this.columnTypes, { formulas }));
				} catch {
					// A formula whose referenced column was removed leaves the stored value visible.
				}
			}
		}
		this.applyViewOrder();
		const container = this.containerEl;
		// `render()` throws the whole grid away and builds a new one, so the
		// scroll box is a NEW element and its scrollLeft starts at 0. Anything
		// that refreshes while the user is looking at the right-hand columns
		// therefore yanks the view back to the first column.
		//
		// That is not hypothetical: the wikilink repaint is wired to
		// metadataCache "resolved", which fires whenever Obsidian rebuilds its
		// link index (any file added, removed or renamed), with no regard for
		// what the user is doing. Dragging the horizontal scrollbar while that
		// lands mid-drag was the reported bug. Carrying the offset across the
		// rebuild keeps the view where the user put it.
		const prevScroll = container.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		const keepScrollLeft = prevScroll?.scrollLeft ?? 0;
	const keepScrollTop = prevScroll?.scrollTop ?? 0;
		// The hidden set is derived from the table and the query, and the table
		// changes on every edit, so it is recomputed here rather than only when
		// the query changes — a cell edited to (or away from) a match has to
		// move in or out of the filter immediately.
		// Disconnect observers and scroll listeners from the previous DOM before
		// emptying it, so detached nodes are never retained in memory (even when
		// showAddButtons is false).
		this.addColObserver?.disconnect();
		this.addColObserver = null;
		this.repinAddColumn = null;
		this.addRowObserver?.disconnect();
		this.addRowObserver = null;
		this.detachAddRowScroll?.();
		this.detachAddRowScroll = null;
		this.detachAddColScroll?.();
		this.detachAddColScroll = null;

		this.recomputeFilter();
		this.finishColumnResize?.();
		container.empty();
		container.addClass("super-csv-editor-container");
		this.virtualRows?.dispose();
		this.virtualRows = null;
		this.rowEls.clear();
		this.cellByKey.clear();
		this.paintedSelected.clear();
		this.paintedFocused = null;
		this.editor = null;
		this.editorOrigin = null;
		// render() rebuilds the whole grid, so any open editor (and its popover)
		// is destroyed here; the popover lives outside the container.
		this.suggest?.close();
		this.suggest = null;
		const unavailable = this.host.getUnavailableMessage?.(this.table);
		if (unavailable) {
			this.editableColumns = [];
			this.selection = null;
			container.createDiv({ cls: "super-csv-editor-links-empty", attr: { role: "status" }, text: unavailable });
			return;
		}

		const cols = columnCount(this.table);
		const hiddenViewColumns = new Set(this.savedView?.hiddenColumns?.map(viewColumnKey));
		this.hiddenColumnTitles = new Set(this.savedView?.hiddenColumnTitles?.map(viewColumnKey));
		const savedColumnOrder = this.savedView?.columnOrder;
		const references = displayedViewColumns(this.table.headers, cols, this.savedView);
		const buttons = new Map(this.savedView?.columnButtons?.map(button => [viewColumnKey(button.column), button]));
		references.forEach((column, index) => {
			const button = column.virtual && buttons.get(viewColumnKey(column));
			if (!button) return;
			this.columnButtons.set(index, button);
			try {
				this.rowButtonActions.set(index, compileRowButton(button, this.table.headers, this.columnTypes, formulas));
			} catch {
				// Keep the property available to edit when a referenced column changes.
			}
		});
		this.displayedColumns = references;
		this.hiddenColumns.clear();
		this.shownColumns = [];
		const visible = this.visibleRows();
		const populated = new Set<number>();
		const hideEmpty = this.savedView?.hideEmptyColumns;
		if (hideEmpty) {
			for (let row = 0; row < visible && populated.size < cols; row++) {
				if (this.hiddenRows.has(row)) continue;
				this.table.rows[row]?.forEach((value, col) => {
					if (value.trim()) populated.add(col);
				});
			}
		}
		references.forEach((reference, col) => {
			if (hiddenViewColumns.has(viewColumnKey(reference)) || (hideEmpty && !reference.virtual && !this.columnFormulas.has(col) && !populated.has(col))) this.hiddenColumns.add(col);
			else this.shownColumns.push(col);
		});
		if (savedColumnOrder?.length) {
			this.shownColumns = orderedViewColumnIndexes(references, savedColumnOrder).filter(col => !this.hiddenColumns.has(col));
		}
		this.editableColumns = this.shownColumns.filter(col => col < cols);
		if (this.hiddenColumns.has(this.focus.col)) this.focus.col = this.editableColumns[0] ?? 0;

		// A real <table> keeps every column aligned on its own, which a stack of
		// per-row CSS grids cannot do. table-layout: fixed then makes each column
		// share one width for the header and all rows.
		const scroll = container.createDiv({ cls: "super-csv-editor-scroll" });
		// The wrapper is the positioning context for the add-column strip and
		// shrink-wraps the table, so the strip is exactly as tall as the grid.
		const wrap = scroll.createDiv({ cls: "super-csv-editor-grid-wrap" });
		const table = wrap.createEl("table", { cls: "super-csv-editor-grid" });
		const showSpacer = this.fillSlack && this.stretchedColumn() === undefined;

		// Widths live on <col>, not on the cells, so every row honours them and
		// the header cannot drift away from the data below it.
		this.applyWidths(table);

		const thead = table.createEl("thead");
		const headRow = thead.createEl("tr", { cls: "super-csv-editor-row is-header" });
		// The gutter numbers every row the way the file is laid out: the header is
		// row 0 and the first data row is 1, so the numbers and the column labels
		// agree on which line a cell came from. The cell must exist even when
		// empty, or the header row would be one cell short and every column would
		// sit under the wrong band.
		const showRowNumbers = this.gutterWidth() > 0;
		if (showRowNumbers) headRow.createEl("th", {
			cls: "super-csv-editor-cell is-gutter-cell is-header-cell",
			text: "0",
		});
		for (const col of this.shownColumns) {
			const cell = headRow.createEl("th", {
				cls: "super-csv-editor-cell is-header-cell",
				attr: { "data-col": String(col) },
			});
			const reference = references[col]!;
			const icon = this.columnButtons.has(col) ? BUTTON_ICON
				: reference.virtual || this.columnFormulas.has(col) ? FORMULA_ICON
				: columnPresentation(this.table.rows, col, this.columnTypes.get(col)).icon;
			const title = stripInvisible(reference.header);
			const { label } = this.createColumnHeading(cell, title, icon);
			if (this.hiddenColumnTitles.has(viewColumnKey(reference))) {
				label.hidden = true;
				cell.setAttribute("aria-label", title);
				cell.title = title;
			}
			if (!reference.virtual || this.columnButtons.has(col)) this.addResizeHandle(cell, col);
			cell.addEventListener("contextmenu", event => {
				if (this.columnButtons.has(col)) this.showButtonColumnMenu(event, col);
				else if (!reference.virtual || this.host.onSetColumnTitleHidden) this.showColumnMenu(event, col);
			});
			if (reference.virtual) continue;
			// The header doubles as the rename affordance, so it keeps its own
			// double-click; the resize handle stops it from ever reaching it.
			cell.addEventListener("dblclick", () => this.promptRenameColumn(col));
			// A click on the column header (not a drag, not the resize handle)
			// selects the whole column. addColumnDrag already tracks whether a
			// real drag happened; the resize handle stops propagation so it
			// never reaches here. Shift extends to a block of columns.
			cell.addEventListener("mouseup", (event) => {
				if (event.button !== 0) return;
				if (this.wasColumnDragged) {
					this.wasColumnDragged = false;
					return;
				}
				// Keep the grid focused so arrows work right after the click,
				// e.g. selecting a column and pressing Left/Right.
				this.containerEl.focus();
				if (event.shiftKey && this.selection !== null) {
					// The anchor lands on the first cell of the column, not the
					// last: the focus cell scrolls into view, so anchoring at the
					// bottom row scrolled a tall sheet down every time.
					this.setFocus({ row: 0, col }, true, false);
					return;
				}
				this.selectColumn(col, event.ctrlKey || event.metaKey);
			});
			this.addColumnDrag(cell, col);
		}

		const ghostCell = this.showAddButtons
			? headRow.createEl("th", { cls: "super-csv-editor-cell is-ghost-col" })
			: null;
		// The slack filler only belongs to the full view. It exists to stop the
		// leftover width being shared out between the real columns (which
		// stretched the gutter), and it does that by claiming all the space —
		// which is exactly what stops an embed from shrink-wrapping around its
		// table. An embed therefore omits it and lets the table size to its
		// columns, so the box ends at the last column instead of running to the
		// edge of the note.
		if (showSpacer) {
			headRow.createEl("th", { cls: "super-csv-editor-cell is-spacer" });
		}

		const raggedSet = new Set(this.table.raggedRows);
		const isEmbed = container.hasClass("super-csv-editor-embed");
		const positions = new Map<number, number>();
		if (isEmbed && this.hiddenRows.size) {
			for (let row = 0; row < visible; row++) {
				if (!this.hiddenRows.has(row)) positions.set(row, positions.size + 1);
			}
		}
		const drawRow = (tbody: HTMLElement, row: number): void => {
			const group = groups.get(row);
			if (group !== undefined) {
				const heading = tbody.createEl("tr").createEl("th", { cls: "super-csv-editor-group", text: group || "Empty" });
				heading.colSpan = this.shownColumns.length + Number(!!ghostCell) + Number(showRowNumbers) + Number(showSpacer);
			}
			const isRagged = raggedSet.has(row);
			const rowEl = tbody.createEl("tr", {
				cls: isRagged ? "super-csv-editor-row is-ragged" : "super-csv-editor-row",
				attr: { "data-row": String(row) },
			});
			this.rowEls.set(row, rowEl);
			// A row the search does not match is hidden by CSS, not dropped: the
			// cells keep their data-row so editing, selection and the clipboard
			// still address the real file lines underneath.
			if (this.hiddenRows.has(row)) rowEl.addClass("is-filtered-out");
			// The row number, as the first cell. It is display-only: it carries no
			// data-row/data-col, so selection, editing and the clipboard all skip
			// it, and it can never be written back to the CSV. Right-click opens
			// a row-scoped menu so the number acts as a row handle.
			if (showRowNumbers) rowEl.createEl("td", {
				cls: "super-csv-editor-cell is-gutter-cell",
				text: String(isEmbed ? (positions.get(row) ?? row + 1) : (this.table.fileRows?.[row] ?? row) + 1),
			});
			for (const col of this.shownColumns) {
				const value = this.table.rows[row]?.[col] ?? "";
				const cell = rowEl.createEl("td", {
					cls: `super-csv-editor-cell${value === "" ? " is-empty" : ""}`,
					attr: references[col]?.virtual
						? { "aria-readonly": "true", "data-col": String(col) }
						: { "data-row": String(row), "data-col": String(col) },
				});
				const button = this.columnButtons.get(col);
				if (button) {
					const label = viewButtonActions[button.action];
					const values = this.table.rows[row] ?? [];
					const action = this.rowButtonActions.get(col);
					const ready = action?.isEnabled(values, Date.now());
					cell.addClass("super-csv-editor-action-cell");
					cell.removeClass("is-empty");
					cell.removeAttribute("aria-readonly");
					cell.createEl("button", {
						cls: "super-csv-editor-row-action",
						text: button.emoji,
						attr: { type: "button", title: label, "aria-label": label },
					}).disabled = !ready;
				} else this.renderCell(cell, value);
				this.cellByKey.set(`${row}:${col}`, cell);
			}
			// The ghost slot (where the "+" is drawn) and, in the full view, the
			// slack filler that closes the row. Neither carries
			// data-row/data-col, so selection, editing and the clipboard skip
			// them and they can never be written back to the CSV.
			if (ghostCell) rowEl.createEl("td", { cls: "super-csv-editor-cell is-ghost-col" });
			if (showSpacer) {
				rowEl.createEl("td", { cls: "super-csv-editor-cell is-spacer" });
			}
		};
		const groups = new Map<number, string>();
		const group = this.savedView?.group;
		const groupCol = group === undefined ? -1 : viewColumn(this.table.headers, group);
		if (groupCol >= 0) {
			let previous: string | undefined;
			for (let row = 0; row < visible; row++) {
				if (this.hiddenRows.has(row)) continue;
				const value = this.table.rows[row]?.[groupCol] ?? "";
				if (value !== previous) groups.set(row, value);
				previous = value;
			}
		}
		if (visible > VIRTUAL_ROW_THRESHOLD) {
			const rows: number[] = [];
			for (let row = 0; row < visible; row++) {
				if (!this.hiddenRows.has(row)) rows.push(row);
			}
			this.virtualRows = new VirtualRows(table, scroll, rows,
				body => this.wireBody(body), drawRow,
				row => {
					this.rowEls.delete(row);
					for (const col of this.shownColumns) this.cellByKey.delete(`${row}:${col}`);
				},
				() => this.editorOrigin?.row, () => {
					this.refreshDurationCells();
					this.paint(false);
				});
		} else {
			const body = table.createEl("tbody");
			this.wireBody(body);
			for (let row = 0; row < visible; row++) drawRow(body, row);
		}

		// "+ New row" sits at the END OF THE TABLE, inside the wrapper and
		// immediately after it, so it hugs the last row and scrolls with the
		// grid. On the container it became a footer: the scroll box takes
		// `flex: 1 1 auto`, so on a short file it stretched and left the bar
		// stranded at the bottom of the pane (measured: 219px of dead space
		// below the last row), and on a long file it floated over rows it did
		// not belong to.
		//
		// It must NOT be `width: 100%` inside the wrapper: the wrapper
		// shrink-wraps the table, so 100% there is the whole grid width
		// (measured: 894px inside a 700px text column) and pushed the bar
		// off-screen. It is a block under the table instead, clamped to the
		// visible width so a wide grid cannot stretch it.
		// An embed can hide both strips; the context menus still insert rows
		// and columns, so nothing becomes unreachable.
		if (this.showAddButtons) {
			const addRowBar = wrap.createDiv({ cls: "super-csv-editor-add-row" });
			addRowBar.setText("+ new row");
			addRowBar.setAttribute("aria-label", "Add row");
			addRowBar.setAttribute("role", "button");
			addRowBar.addEventListener("click", () => this.addRowAtEnd());
			this.anchorAddRow(addRowBar);
		}

		// "+ new column" reads vertically in the ghost slot, so the control is
		// labelled the same way "+ new row" is instead of being a bare "+" whose
		// meaning the user has to infer. It must be ONE text node: splitting it
		// into spans so each character rotates independently renders every glyph
		// sideways, which is illegible.
		if (ghostCell) {
			const addColBar = wrap.createDiv({ cls: "super-csv-editor-add-col" });
			addColBar.setText("+ new column");
			addColBar.setAttribute("aria-label", "Add column");
			addColBar.setAttribute("role", "button");
			addColBar.addEventListener("click", () => this.addColumnAtEnd());
			this.anchorAddColumn(ghostCell, addColBar);
		}

		this.statusEl = showStatus
			? container.createDiv({ cls: "super-csv-editor-status" })
			: null;
		this.refreshDurationCells();
		this.paint(!this.virtualRows);
		this.updateStatus();
		// Put the horizontal scroll back where the user had it. Assigned as a
		// plain property, NOT `scrollTo`: measured in Chromium, `scrollTo` on an
		// element that has not been laid out yet is silently dropped (result 0),
		// while setting `scrollLeft` sticks across the next layout pass.
		if (keepScrollLeft > 0 || keepScrollTop > 0) {
			const restored = this.containerEl.querySelector<HTMLElement>(
				".super-csv-editor-scroll",
			);
			if (restored) {
				restored.scrollLeft = keepScrollLeft;
				restored.scrollTop = keepScrollTop;
			}
		}
	}

	/**
	 * Delegates cell and row-gutter pointer events at the `<tbody>` level so a
	 * 1,000-row sheet registers 4 listeners instead of tens of thousands of
	 * per-cell closures.
	 */
	private wireBody(tbody: HTMLElement): void {
		tbody.addEventListener("mousedown", (event) => {
			if (event.button !== 0) return;
			const target = event.target as HTMLElement | null;
			if (!target || target.closest(EDITOR_SELECTOR)) return;
			if (target.closest(".super-csv-editor-checkbox")) return;
			if (target.closest(".super-csv-editor-row-action")) {
				event.preventDefault();
				return;
			}

			const gutter = target.closest<HTMLElement>(
				".super-csv-editor-cell.is-gutter-cell",
			);
			if (gutter) {
				const row = Number(gutter.parentElement?.dataset.row);
				if (!Number.isFinite(row)) return;
				event.preventDefault();
				event.stopPropagation();
				this.containerEl.focus();
				if (event.shiftKey && this.selection !== null) {
					this.setFocus({ row, col: 0 }, true, false);
					return;
				}
				this.selectRow(row, event.ctrlKey || event.metaKey);
				return;
			}

			const cell = target.closest<HTMLElement>(
				".super-csv-editor-cell[data-row][data-col]",
			);
			if (!cell) return;
			const row = Number(cell.dataset.row);
			const col = Number(cell.dataset.col);
			if (!Number.isFinite(row) || !Number.isFinite(col)) return;
			event.preventDefault();
			this.setFocus({ row, col }, event.shiftKey, event.ctrlKey || event.metaKey);
			this.containerEl.focus();
			this.dragging = true;
		});

		tbody.addEventListener("mouseover", (event) => {
			if (!this.dragging || event.buttons !== 1) return;
			const target = event.target as HTMLElement | null;
			const cell = target?.closest<HTMLElement>(
				".super-csv-editor-cell[data-row][data-col]",
			);
			if (!cell) return;
			const row = Number(cell.dataset.row);
			const col = Number(cell.dataset.col);
			if (!Number.isFinite(row) || !Number.isFinite(col)) return;
			if (row === this.focus.row && col === this.focus.col) return;
			this.setFocus({ row, col }, true, false);
		});

		tbody.addEventListener("dblclick", (event) => {
			const target = event.target as HTMLElement | null;
			if (!target || target.closest(EDITOR_SELECTOR)) return;
			const cell = target.closest<HTMLElement>(
				".super-csv-editor-cell[data-row][data-col]",
			);
			if (!cell) return;
			const row = Number(cell.dataset.row);
			const col = Number(cell.dataset.col);
			if (!Number.isFinite(row) || !Number.isFinite(col)) return;
			this.startEdit(row, col);
		});

		tbody.addEventListener("contextmenu", (event) => {
			const target = event.target as HTMLElement | null;
			if (!target) return;
			const actionCell = target.closest<HTMLElement>(".super-csv-editor-action-cell");
			if (actionCell) {
				this.showButtonColumnMenu(event, Number(actionCell.dataset.col), false);
				return;
			}
			const gutter = target.closest<HTMLElement>(
				".super-csv-editor-cell.is-gutter-cell",
			);
			if (gutter) {
				const row = Number(gutter.parentElement?.dataset.row);
				if (!Number.isFinite(row)) return;
				event.preventDefault();
				this.focus = { ...this.focus, row };
				this.showRowMenu(event, row);
				return;
			}
			const cell = target.closest<HTMLElement>(
				".super-csv-editor-cell[data-row][data-col]",
			);
			if (!cell) return;
			const row = Number(cell.dataset.row);
			const col = Number(cell.dataset.col);
			if (!Number.isFinite(row) || !Number.isFinite(col)) return;
			event.preventDefault();
			if (!isSelected(this.selection, { row, col }, this.hiddenRows)) {
				this.setFocus({ row, col });
			}
			this.showCellMenu(event, row);
		});

		// Delegated row actions and links.
		tbody.addEventListener("click", (event) => {
			const target = event.target as HTMLElement | null;
			if (!target) return;
			const button = target.closest<HTMLButtonElement>(".super-csv-editor-row-action");
			if (button) {
				event.stopPropagation();
				const row = Number(button.closest("tr")?.dataset.row);
				const col = Number(button.closest("td")?.dataset.col);
				if (!button.disabled && Number.isSafeInteger(row) && Number.isSafeInteger(col)) this.runRowButton(row, col);
				return;
			}
			const extLink = target.closest<HTMLAnchorElement>("a.super-csv-editor-link");
			if (extLink) {
				event.preventDefault();
				event.stopPropagation();
				const url = extLink.getAttribute("href");
				if (url) this.openExternalUrl(url);
				return;
			}
			const wikiLink = target.closest<HTMLAnchorElement>("a.super-csv-editor-wikilink");
			if (wikiLink) {
				event.preventDefault();
				event.stopPropagation();
				// Desktop keeps Ctrl/Cmd for links so a plain click still selects the
				// cell. Mobile has no modifier, so a tap on the link opens it the way
				// a tap on a link opens a note in reading view.
				if (event.ctrlKey || event.metaKey || Platform.isMobile) {
					const linkTarget = wikiLink.dataset.target;
					if (linkTarget) {
						this.openWikilink(
							linkTarget,
							wikiLink.dataset.heading,
							wikiLink.dataset.blockId,
						);
					}
				}
			}
		});

		tbody.addEventListener("change", (event) => {
			const target = event.target as HTMLElement | null;
			if (!target?.classList.contains("super-csv-editor-checkbox")) return;
			const checkbox = target as HTMLInputElement;
			const cell = checkbox.closest<HTMLElement>(
				".super-csv-editor-cell[data-row][data-col]",
			);
			if (!cell) return;
			const row = Number(cell.dataset.row);
			const col = Number(cell.dataset.col);
			const next = checkbox.checked ? "true" : "false";
			if (!Number.isFinite(row) || !Number.isFinite(col)) return;
			if ((this.table.rows[row]?.[col] ?? "") === next) return;
			if (this.baseTable) {
				this.writeProjectedCells(setCell(this.table, row, col, next));
				return;
			}
			this.recordUndo();
			this.table = setCell(this.table, row, col, next);
			this.dirty = true;
			if (this.isFiltered() || this.hasViewOrder()) this.render(this.showStatus);
			else this.refreshDurationCells();
			this.host.onChange();
			this.updateStatus();
		});
	}

	// ── Context menu ───────────────────────────────────────────────────────

	private showCellMenu(event: MouseEvent, row: number): void {
		const cells = this.getSelectedCells();
		const one = cells.length === 1;
		const label = one ? "cell" : `${cells.length} cells`;

		// If the right-click landed on a link, offer to copy that link first.
		const target = event.target as HTMLElement | null;
		const linkEl = target?.closest?.("a") as HTMLElement | null;
		const linkTarget =
			linkEl?.dataset?.target ??
			(linkEl?.getAttribute("href") ?? "");
		const hasLink = !!linkTarget && linkTarget !== "#";

		const rowCount = new Set(cells.map((c) => c.row)).size;
		const rowLabel = rowCount > 1 ? `Delete ${rowCount} rows` : "Delete row";

		const menu = new Menu();
		if (hasLink) {
			const wikiTarget = linkEl?.dataset?.target;
			menu.addItem((item) =>
				item
					.setTitle("Open link")
					.setIcon("external-link")
					.onClick(() => {
						if (linkEl?.classList.contains("super-csv-editor-wikilink")) {
							if (wikiTarget) this.openWikilink(wikiTarget, linkEl.dataset.heading, linkEl.dataset.blockId);
						} else {
							this.openExternalUrl(linkTarget);
						}
					}),
			);
			menu.addItem((item) =>
				item
					.setTitle("Copy link")
					.setIcon("copy")
					.onClick(() => void this.writeClipboard(linkTarget)),
			);
			menu.addSeparator();
		}
		menu.addItem((item) =>
			item
				.setTitle(`Copy ${label}`)
				.setIcon("copy")
				.onClick(() => this.copySelection()),
		);
		menu.addItem((item) =>
			item
				.setTitle(`Cut ${label}`)
				.setIcon("scissors")
				.onClick(() => this.cutSelection()),
		);
		menu.addItem((item) =>
			item
				.setTitle(one ? "Paste into cell" : `Paste into ${label}`)
				.setIcon("clipboard-paste")
				.onClick(() => void this.pasteIntoSelection()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle(one ? "Clear cell" : `Clear ${cells.length} cells`)
				.setIcon("eraser")
				.onClick(() => this.clearSelection()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Undo")
				.setIcon("undo")
				.onClick(() => this.undo()),
		);
		menu.addItem((item) =>
			item
				.setTitle("Redo")
				.setIcon("redo")
				.onClick(() => this.redo()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle("Insert row above").setIcon("plus").onClick(() => this.addRowAbove()),
		);
		menu.addItem((item) =>
			item.setTitle("Insert row below").setIcon("plus").onClick(() => this.addRow()),
		);
		menu.addItem((item) =>
			item.setTitle("Duplicate row").setIcon("copy").onClick(() => this.duplicateRow(row)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Insert column left")
				.setIcon("plus")
				.onClick(() => this.insertColumnLeft(this.focus.col)),
		);
		menu.addItem((item) =>
			item
				.setTitle("Insert column right")
				.setIcon("plus")
				.onClick(() => this.insertColumnRight(this.focus.col)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle("Move row up").setIcon("arrow-up").onClick(() => this.moveRowUp()),
		);
		menu.addItem((item) =>
			item.setTitle("Move row down").setIcon("arrow-down").onClick(() => this.moveRowDown()),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle(rowLabel).setIcon("trash").onClick(() => this.removeRow()),
		);


		menu.showAtMouseEvent(event);
	}

	private showRowMenu(event: MouseEvent, row: number): void {
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle("Move row up")
				.setIcon("arrow-up")
				.setDisabled(row === 0)
				.onClick(() => {
					this.focus = { ...this.focus, row };
					this.moveRowUp();
				}),
		);
		menu.addItem((item) =>
			item
				.setTitle("Move row down")
				.setIcon("arrow-down")
				.setDisabled(row >= this.table.rows.length - 1)
				.onClick(() => {
					this.focus = { ...this.focus, row };
					this.moveRowDown();
				}),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle("Insert row above").setIcon("plus").onClick(() => {
				this.focus = { ...this.focus, row };
				this.addRowAbove();
			}),
		);
		menu.addItem((item) =>
			item.setTitle("Insert row below").setIcon("plus").onClick(() => {
				this.focus = { ...this.focus, row };
				this.addRow();
			}),
		);
		menu.addItem((item) =>
			item.setTitle("Duplicate row").setIcon("copy").onClick(() => this.duplicateRow(row)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item.setTitle("Delete row").setIcon("trash").onClick(() => {
				// Right-clicking a row number means "this row", so the delete
				// targets it whether or not anything was selected. Without the
				// selection the multi-row path would have nothing to work from.
				const selectedRows = new Set(this.getSelectedCells().map((c) => c.row));
				if (!selectedRows.has(row)) this.selectRow(row);
				this.removeRow();
			}),
		);
		menu.showAtMouseEvent(event);
	}

	getColumnReference(col: number): ViewColumnReference | undefined {
		return this.displayedColumns[col];
	}

	private addColumnTitleItem(menu: Menu, col: number): void {
		const column = this.getColumnReference(col);
		if (!column || !this.host.onSetColumnTitleHidden || this.host.allowViewTransforms?.() === false) return;
		const hidden = this.hiddenColumnTitles.has(viewColumnKey(column));
		menu.addItem(item => item.setTitle(hidden ? "Show title" : "Hide title")
			.setIcon(hidden ? "eye" : "eye-off")
			.onClick(() => this.host.onSetColumnTitleHidden?.(col, !hidden)));
	}

	private showButtonColumnMenu(event: MouseEvent, col: number, header = true): void {
		const host = this.host;
		if (!host.onHideColumn && !host.onEditButtonColumn && !(header && (host.onDeleteButtonColumn || host.onSetColumnTitleHidden))) return;
		event.preventDefault();
		event.stopPropagation();
		const menu = Menu.forEvent(event);
		if (host.onHideColumn) menu.addItem(item => item.setTitle("Hide column").setIcon("eye-off").onClick(() => host.onHideColumn?.(col)));
		if (header) this.addColumnTitleItem(menu, col);
		if (host.onEditButtonColumn) menu.addItem(item => item.setTitle("Edit button").setIcon("pencil").onClick(() => host.onEditButtonColumn?.(col)));
		if (header && host.onDeleteButtonColumn) menu.addItem(item => item.setTitle("Delete column").setIcon("trash").setWarning(true).onClick(() => host.onDeleteButtonColumn?.(col)));
		menu.showAtMouseEvent(event);
	}

	private showColumnMenu(event: MouseEvent, col: number): void {
		event.preventDefault();
		event.stopPropagation();
		const menu = Menu.forEvent(event);
		const last = columnCount(this.table) - 1;
		const canTransform = this.host.allowViewTransforms?.() !== false;
		if (canTransform && this.host.onHideColumn) {
			menu.addItem(item => item.setTitle("Hide column").setIcon("eye-off").onClick(() => this.host.onHideColumn?.(col)));
		}
		this.addColumnTitleItem(menu, col);
		if (this.getColumnReference(col)?.virtual) {
			menu.showAtMouseEvent(event);
			return;
		}
		const header = this.table.headers[col];
		const unavailable = canTransform && !!this.host.onSortColumn && (header === undefined || viewColumn(this.table.headers, header) !== col);
		menu.addItem(item => item.setTitle(canTransform ? "Sort ascending" : "Sort file ascending")
			.setIcon("arrow-down-a-z").setDisabled(unavailable).onClick(() => this.sortBy(col, "asc")));
		menu.addItem(item => item.setTitle(canTransform ? "Sort descending" : "Sort file descending")
			.setIcon("arrow-down-z-a").setDisabled(unavailable).onClick(() => this.sortBy(col, "desc")));
		if (canTransform && this.host.onSearchColumn) {
			menu.addItem(item => item.setTitle("Search on this column").setIcon("search").onClick(() => this.host.onSearchColumn?.(col)));
		}
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Move column left")
				.setIcon("arrow-left")
				// Nothing to its left: the menu item is shown but inert, which keeps
				// the menu the same length instead of items appearing and vanishing.
				.setDisabled(col === 0)
				.onClick(() => this.moveColumnLive(col, col - 1)),
		);
		menu.addItem((item) =>
			item
				.setTitle("Move column right")
				.setIcon("arrow-right")
				.setDisabled(col === last)
				.onClick(() => this.moveColumnLive(col, col + 1)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Insert column left")
				.setIcon("arrow-left")
				.onClick(() => this.insertColumnLeft(col)),
		);
		menu.addItem((item) =>
			item
				.setTitle("Insert column right")
				.setIcon("arrow-right")
				.onClick(() => this.insertColumnRight(col)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Rename column")
				.setIcon("pencil")
				.onClick(() => this.promptRenameColumn(col)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle("Delete column")
				.setIcon("trash")
				.onClick(() => this.removeColumn(col)),
		);
		menu.showAtMouseEvent(event);
	}

	private sortBy(col: number, direction: SortDirection): void {
		if (this.host.allowViewTransforms?.() === false) {
			this.sortFileRows([{ col, direction }]);
			return;
		}
		if (this.host.onSortColumn) {
			this.host.onSortColumn(col, direction);
			return;
		}
		if (this.hasViewOrder()) {
			this.flashStatus("Use the view toolbar to change the row order");
			return;
		}
		this.mutate((t) => sortRows(t, col, direction), this.focus);
		this.flashStatus(`Sorted ${direction === "asc" ? "A\u2192Z" : "Z\u2192A"}`);
	}

	sortFileRows(rules: readonly { col: number; direction: SortDirection }[]): void {
		if (!rules.length || this.hasViewOrder() || this.table.fileRows) return;
		this.commitPendingEdit();
		const table = this.table;
		const count = columnCount(table);
		if (rules.some(({ col }) => !Number.isInteger(col) || col < 0 || col >= count)) return;
		if (this.baseTable) {
			const updates = [this.baseTable, ...this.extraTables].flatMap((_, source) => {
				if (this.hiddenSources.has(source)) return [];
				const mapped = rules.flatMap(rule => {
					const col = this.combinedColumnOrigin?.(source, rule.col);
					return col === undefined ? [] : [{ ...rule, col }];
				});
				return mapped.length ? [{ source, update: (current: CsvTable) => {
					const order = this.fileRowOrder(current, mapped);
					return order ? reorderRows(current, order) : current;
				} }] : [];
			});
			this.writeSourceRows(updates);
			return;
		}

		const order = this.fileRowOrder(table, rules);
		if (!order) return;
		const focus = { ...this.focus, row: Math.max(0, order.indexOf(this.focus.row)) };
		this.selection = null;
		this.mutate(current => reorderRows(current, order), focus);
	}

	private fileRowOrder(table: CsvTable, rules: readonly { col: number; direction: SortDirection }[]): number[] | undefined {
		const compareRows = rules.map(({ col, direction }) => rowComparator(col, direction, table.rows));
		const blanks = new Set(table.blankRows);
		const indexes = table.rows.map((_, index) => index);
		// Keep blank lines in place, including when the file has no final newline.
		const sorted = indexes.filter(index => !blanks.has(index)).sort((a, b) => {
			for (const compare of compareRows) {
				const result = compare(table.rows[a]!, table.rows[b]!);
				if (result) return result;
			}
			return 0;
		});
		let next = 0;
		const order = indexes.map(index => blanks.has(index) ? index : sorted[next++]!);
		return order.every((index, position) => index === position) ? undefined : order;
	}

	// ── Clipboard actions ──────────────────────────────────────────────────

	copyVisibleRows(): Promise<void> {
		const rows = this.matchingRows().slice(0, this.getRowLimit() ?? undefined);
		const columns = this.shownColumns.filter(col => !this.columnButtons.has(col));
		if (!rows.length || !columns.length) return Promise.resolve();
		const now = Date.now();
		return this.writeClipboard(serializeMarkdownTable(
			columns.map(col => this.displayedColumns[col]?.header ?? ""),
			rows.map(row => {
				const values = this.table.rows[row] ?? [];
				return columns.map(col => this.displayedColumns[col]?.virtual
					? this.columnFormulas.get(col)?.(values, now).text ?? ""
					: values[col] ?? "");
			}),
		));
	}

	private async writeClipboard(text: string): Promise<void> {
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
		} catch {
			// Clipboard access can be refused; the status line says what happened.
			this.flashStatus("Clipboard write blocked");
		}
	}

	private flashStatus(message: string): void {
		if (!this.statusEl) {
			// An embed has no status bar to flash into; the warning still has to
			// reach the user somehow.
			new Notice(message);
			return;
		}
		this.statusEl.setText(message);
		this.statusEl.addClass("is-feedback");
		if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
		this.flashTimer = window.setTimeout(() => {
			this.flashTimer = null;
			this.updateStatus();
		}, 1200);
	}

	private copySelection(): void {
		const cells = this.getSelectedCells();
		// A cleared selection must not put an empty string on the clipboard,
		// clobbering whatever the user had copied elsewhere.
		if (cells.length === 0) return;
		void this.writeClipboard(copyToClipboard(this.table, cells, this.hiddenRows, this.hiddenColumns));
	}

	private cutSelection(): void {
		const cells = this.getSelectedCells();
		if (cells.length === 0) return;
		const { copied, table } = cutToClipboard(this.table, cells, this.hiddenRows, this.hiddenColumns);
		void this.writeClipboard(copied);
		if (this.baseTable) { this.writeProjectedCells(table); return; }
		this.recordUndo();
		this.table = table;
		this.dirty = true;
		const keepScroll = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		const keepScrollTop = keepScroll?.scrollTop ?? 0;
		const keepScrollLeft = keepScroll?.scrollLeft ?? 0;
		this.render(this.showStatus);
		this.setFocus(this.focus);
		const restoredScroll = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		if (restoredScroll) {
			restoredScroll.scrollTop = keepScrollTop;
			restoredScroll.scrollLeft = keepScrollLeft;
		}
		this.host.onChange();
	}

	/**
	 * A mousedown anywhere outside the grid clears the selection.
	 *
	 * Two cases must NOT clear it:
	 *  - the click landed inside this grid (a cell handles its own focus),
	 *  - the click landed in an Obsidian overlay (menu, modal, suggestion
	 *    list), where the very next click may return to the grid. Clearing
	 *    there would wipe the selection the user is about to act on.
	 */
	private onOutsidePointer(event: MouseEvent): void {
		if (this.editor) return; // an open cell is being edited, not selected
		const target = event.target as Node | null;
		if (!target) return;
		if (this.containerEl.contains(target)) return;
		if (isObsidianOverlay(target)) return;
		this.deselect();
	}

	/**
	 * Drops the selection without touching the data.
	 *
	 * Wired to clicks outside the grid, so clicking away in the note (or
	 * anywhere else in the workspace) leaves no cell highlighted. The focus
	 * anchor is kept so arrow keys still work from the same cell.
	 */
	deselect(): void {
		if (this.selection === null) return;
		this.selection = clearedSelection();
		this.paint();
		this.updateStatus();
	}

	replaceAll(
		search: string,
		replacement: string,
		column: number | null = null,
	): number {
	if (!search) return 0;
	const pattern = new RegExp(
		search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
		"g",
	);
	let count = 0;
	const out = clone(this.table);
	for (let row = 0; row < out.rows.length; row++) {
		if (this.rowFilters.length && this.hiddenRows.has(row)) continue;
		const cells = out.rows[row];
		if (!cells) continue;
		const startCol = column !== null ? column : 0;
		const endCol = column !== null ? Math.min(column + 1, cells.length) : cells.length;
		for (let col = startCol; col < endCol; col++) {
			const value = cells[col] ?? "";
			const matches = value.match(pattern);
			if (!matches) continue;
			count += matches.length;
			cells[col] = value.replace(pattern, replacement);
			setCellInPlace(out, row, col, cells[col] ?? "");
		}
	}
	// Headers too (only when searching across the whole sheet).
	if (column === null && !this.rowFilters.length) {
		for (let col = 0; col < out.headers.length; col++) {
			const value = out.headers[col] ?? "";
			const matches = value.match(pattern);
			if (!matches) continue;
			count += matches.length;
			out.headers[col] = value.replace(pattern, replacement);
		}
	}
	if (this.baseTable) {
		this.writeProjectedCells(out, { renameHeaders: true });
		return count;
	}
	this.recordUndo();
	this.table = out;
	if (count > 0) this.dirty = true;
	this.render(this.showStatus);
	this.host.onChange();
	this.updateStatus();
	return count;
}
private clearSelection(): void {
	const cells = this.getSelectedCells();
	if (cells.length === 0) return;
	if (this.baseTable) { this.writeProjectedCells(clearCells(this.table, cells, this.hiddenRows)); return; }
		this.recordUndo();
		this.table = clearCells(this.table, cells, this.hiddenRows);
		this.dirty = true;
		this.render(this.showStatus);
		this.setFocus(this.focus);
		this.host.onChange();
	}

	private async pasteIntoSelection(): Promise<void> {
		const baseline = this.table;
		const combined = !!this.baseTable;
		let text = "";
		try {
			text = await navigator.clipboard.readText();
		} catch {
			this.flashStatus("Clipboard read blocked");
			return;
		}
		if (combined && baseline !== this.table) {
			this.flashStatus("The CSV sources changed. Paste again.");
			return;
		}
		if (!canPasteGrid(text, 0, 0)) return;
		// The grid copies as a Markdown pipe table (so a paste lands straight
		// into a note) and pastes the same format back. TSV is still accepted
		// for content copied from Excel or Google Sheets.
		const grid = isMarkdownTable(text)
			? parseMarkdownTable(text)
			: parseClipboardGrid(text);
		if (grid.length === 0) return;

		const targets = this.getSelectedCells();
		// Anchor multi-cell paste at the top-left of the visible selection (so
		// dragging top-to-bottom pastes into the selected rows, not below them).
		const origin =
			targets.length > 0
				? {
						row: Math.min(...targets.map((c) => c.row)),
						col: Math.min(...targets.map((c) => c.col)),
					}
				: this.focus;
		// A single-value clipboard fills EVERY selected visible cell, the way Excel
		// repeats a copied value across a multi-cell selection. A multi-cell
		// grid on the clipboard pastes from the origin, skipping hidden rows.
		let next: CsvTable;
		if (grid.length === 1 && (grid[0]?.length ?? 0) === 1) {
			const row = grid[0];
			const value = row?.[0] ?? "";
			// No explicit selection means the focus cell alone (if visible).
			const cells =
				targets.length > 0
					? targets
					: this.hiddenRows.has(origin.row)
						? []
						: [origin];
			// Clone once for the whole paste instead of cloning per cell.
			const out = clone(this.table);
			for (const cell of cells) setCellInPlace(out, cell.row, cell.col, value);
			next = reindexRagged(out, out.headers.length);
		} else {
			next = pasteGrid(this.table, grid, origin, this.hiddenRows, this.hiddenColumns);
		}
		if (this.baseTable) { this.writeProjectedCells(next); return; }
		this.recordUndo();
		this.table = next;
		this.dirty = true;

		const keepScroll = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		const keepScrollTop = keepScroll?.scrollTop ?? 0;
		const keepScrollLeft = keepScroll?.scrollLeft ?? 0;

		const originFileRow = this.table.fileRows?.[origin.row];
		this.render(this.showStatus);
		this.setFocus(this.restoreRow(origin, originFileRow));
		// Pasting rebuilds the grid, which resets its scroll box to the top.
		// Put it back where it was so the table does not jump under the user.
		const restoredScroll = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		if (restoredScroll) {
			restoredScroll.scrollTop = keepScrollTop;
			restoredScroll.scrollLeft = keepScrollLeft;
		}
		this.host.onChange();
		this.updateStatus();
	}

	// ── Cell rendering ─────────────────────────────────────────────────────

	/**
	 * Whether a link target points at a file that exists in the vault.
	 *
	 * `getFirstLinkpathDest` is the same resolution Obsidian's own editor uses,
	 * so `[[Note]]` here and `[[Note]]` in a note agree on their target. The
	 * decision itself lives in `linkResolution`, which knows that "no source
	 * path" means "unknown" rather than "broken".
	 */
	private resolvesToFile(target: string): boolean {
		return (
			linkResolution(target, this.host.getSourcePath(), (linkpath, source) =>
				this.app.metadataCache.getFirstLinkpathDest(linkpath, source),
			) !== "unresolved"
		);
	}

	/**
	 * Paints a cell for display only. A `[[wikilink]]` becomes a real internal
	 * link, but the CSV keeps its raw text: the link is DOM, never data, so
	 * getViewData() and the file on disk are untouched by rendering.
	 *
	 * A link whose target is not in the vault is marked unresolved, so it reads
	 * grey and dotted like it does in a note. The check is done per link and
	 * resolved from the CSV's own path, which is what decides which note a bare
	 * `[[Note]]` points at when several share the name.
	 */
	private openExternalUrl(url: string): void {
		try {
			const electron = (window as unknown as { require?: (m: string) => unknown }).require?.("electron");
			const shell = (electron as { shell?: { openExternal?: (u: string) => void } } | undefined)?.shell;
			if (shell?.openExternal) {
				shell.openExternal(url);
				return;
			}
		} catch {
			// Fall through to window.open.
		}
		window.open(url, "_blank");
	}

	private stopDurationTimer(): void {
		this.runningFormulaCells.clear();
		if (this.durationTimer === null) return;
		window.clearInterval(this.durationTimer);
		this.durationTimer = null;
	}

	// Edits and row changes discover formulas that use the clock; interval
	// ticks only revisit those cells until the next structural refresh.
	private refreshDurationCells(tick = false): void {
		const now = Date.now();
		const autoFit = this.columnWidthLimits()?.autoFit ?? true;
		const candidates: HTMLElement[] = [];
		const refresh = (cell: HTMLElement, row: number, col: number, evaluate: ReturnType<typeof compileObsidianFormula>) => {
			if (this.editorOrigin?.row === row && this.editorOrigin.col === col) return;
			const values = this.table.rows[row];
			const raw = values?.[col] ?? "";
			const result = !values || raw.trim() ? undefined : evaluate(values, now);
			if (result?.running) {
				if (!tick) this.runningFormulaCells.set(cell, { row, col });
			} else if (tick) this.runningFormulaCells.delete(cell);
			if (result?.text) {
				const changed = (cell.dataset.formulaLink ?? cell.textContent) !== result.text;
				if (changed) {
					if (result.text.includes("[[") || /https?:\/\//i.test(result.text)) {
						this.renderCell(cell, result.text);
						cell.dataset.formulaLink = result.text;
					} else {
						delete cell.dataset.formulaLink;
						cell.textContent = result.text;
					}
				}
				if (!tick || changed) {
					cell.classList.add("is-calculated-duration");
					cell.classList.remove("is-empty");
				}
				if (autoFit && (changed || (!tick && result.running)) && this.manualColumnWidth(col) === undefined) candidates.push(cell);
			} else if (cell.classList.contains("is-calculated-duration")) {
				cell.classList.remove("is-calculated-duration");
				delete cell.dataset.formulaLink;
				cell.classList.toggle("is-empty", raw === "");
				this.renderCell(cell, raw);
			}
		};
		if (tick) {
			for (const [cell, { row, col }] of this.runningFormulaCells) {
				const evaluate = this.columnFormulas.get(col);
				if (evaluate) refresh(cell, row, col, evaluate);
			}
		} else {
			this.runningFormulaCells.clear();
			const formulas = [...this.columnFormulas].filter(([col]) => this.shownColumns.includes(col));
			if (formulas.length) for (const row of this.rowEls.keys()) {
				if (this.hiddenRows.has(row)) continue;
				for (const [col, evaluate] of formulas) {
					const cell = this.cellByKey.get(`${row}:${col}`);
					if (cell) refresh(cell, row, col, evaluate);
				}
			}
		}
		this.growCalculatedColumns(candidates);
		if (!this.runningFormulaCells.size) this.stopDurationTimer();
		else if (this.durationTimer === null) this.durationTimer = window.setInterval(() => this.refreshDurationCells(true), 1000);
	}

	private growCalculatedColumns(cells: HTMLElement[]): void {
		if (!cells.length) return;
		const limits = this.columnWidthLimits();
		const widths = new Map<number, number>();
		const range = this.containerEl.ownerDocument.createRange();
		for (const cell of cells) {
			if (cell.scrollWidth <= cell.clientWidth) continue;
			const col = Number(cell.dataset.col);
			const style = window.getComputedStyle(cell);
			const margin = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
				+ Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth);
			range.selectNodeContents(cell);
			const width = clampColumnWidth(Math.ceil(range.getBoundingClientRect().width + margin) + CELL_BORDER_SLACK_PX, limits);
			if (width > cell.offsetWidth) widths.set(col, Math.max(width, widths.get(col) ?? 0));
		}
		for (const [col, width] of widths) this.applyColumnWidth(col, width);
	}

	private renderCell(cell: HTMLElement, value: string): void {
		if (value === "") {
			cell.textContent = "";
			return;
		}
		const type = this.columnTypes.get(Number(cell.dataset.col));
		const lowered = value.trim().toLowerCase();
		if (!type && (lowered === "true" || lowered === "false")) {
			cell.empty();
			const checkbox = cell.createEl("input", { type: "checkbox" });
			checkbox.className = "super-csv-editor-checkbox";
			checkbox.checked = lowered === "true";
			cell.classList.remove("is-empty");
			return;
		}
		// Fast path for plain cells (no wikilinks, no URLs): avoids regex
		// allocation, segment arrays, and child element creation.
		if (!value.includes("[[") && !value.includes("http")) {
			cell.textContent = type === "text" || type === "number" ? value : formatDisplayValue(value);
			return;
		}
		cell.empty();
		const linkPattern = /\[([^\]]+)\]\((https?:\/\/[^)]+)\)|(https?:\/\/[^)\s]+)/g;
		for (const segment of splitWikilinks(value)) {
			if (segment.kind === "text") {
				const formatted = type === "text" || type === "number" ? segment.value : formatDisplayValue(segment.value);
				if (!formatted.includes("http")) {
					cell.appendText(formatted);
					continue;
				}
				linkPattern.lastIndex = 0;
				let cursor = 0;
				for (const match of formatted.matchAll(linkPattern)) {
					const start = match.index ?? 0;
					if (start > cursor) cell.appendText(formatted.slice(cursor, start));
					const label = match[1] ?? match[3] ?? "";
					const url = match[2] ?? match[3] ?? "";
					cell.createEl("a", {
						cls: "super-csv-editor-link",
						text: label,
						href: url,
					});
					cursor = start + (match[0]?.length ?? 0);
				}
				if (cursor < formatted.length) cell.appendText(formatted.slice(cursor));
				continue;
			}
			const link = cell.createEl("a", {
				cls: "internal-link super-csv-editor-wikilink",
				text: segment.display,
				href: "#",
			});
			// The vault lookup is what decides the colour; without it every link
			// looked identical and a typo was indistinguishable from a note.
			if (!this.resolvesToFile(segment.target)) {
				link.addClass("is-unresolved");
			}
			link.dataset.target = segment.target;
			if (segment.heading) link.dataset.heading = segment.heading;
			if (segment.blockId) link.dataset.blockId = segment.blockId;
		}
	}

	/**
	 * Follows a wikilink with an EXPLICIT view type.
	 *
	 * `openLinkText(..., newLeaf = false)` alone is not enough: with a false
	 * second argument Obsidian may resolve the link in the current leaf, and if
	 * the CSV view happens to be the one showing, the note gets opened *here* and
	 * parsed as CSV. Naming the markdown view keeps every link out of the grid.
	 */
	private openWikilink(target: string, heading?: string, blockId?: string): void {
		const sourcePath = this.host.getSourcePath();
		if (!sourcePath) return;
		const suffix = blockId ? `#^${blockId}` : heading ? `#${heading}` : "";
		const linktext = `${target}${suffix}`;
		// A csv target is legal too; let it land in a CSV view on purpose.
		const isCsv = isCsvPath(target);
		void this.app.workspace.openLinkText(linktext, sourcePath, false, {
			active: true,
			eState: { type: isCsv ? CSV_VIEW_TYPE : "markdown" },
		});
	}

	// ── Column widths ──────────────────────────────────────────────────────
	private readonly autoFitTextCache = new AutoFitTextCache();

	/** Size against the full filtered result, including virtual rows outside the viewport. */
	private tableForAutoFit(): CsvTable {
		const count = this.visibleRows();
		if (this.hiddenRows.size === 0 && count === this.table.rows.length) return this.table;
		const rows: string[][] = [];
		for (let row = 0; row < count; row++) {
			if (!this.hiddenRows.has(row)) rows.push(this.table.rows[row]!);
		}
		return { headers: this.table.headers, rows, raggedRows: [] };
	}

	private refitVisibleColumns(): void {
		if (this.host.getColumnWidthLimits?.()?.autoFit === false) return;
		const table = this.containerEl.querySelector<HTMLElement>(".super-csv-editor-grid");
		if (table) this.applyWidths(table);
	}

	/**
	 * Auto-fit measures the real rendered width of each column's widest text with
	 * the DOM instead of estimating it from a character count. An estimate is
	 * what truncated values before: it cannot know how wide a cell truly renders,
	 * and any cap on the estimate clips the widest value outright.
	 * The text width comes from a Range over a real probe cell of the same class,
	 * and the cell's own computed padding and borders are added on top. Both are
	 * read from the browser rather than hardcoded, so this cannot drift out of
	 * step with the stylesheet. offsetWidth is NOT usable here: under
	 * table-layout: fixed a probe cell reports the whole available width instead
	 * of its content, which is what silently clipped long titles.
	 */
	private createColumnHeading(cell: HTMLElement, text: string, glyph?: string) {
		const heading = cell.createSpan({ cls: "super-csv-editor-column-heading" });
		const icon = heading.createSpan({ cls: "super-csv-editor-column-heading-icon", attr: { "aria-hidden": "true" } });
		if (glyph) setIcon(icon, glyph);
		const label = heading.createSpan({ cls: "super-csv-editor-column-heading-label", text });
		return { heading, icon, label };
	}
	private columnWidthLimits(): Partial<ColumnWidthLimits> | undefined {
		const defaults = this.host.getColumnWidthLimits?.();
		const view = this.savedView;
		if (view?.minColumnWidth === undefined && view?.maxColumnWidth === undefined) return defaults;
		const min = view.minColumnWidth ?? defaults?.min ?? MIN_COLUMN_WIDTH;
		const max = view.maxColumnWidth ?? defaults?.max ?? 0;
		return { ...defaults, min: max > 0 ? Math.min(min, max) : min, max };
	}

	private stretchedColumn(): number | undefined {
		if (!this.fillSlack || this.showAddButtons || this.containerEl.hasClass("super-csv-editor-embed")) return undefined;
		for (let index = this.shownColumns.length - 1; index >= 0; index--) {
			const col = this.shownColumns[index]!;
			if (!this.columnButtons.has(col)) return col;
		}
		return undefined;
	}

	private gutterWidth(): number {
		return this.savedView?.hideRowNumbers ? 0 : GUTTER_WIDTH_PX;
	}

	private applyWidths(table: HTMLElement): void {
		const group = table.querySelector("colgroup") ?? table.createEl("colgroup");
		group.empty();
		// The row-number gutter is the FIRST <col>, because its cells are the
		// first cell of every row. Without a matching <col> every data column
		// would shift one band left under table-layout: fixed.
		const gutter = this.gutterWidth();
		if (gutter) group.createEl("col").setCssProps({ width: `${gutter}px` });

		const limits = this.columnWidthLimits();
		const autoFit = limits?.autoFit ?? true;
		const stretch = this.stretchedColumn();
		let minimumWidth = gutter;
		const sizeColumn = (col: number, desiredWidth: number) => {
			const width = clampColumnWidth(desiredWidth, limits);
			const column = group.createEl("col", { attr: { "data-col": String(col) } });
			if (col === stretch) {
				column.setAttribute("data-fill-remaining", "");
				column.dataset.minWidth = String(width);
			} else {
				column.setCssProps({ width: `${width}px` });
			}
			minimumWidth += width;
		};

		if (!autoFit) {
			for (const col of this.shownColumns) {
				sizeColumn(col, this.manualColumnWidth(col) ?? DEFAULT_COLUMN_WIDTH);
			}
		} else {
			const tableForAutoFit = this.tableForAutoFit();
			const widest = widestTextsByColumn(tableForAutoFit, this.autoFitTextCache);
			const now = Date.now();
			const calculated = new Map<number, string>();
			for (const [col, evaluate] of this.columnFormulas) {
				if (!this.shownColumns.includes(col) || this.manualColumnWidth(col) !== undefined) continue;
				let bestWidth = 0;
				for (const row of tableForAutoFit.rows) {
					if (row[col]?.trim()) continue;
					const value = evaluate(row, now).text;
					const width = cellDisplayWidth(value);
					if (width <= bestWidth) continue;
					bestWidth = width;
					calculated.set(col, value);
				}
			}
			const host = this.containerEl.createDiv({ cls: "super-csv-editor-measure" });
			const probeTable = host.createEl("table", { cls: "super-csv-editor-grid" });
			const headerProbe = probeTable.createEl("thead").createEl("tr", { cls: "super-csv-editor-row is-header" })
				.createEl("th", { cls: "super-csv-editor-cell is-header-cell" });
			const { heading, icon, label } = this.createColumnHeading(headerProbe, "");
			const headingExtra = icon.getBoundingClientRect().width + (Number.parseFloat(window.getComputedStyle(heading).columnGap) || 0);
			const dataProbe = probeTable.createEl("tbody").createEl("tr")
				.createEl("td", { cls: "super-csv-editor-cell" });
			const range = document.createRange();
			const measure = (cell: HTMLElement, content = cell) => {
				const style = window.getComputedStyle(cell);
				const chrome = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
					+ Number.parseFloat(style.borderLeftWidth) + Number.parseFloat(style.borderRightWidth);
				return (text: string): number => {
					content.setText(text || " ");
					range.selectNodeContents(content);
					return range.getBoundingClientRect().width + chrome;
				};
			};
			const measureHeader = measure(headerProbe, label);
			const measureData = measure(dataProbe);
			for (const col of this.shownColumns) {
				const reference = this.displayedColumns[col];
				const title = reference && !this.hiddenColumnTitles.has(viewColumnKey(reference)) ? stripInvisible(reference.header) : "";
				const headerWidth = measureHeader(title) + headingExtra;
				const dataWidth = Math.max(measureData(widest[col] ?? ""), measureData(calculated.get(col) ?? ""));

				// A <col> width is border-box, so the cell ends up one border short of
				// text+chrome: the neighbouring cell's border eats the last pixel. One
				// extra pixel per side clears it, which is invisible next to the
				// alternative of a clipped last character.
				const manual = this.manualColumnWidth(col);
				const needed = Math.ceil(Math.max(headerWidth, dataWidth)) + CELL_BORDER_SLACK_PX;
				sizeColumn(col, manual ?? needed);
			}

			host.remove();
		}

		if (this.showAddButtons) {
			group.createEl("col").setCssProps({ width: `${GHOST_COLUMN_WIDTH}px` });
			minimumWidth += GHOST_COLUMN_WIDTH;
		}
		if (stretch !== undefined) table.setCssProps({ "--super-csv-grid-min-width": `${minimumWidth}px` });
		else if (this.fillSlack) {
			group.createEl("col");
		}
	}

	/**
	 * Sizes "+ New row" to the grid's REAL content, ending at the ghost slot.
	 *
	 * Measuring the table's own width does not work: the slack filler absorbs
	 * every spare pixel, so the table is always as wide as the pane and the bar
	 * would still stretch past the last column (measured: last column ended at
	 * 190px while the bar ran to 820px). The end of the content is the ghost
	 * cell's right edge — the last element that is actually part of the grid —
	 * so the bar stops there and reads as the table's closing edge.
	 *
	 * `transform` carries the horizontal scroll: the bar is a sibling of the
	 * table, so in content coordinates it must be translated to follow the
	 * columns the user is looking at. Its width is capped at the visible area so
	 * a grid wider than the pane cannot push its own control out of reach.
	 */
	private anchorAddRow(bar: HTMLElement): void {
		const scrollBox = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		if (!scrollBox) return;
		const pin = (): void => {
			const table = this.containerEl.querySelector<HTMLElement>(
				".super-csv-editor-grid",
			);
			const ghost = this.containerEl.querySelector<HTMLElement>(
				"thead .is-ghost-col",
			);
			if (!table || !ghost) return;
			// Where the grid's content actually stops: the ghost slot's right edge,
			// taken in the WRAPPER's coordinate space so it is a content offset.
			const wrapLeft = table.getBoundingClientRect().left;
			const contentWidth = Math.max(
				ghost.getBoundingClientRect().right - wrapLeft,
				0,
			);
			// Never wider than what is on screen: on a wide grid the bar must not
			// become a control the user cannot see or click.
			const visible = scrollBox.clientWidth;
			const width = visible > 0 ? Math.min(contentWidth, visible) : contentWidth;
			bar.setCssProps({ width: `${width}px` });
			// The bar sits under the table inside a scrollable parent; pinning it
			// to the scroll offset keeps it under the columns the user is
			// looking at instead of drifting with the table.
			bar.setCssProps({ transform: `translateX(${scrollBox.scrollLeft}px)` });
		};
		pin();
		// Measure again after layout settles. `render()` calls this before the
		// browser has laid the new table out, so the first read can see stale or
		// zero geometry — and a ResizeObserver will NOT correct it, because
		// nothing changes SIZE afterwards (the grid is static until the user
		// acts). Without this pass the bar keeps whatever width the early read
		// produced, which is what left it spanning the pane instead of the grid.
		if (typeof window.requestAnimationFrame === "function") {
			window.requestAnimationFrame(pin);
		}
		this.addRowObserver?.disconnect();
		if (typeof ResizeObserver !== "undefined") {
			this.addRowObserver = new ResizeObserver(pin);
			this.addRowObserver.observe(scrollBox);
			// Adding, resizing or removing a column changes the ghost's position
			// WITHOUT changing the table's width, because the filler absorbs it.
			const ghost = this.containerEl.querySelector<HTMLElement>(
				"thead .is-ghost-col",
			);
			if (ghost) this.addRowObserver.observe(ghost);
		}
		this.detachAddRowScroll?.();
		scrollBox.addEventListener("scroll", pin, { passive: true });
		this.detachAddRowScroll = () => scrollBox.removeEventListener("scroll", pin);
	}

	/**
	 * Pins the "+" over the ghost column, so it sits immediately after the last
	 * data column the way "+ New row" sits immediately after the last row.
	 *
	 * Three earlier approaches are all wrong, and this is none of them:
	 *  - `right: 0` anchored the strip to the WRAPPER, a plain block whose right
	 *    edge is the pane's and not the table's, so a table wider than the pane
	 *    put the "+" over whichever column happened to be second to last.
	 *  - Clamping the table's right edge to the visible edge kept it on screen
	 *    but parked it on top of a data column whenever the grid scrolled.
	 *  - `position: sticky` looked like the answer (the browser tracks the
	 *    offset for free) but the wrapper is a plain block sized to the SCROLL
	 *    BOX, not to the table, so "right: 0" pinned the strip to the visible
	 *    edge of the pane and it never reached the ghost at all.
	 *
	 * What is left is measuring the ghost against the wrapper and re-measuring
	 * whenever the measurement can change — which includes EVERY scroll event.
	 * Measuring once was the original bug: the offset is read in content
	 * coordinates and is frozen at that instant, so scrolling moved the columns
	 * away from the strip and left it stranded off the left edge (measured at
	 * scrollLeft 250: strip at -193px, ghost at 423px).
	 */
	private anchorAddColumn(ghostCell: HTMLElement, strip: HTMLElement): void {
		const scrollBox = this.containerEl.querySelector<HTMLElement>(
			".super-csv-editor-scroll",
		);
		const pin = (): void => {
			const wrap = strip.parentElement;
			if (!wrap) return;
			// The ghost's left edge in the WRAPPER's coordinate space. Both are
			// read in the same instant, so the scroll offset cancels out and the
			// result is a content offset the strip can be absolutely positioned by.
			const left =
				ghostCell.getBoundingClientRect().left - wrap.getBoundingClientRect().left;
			strip.setCssProps({ left: `${Math.max(left, 0)}px` });
		};
		this.repinAddColumn = pin;
		pin();
		// Same reason as anchorAddRow: the first read happens before the new
		// table is laid out, and nothing resizes afterwards to correct it.
		if (typeof window.requestAnimationFrame === "function") {
			window.requestAnimationFrame(pin);
		}
		this.addColObserver?.disconnect();
		if (typeof ResizeObserver !== "undefined") {
			this.addColObserver = new ResizeObserver(pin);
			this.addColObserver.observe(ghostCell);
			// A pane resize changes the TABLE's size, not the ghost's.
			const table = this.containerEl.querySelector<HTMLElement>(
				".super-csv-editor-grid",
			);
			if (table) this.addColObserver.observe(table);
		}
		// Scrolling is the one thing that moves the ghost without resizing
		// anything, so no observer above can see it. This is the listener whose
		// absence let the strip drift away from the column it belongs to.
		this.detachAddColScroll?.();
		if (scrollBox) {
			scrollBox.addEventListener("scroll", pin, { passive: true });
			this.detachAddColScroll = () => scrollBox.removeEventListener("scroll", pin);
		}
	}

	/** Locate the rendered column by its original CSV index. */
	private colSelector(col: number): string {
		return `.super-csv-editor-grid colgroup col[data-col="${col}"]`;
	}

	private buttonWidthKey(col: number): string | undefined {
		const button = this.columnButtons.get(col);
		return button ? JSON.stringify([this.savedView?.name, viewColumnKey(button.column)]) : undefined;
	}

	private manualColumnWidth(col: number): number | undefined {
		const key = this.buttonWidthKey(col);
		if (key) return this.buttonWidths.get(key);
		return this.displayedColumns[col]?.virtual ? undefined : this.manualWidths[col];
	}

	private setColumnWidth(col: number, width: number): void {
		const key = this.buttonWidthKey(col);
		if (key) this.buttonWidths.set(key, width);
		else this.manualWidths = { ...this.manualWidths, [col]: width };
		this.applyColumnWidth(col, width);
	}

	private applyColumnWidth(col: number, width: number): void {
		const el = this.containerEl.querySelector<HTMLElement>(this.colSelector(col));
		if (el) {
			if (el.hasAttribute("data-fill-remaining")) el.dataset.minWidth = String(width);
			else el.setCssProps({ width: `${width}px` });
			const table = el.closest("table");
			if (table && this.stretchedColumn() !== undefined) {
				const total = Array.from(table.querySelectorAll<HTMLTableColElement>("colgroup col")).reduce((sum, column) => sum + (Number.parseFloat(column.dataset.minWidth ?? column.style.width) || 0), 0);
				table.setCssProps({ "--super-csv-grid-min-width": `${total}px` });
			}
		}
		// A live drag changes the width of a column BEFORE the ghost, and the
		// slack filler absorbs the difference, so the table's total width does
		// not change and no ResizeObserver fires. Without this the "+" stays put
		// while the column under it is being dragged.
		this.repinAddColumn?.();
	}

	/**
	 * Dragging a header sideways moves that column. The pointer is released
	 * over the header it should land on; the grab cursor and a moving line
	 * show the target while the drag is live.
	 */
	private addColumnDrag(cell: HTMLElement, col: number): void {
		let startX = 0;
		let dragging = false;
		let ghost: HTMLElement | null = null;
		let indicator: HTMLElement | null = null;

		const cleanup = (): void => {
			window.removeEventListener("mousemove", onMove);
			window.removeEventListener("mouseup", onUp, true);
			document.body.classList.remove("super-csv-editor-col-dragging");
			ghost?.remove();
			ghost = null;
			indicator?.remove();
			indicator = null;
		};

		const onMove = (move: MouseEvent): void => {
			const dx = move.clientX - startX;
			if (!dragging) {
				if (Math.abs(dx) < 4) return;
				dragging = true;
				document.body.classList.add("super-csv-editor-col-dragging");
				ghost = cell.cloneNode(true) as HTMLElement;
				ghost.addClass("super-csv-editor-col-ghost");
				const rect = cell.getBoundingClientRect();
				const host = this.containerEl.getBoundingClientRect();
				ghost.setCssProps({ width: `${rect.width}px` });
				// The container does not scroll (scrolling lives on
				// .super-csv-editor-scroll), so the ghost's position is measured
				// relative to the container itself.
				ghost.setCssProps({ left: `${rect.left - host.left}px`, top: `${rect.top - host.top}px` });
				this.containerEl.appendChild(ghost);
			}
			if (ghost) {
				ghost.setCssProps({ transform: `translate(${dx}px, 0)` });
			}
			if (indicator) {
				indicator.remove();
				indicator = null;
			}
			const over = document.elementFromPoint(move.clientX, move.clientY);
			const targetCell = over?.closest<HTMLElement>("th[data-col]");
			if (targetCell && this.editableColumns.includes(Number(targetCell.dataset.col))) {
				indicator = targetCell.createDiv({
					cls: "super-csv-editor-col-drop-indicator",
				});
			}
		};

		const onUp = (up: MouseEvent): void => {
			const over = document.elementFromPoint(up.clientX, up.clientY);
			const targetCell = over?.closest<HTMLElement>("th[data-col]");
			const toCol = targetCell ? Number(targetCell.dataset.col) : NaN;
			const wasDragging = dragging;
			cleanup();
			dragging = false;
			// Tells the header's mouseup whether a real drag happened, so a
			// reorder does not also select the column.
			this.wasColumnDragged = wasDragging;
			if (!wasDragging) return;
			if (toCol === col || !this.editableColumns.includes(toCol)) return;
			this.moveColumnLive(col, toCol);
		};

		cell.addEventListener("mousedown", (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			startX = event.clientX;
			dragging = false;
			window.addEventListener("mousemove", onMove);
			// Capture phase on purpose: the header's own mouseup listener (bound
			// in render) runs on the bubble phase and reads `wasColumnDragged`,
			// so onUp must run FIRST to record whether this gesture moved the
			// column before the header decides whether to select it. On the
			// bubble phase the header ran before onUp, which made a drag also
			// select a column and swallowed the next header click.
			window.addEventListener("mouseup", onUp, true);
		});
	}

	/** Moves a column and re-keys manual widths together, so a manual width
	 * follows its column instead of leaking onto the column that took its place. */
	private moveColumnLive(from: number, to: number): void {
		if (this.baseTable) {
			this.updateSourceColumns([from, to], (table, columns) => columns.length === 2
				? moveColumn(table, columns[0]!, columns[1]!) : table);
			return;
		}
		const next: ManualWidths = {};
		const widths = this.table.headers.map((_, i) => this.manualWidths[i]);
		const [w] = widths.splice(from, 1);
		widths.splice(to, 0, w);
		widths.forEach((value, index) => {
			if (value !== undefined) next[index] = value;
		});
		this.manualWidths = next;
		this.mutate((t) => moveColumn(t, from, to), {
			row: this.focus.row,
			col: to,
		});
	}

	/**
	 * A 7px grab strip sits on the right edge of each header cell and drags the
	 * boundary. Double-clicking it resets that column back to auto-fit.
	 */
	private addResizeHandle(cell: HTMLElement, col: number): void {
		const handle = cell.createDiv({ cls: "super-csv-editor-resizer" });
		handle.setAttribute("aria-label", "Resize column");

		let startX = 0;
		let startWidth = 0;
		let pointerId: number | undefined;
		const body = cell.ownerDocument.body;
		const finish = () => {
			pointerId = undefined;
			handle.removeClass("is-dragging");
			this.finishColumnResize = undefined;
			if (!body.querySelector(".super-csv-editor-resizer.is-dragging")) {
				body.removeClass("super-csv-editor-col-resizing");
			}
		};

		handle.addEventListener("pointerdown", event => {
			if (event.button !== 0 || this.finishColumnResize) return;
			event.preventDefault();
			event.stopPropagation();
			handle.setPointerCapture(event.pointerId);
			pointerId = event.pointerId;
			handle.addClass("is-dragging");
			body.addClass("super-csv-editor-col-resizing");
			this.finishColumnResize = finish;
			const current = this.containerEl.querySelector<HTMLElement>(this.colSelector(col));
			startX = event.clientX;
			startWidth = this.stretchedColumn() === col ? cell.getBoundingClientRect().width : Number.parseFloat(current?.style.width ?? "") || MIN_COLUMN_WIDTH;
		});

		handle.addEventListener("pointermove", event => {
			if (event.pointerId !== pointerId) return;
			this.setColumnWidth(col, resizeWidth(startWidth, event.clientX - startX, this.columnWidthLimits()));
		});

		handle.addEventListener("lostpointercapture", event => {
			if (event.pointerId !== pointerId) return;
			finish();
		});

		handle.addEventListener("dblclick", (event) => {
			// Reset to auto: drop the manual override and re-render the widths.
			event.stopPropagation();
			const key = this.buttonWidthKey(col);
			if (key) this.buttonWidths.delete(key);
			else delete this.manualWidths[col];
			this.render(this.showStatus);
		});
	}

	// ── Keyboard on the grid ───────────────────────────────────────────────

	private onGridKeydown = (event: KeyboardEvent): void => {
		if (this.editor || this.host.getUnavailableMessage?.(this.table) || (this.hiddenColumns.size && !this.editableColumns.length)) return;
		if (!this.containerEl.contains(document.activeElement)) return;
		const target = event.target as HTMLElement | null;
		if (target?.closest(EDITOR_SELECTOR)) return;

		// The grid owns the keyboard while a cell has focus, so the key must
		// not travel any higher. In a `![[file.csv]]` embed the ancestor is the
		// note's own CodeMirror editor, which ALSO handles keys: a bubbled
		// Enter split the paragraph (re-rendering the embed and throwing away
		// the cell editor that had just opened — "Enter opens the cell but I
		// can't type"), and a bubbled letter would type straight into the note.
		// Consuming keys here is harmless in the standalone view, where nothing
		// above the grid listens for them.
		event.stopPropagation();
		if (target?.closest(".super-csv-editor-row-action")) return;

		const ctrl = event.ctrlKey || event.metaKey;

		if ((event.key === "Delete" || event.key === "Backspace") && !event.shiftKey && !ctrl) {
			event.preventDefault();
			this.clearSelection();
			return;
		}

		if (ctrl && !event.altKey) {
			if (event.key === "z" || event.key === "Z") {
				event.preventDefault();
				if (event.shiftKey) this.redo();
				else this.undo();
				return;
			}
			if (event.key === "y" || event.key === "Y") {
				event.preventDefault();
				this.redo();
				return;
			}
		}

		if (ctrl && !event.shiftKey && !event.altKey) {
			if (event.key === "c" || event.key === "C") {
				event.preventDefault();
				this.copySelection();
				return;
			}
			if (event.key === "x" || event.key === "X") {
				event.preventDefault();
				this.cutSelection();
				return;
			}
			if (event.key === "v" || event.key === "V") {
				event.preventDefault();
				void this.pasteIntoSelection();
				return;
			}
			if (event.key === "d" || event.key === "D") {
				event.preventDefault();
				this.fillSelection("down");
				return;
			}
			if (event.key === "r" || event.key === "R") {
				event.preventDefault();
				this.fillSelection("right");
				return;
			}
			// Ctrl+A selects the whole sheet, so a single Delete can clear it.
			// Obsidian binds Ctrl+A globally, so without this it never reaches
			// the grid.
			if (event.key === "a" || event.key === "A") {
				event.preventDefault();
				this.selectAll();
				return;
			}
		}

		// Boolean cells toggle with Enter/Space instead of opening the editor.
	const focusedValue = (this.table.rows[this.focus.row]?.[this.focus.col] ?? "")
		.trim()
		.toLowerCase();
	const isBooleanCell = !this.columnTypes.has(this.focus.col) &&
		(focusedValue === "true" || focusedValue === "false");
	if (!this.hiddenRows.has(this.focus.row) && isBooleanCell && (event.key === "Enter" || event.key === " ")) {
		event.preventDefault();
		const next = focusedValue === "true" ? "false" : "true";
		if (this.baseTable) {
			this.writeProjectedCells(setCell(this.table, this.focus.row, this.focus.col, next));
			return;
		}
		this.recordUndo();
		this.table = setCell(this.table, this.focus.row, this.focus.col, next);
		this.dirty = true;
		const cell = this.cellByKey.get(`${this.focus.row}:${this.focus.col}`);
		if (this.isFiltered() || this.hasViewOrder()) this.render(this.showStatus);
		else {
			if (cell) this.renderCell(cell, next);
			this.refreshDurationCells();
		}
		this.host.onChange();
		this.updateStatus();
		return;
	}

	if (event.key === "Enter" || event.key === "F2") {
			event.preventDefault();
			// Shift+Enter walks to the row below and appends one at the bottom,
			// so filling a column downwards never dead-ends on the last row.
			if (event.key === "Enter" && event.shiftKey) {
				if (this.focus.row >= this.visibleRows() - 1) this.addRow();
				else this.setFocus(nextFocus(this.focus, this.size(), "down"), false, false);
				return;
			}
			this.editFocusedCell();
			return;
		}

		// Ctrl+Home / Ctrl+End / Ctrl+arrows jump to the corners and edges of
		// the grid; plain Home/End go to the start/end of the current row.
		// With Shift they extend the selection instead of moving the anchor.
		if (event.key === "Home" || event.key === "End" || event.key.startsWith("Arrow")) {
			const target = this.jumpTarget(event);
			if (target) {
				event.preventDefault();
				this.setFocus(target, event.shiftKey, false);
				return;
			}
		}

		const map: Record<string, Direction> = {
			ArrowUp: "up",
			ArrowDown: "down",
			ArrowLeft: "left",
			ArrowRight: "right",
			Tab: event.shiftKey ? "prev" : "next",
		};
		const direction = map[event.key];
		if (!direction) return;
		event.preventDefault();
		this.moveFocus(direction, event.shiftKey);
	};

	/**
	 * Where a navigation key should land, or null when it is a plain one-step
	 * arrow that `moveFocus` already handles.
	 *
	 * Ctrl+arrows stop at the edge of the DATA (the last non-empty cell in that
	 * direction) rather than the edge of the grid — the way Excel's Ctrl+arrow
	 * jumps to the end of a contiguous block. Empty cells are skipped when
	 * looking for the boundary, so a gap in the column stops the jump.
	 */
	private jumpTarget(event: KeyboardEvent): Focus | null {
		const ctrl = event.ctrlKey || event.metaKey;
		const { row, col } = this.focus;
		const size = this.size();
		const rows = this.table.rows;

		const lastFilledInColumn = (from: number, step: 1 | -1): number => {
			let best = from;
			for (let r = from + step; r >= 0 && r < rows.length; r += step) {
				if ((rows[r]?.[col] ?? "").trim() !== "") best = r;
				else break;
			}
			return best;
		};
		const lastFilledInRow = (from: number, step: 1 | -1): number => {
			const cells = rows[row] ?? [];
			let best = from;
			for (let c = from + step; c >= 0 && c < cells.length; c += step) {
				if (this.hiddenColumns.has(c)) continue;
				if ((cells[c] ?? "").trim() !== "") best = c;
				else break;
			}
			return best;
		};

		if (event.key === "Home") {
			return ctrl ? { row: 0, col: 0 } : { row, col: 0 };
		}
		if (event.key === "End") {
			return ctrl
				? { row: size.rows - 1, col: size.cols - 1 }
				: { row, col: size.cols - 1 };
		}
		if (!ctrl) return null;
		switch (event.key) {
			case "ArrowUp":
				return { row: lastFilledInColumn(row, -1), col };
			case "ArrowDown":
				return { row: lastFilledInColumn(row, 1), col };
			case "ArrowLeft":
				return { row, col: lastFilledInRow(col, -1) };
			default:
				return { row, col: lastFilledInRow(col, 1) };
		}
	}

	private updateStatus(): void {
		if (!this.statusEl) return;
		this.statusEl.removeClass("is-feedback");
		const ragged = this.table.raggedRows.length;
		const count = this.getSelectedCells().length;
		this.statusEl.setText(
			[
				`${this.table.rows.length} rows`,
				`${columnCount(this.table)} columns`,
				`delimiter "${this.delimiter === "\t" ? "tab" : this.delimiter}"`,
				ragged > 0 ? `${ragged} ragged` : "",
				count > 1 ? `${count} selected` : "",
				this.isDirty() ? "modified" : "saved",
			]
				.filter(Boolean)
				.join(" · "),
		);
	}

	promptRenameColumn(col: number): void {
		new RenameColumnModal(this.app, this.table.headers[col] ?? "", (name) => {
			this.renameColumn(col, name);
		}).open();
	}

	renameColumn(col: number, name: string): void {
		if (col < 0 || col >= columnCount(this.table) || (this.table.headers[col] ?? "") === name) return;
		if (this.baseTable) {
			this.updateSourceColumns([col], (table, columns) => renameColumn(table, columns[0]!, name));
			return;
		}
		this.mutate(table => renameColumn(table, col, name));
	}

	// ── Actions used by commands ───────────────────────────────────────────

	addRow(): void {
		const origin = this.sourceRow(this.focus.row);
		if (origin) {
			this.insertRowAt(origin.row + 1, origin);
			return;
		}
		this.insertRowAt(Math.min(this.focus.row + 1, this.table.rows.length));
	}

	addRowAbove(): void {
		const origin = this.sourceRow(this.focus.row);
		if (origin) {
			this.insertRowAt(origin.row, origin);
			return;
		}
		this.insertRowAt(this.focus.row);
	}

	fillSelection(direction: "down" | "right"): void {
		const cells = this.getSelectedCells();
		if (cells.length === 0) return;
		if (this.baseTable) {
			this.writeProjectedCells(fillSelection(this.table, cells, direction, this.hiddenRows, this.hiddenColumns));
			return;
		}
		this.mutate(
			(t) => fillSelection(t, cells, direction, this.hiddenRows, this.hiddenColumns),
			this.focus,
		);
	}

	/** Selects every data cell, as Ctrl+A does in a spreadsheet. */
	selectAll(): void {
		const cols = columnCount(this.table);
		const rows = this.visibleRows();
		if (cols === 0 || rows === 0) return;
		// With a filter on, "all" means the rows on screen: selecting the hidden
		// ones too would let a single Delete wipe records the user cannot see.
		const shown: number[] = [];
		for (let row = 0; row < rows; row++) {
			if (!this.hiddenRows.has(row)) shown.push(row);
		}
		if (shown.length === 0) return;
		if (shown.length !== rows) {
			const extras = shown.flatMap((row) =>
				rangeBetween({ row, col: 0 }, { row, col: cols - 1 }),
			);
			this.selection = {
				anchor: { row: shown[0] ?? 0, col: 0 },
				focus: { row: shown[0] ?? 0, col: cols - 1 },
				extras,
			};
			this.focus = { row: shown[0] ?? 0, col: this.editableColumns[0] ?? 0 };
			this.paint();
			return;
		}
		this.selection = {
			anchor: { row: 0, col: 0 },
			focus: { row: rows - 1, col: cols - 1 },
			extras: [],
		};
		this.focus = { row: rows - 1, col: this.editableColumns.at(-1) ?? 0 };
		this.paint();
	}

	/**
	 * Selects an entire row. Ctrl adds it to the current selection instead of
	 * replacing it, matching how a spreadsheet's row header behaves.
	 *
	 * The additive case has to add the WHOLE row as an extra band, not just its
	 * first cell. `selectedCells` expands extras one cell at a time, so adding
	 * only `{row, col: 0}` left the rest of that row unselected — and deleting
	 * the selection then removed a column-wide strip instead of the rows the
	 * user had highlighted.
	 */
	selectRow(row: number, additive = false): void {
		const cols = columnCount(this.table);
		if (cols === 0) return;
		const first = { row, col: this.editableColumns[0] ?? 0 };
		const last = { row, col: cols - 1 };
		if (additive && this.selection) {
			const band = rangeBetween(first, last);
			const inBand = band.every((cell) =>
				isSelected(this.selection, cell, this.hiddenRows),
			);
			// Ctrl-clicking a row that is already fully selected removes it
			// again, the way toggling a checkbox in a list works.
			const extras = inBand
				? this.selection.extras.filter((cell) => cell.row !== row)
				: [...this.selection.extras, ...band];
			this.selection = { ...this.selection, extras };
		} else {
			this.selection = { anchor: first, focus: last, extras: [] };
		}
		// The caret (focus) goes to the FIRST cell, not the last. The focus
		// cell is the one that scrolls into view, so parking it on the last
		// column yanked the grid sideways on every row click.
		this.focus = additive ? this.focus : first;
		this.paint();
	}

	/** Selects an entire column. Ctrl adds it to the current selection. */
	selectColumn(col: number, additive = false): void {
		const rows = this.visibleRows();
		if (rows === 0) return;
		let firstRow = -1;
		let lastRow = -1;
		for (let r = 0; r < rows; r++) {
			if (this.hiddenRows.has(r)) continue;
			if (firstRow === -1) firstRow = r;
			lastRow = r;
		}
		if (firstRow === -1) return;
		const first = { row: firstRow, col };
		const last = { row: lastRow, col };
		if (additive && this.selection) {
			const band = rangeBetween(first, last).filter(
				(cell) => !this.hiddenRows.has(cell.row),
			);
			const inBand = band.every((cell) =>
				isSelected(this.selection, cell, this.hiddenRows),
			);
			const extras = inBand
				? this.selection.extras.filter((cell) => cell.col !== col)
				: [...this.selection.extras, ...band];
			this.selection = { ...this.selection, extras };
		} else {
			this.selection = { anchor: first, focus: last, extras: [] };
		}
		// Mirror of selectRow: the caret sits on the first visible cell of the
		// column so selecting a column never scrolls the grid down to the last row.
		this.focus = additive ? this.focus : first;
		this.paint();
	}

	private runRowButton(row: number, col: number): void {
		const fileRow = this.table.fileRows?.[row] ?? row;
		this.commitPendingEdit();
		const index = this.table.fileRows?.indexOf(fileRow) ?? fileRow;
		const values = this.table.rows[index];
		const action = this.rowButtonActions.get(col);
		if (!values || !action) return;
		let updates: ReturnType<typeof action.evaluate>;
		try {
			updates = action.evaluate(values, Date.now()).filter(({ col, value }) => (values[col] ?? "") !== value);
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
			return;
		}
		if (!updates.length) return;
		const update = (table: CsvTable) => {
			const next = clone(table);
			for (const { col, value } of updates) setCellInPlace(next, index, col, value);
			return reindexRagged(next, next.headers.length);
		};
		if (this.baseTable) this.writeProjectedCells(update(this.table));
		else this.mutate(update);
		this.containerEl.focus({ preventScroll: true });
	}

	private duplicateRow(row: number): void {
		if (!this.table.rows[row]) return;
		if (this.baseTable) {
			const origin = this.sourceRow(row);
			if (origin) this.writeSourceRows([{ source: origin.source, update: table => duplicateRow(table, origin.row) }]);
			return;
		}
		this.mutate(table => duplicateRow(table, row), { row: row + 1, col: this.focus.col });
	}

	removeRow(): void {
		const rows = [...new Set(this.getSelectedCells().map(cell => cell.row))];
		if (rows.length === 0) return;
		if (this.baseTable) {
			const bySource = new Map<number, number[]>();
			for (const row of rows) {
				const origin = this.sourceRow(row);
				if (!origin) continue;
				const selected = bySource.get(origin.source) ?? [];
				selected.push(origin.row);
				bySource.set(origin.source, selected);
			}
			this.writeSourceRows([...bySource].map(([source, selected]) => ({
				source, update: table => deleteRows(table, selected),
			})));
			return;
		}
		this.mutate((t) => deleteRows(t, rows), this.focus);
	}

	private sourceRow(row: number) {
		return this.combinedRowOrigin?.(this.table.fileRows?.[row] ?? row);
	}

	private writeSourceRows(updates: { source: number; update: (table: CsvTable) => CsvTable }[]): void {
		const write = this.host.writeCombinedRows;
		if (updates.length && write) this.runSourceWrite(() => write(updates));
	}

	private runSourceWrite(write: () => Promise<void>): void {
		if (this.editor || this.combinedWrite) return;
		this.combinedWrite = write().catch((error: unknown) => {
			new Notice(error instanceof Error ? error.message : "Could not save the row changes.");
		}).then(() => this.host.onCombinedEditEnd?.(true)).finally(() => {
			this.combinedWrite = undefined;
		});
	}

	private writeProjectedCells(next: CsvTable, options?: { renameHeaders: boolean }): void {
		const before = this.table;
		const columnOrigin = this.combinedColumnOrigin;
		const newRows = Math.max(0, next.rows.length - before.rows.length);
		const bySource = new Map<number, { row: number; col: number; value: string }[]>();
		for (const [index, cells] of next.rows.entries()) {
			const prior = before.rows[index];
			const origin = this.sourceRow(index);
			const source = origin?.source ?? 0;
			for (const [col, value] of cells.entries()) {
				if (value === (prior?.[col] ?? "") && col < before.headers.length) continue;
				const updates = bySource.get(source) ?? [];
				updates.push({ row: origin?.row ?? index, col, value });
				bySource.set(source, updates);
			}
		}
		const changedHeaders = options?.renameHeaders
			? next.headers.flatMap((name, col) => name === before.headers[col] ? [] : [{ col, name }]) : [];
		const renames = new Map<number, { col: number; name: string }[]>();
		for (let source = 0; source <= this.extraTables.length; source++) {
			for (const { col, name } of changedHeaders) {
				const index = columnOrigin?.(source, col);
				if (index === undefined) continue;
				const changes = renames.get(source) ?? [];
				changes.push({ col: index, name });
				renames.set(source, changes);
			}
		}
		const sources = new Set([...bySource.keys(), ...renames.keys()]);
		if (newRows) sources.add(0);
		this.writeSourceRows([...sources].map(source => ({
			source,
			update: table => {
				let output = clone(table);
				for (const { col, name } of renames.get(source) ?? []) output = renameColumn(output, col, name);
				const addedCols = new Map<number, number>();
				const firstNewRow = output.rows.length;
				if (source === 0) {
					while (output.rows.length < firstNewRow + newRows) output = insertRow(output, output.rows.length);
				}
				for (const change of bySource.get(source) ?? []) {
					let col = columnOrigin?.(source, change.col) ?? addedCols.get(change.col);
					if (col === undefined) {
						col = output.headers.length;
						output = insertColumn(output, col, next.headers[change.col] ?? "");
						addedCols.set(change.col, col);
					}
					const row = source === 0 && change.row >= before.rows.length
						? firstNewRow + change.row - before.rows.length : change.row;
					while (output.rows.length <= row) output = insertRow(output, output.rows.length);
					setCellInPlace(output, row, col, change.value);
				}
				return reindexRagged(output, output.headers.length);
			},
		})));
	}

	addColumn(): void {
		if (this.baseTable) this.insertColumnAt(this.focus.col + 1);
		else this.mutate((t) => insertColumn(t, this.focus.col + 1, "New column"), this.focus);
	}

	/**
	 * Inserts a column at `at` and leaves focus on the new one, which is what
	 * the four insert items in the context menus share.
	 */
	private insertColumnAt(at: number): void {
		const clamped = Math.min(Math.max(at, 0), columnCount(this.table));
		if (this.baseTable) {
			const source = this.sourceRow(this.focus.row)?.source ?? 0;
			const columnOrigin = this.combinedColumnOrigin;
			const right = columnOrigin?.(source, clamped);
			const left = columnOrigin?.(source, clamped - 1);
			const names = new Set(this.table.headers.map(name => name.trim().toLowerCase()));
			let name = "New column";
			for (let index = 2; names.has(name.toLowerCase()); index++) name = `New column ${index}`;
			this.writeSourceRows([{ source, update: table => insertColumn(table, right ?? (left === undefined ? table.headers.length : left + 1), name) }]);
			return;
		}
		this.mutate((t) => insertColumn(t, clamped, "New column"), {
			row: this.focus.row,
			col: clamped,
		});
	}

	insertColumnLeft(col: number): void {
		this.focus = { ...this.focus, col };
		this.insertColumnAt(col);
	}

	insertColumnRight(col: number): void {
		this.focus = { ...this.focus, col };
		this.insertColumnAt(col + 1);
	}

	addRowAtEnd(): void {
		this.insertRowAt(this.table.rows.length);
	}

	addRowAtStart(): void {
		if (this.baseTable) {
			this.insertRowAt(0);
			return;
		}
		// A sorted view can display the first CSV record anywhere in the grid.
		this.insertRowAt(Math.max(0, this.table.fileRows?.indexOf(0) ?? 0));
	}

	private insertRowAt(at: number, origin?: CombinedRowOrigin): void {
		const update = (t: CsvTable) => {
			const index = Math.min(at, t.rows.length);
			const next = insertRow(t, index);
			const fill = (group: FilterGroup) => {
				if (group.mode !== "all") return;
				for (const item of group.items) {
					if ("items" in item) fill(item);
					else if (item.operator === "is" && item.column !== undefined && item.value !== undefined) {
						const col = viewColumn(t.headers, item.column);
						const value = resolveFilterValue(item.value, this.viewFilterSourcePath);
						if (col >= 0 && value !== undefined) setCellInPlace(next, index, col, value);
					}
				}
			};
			this.rowFilters.forEach(fill);
			return next;
		};
		if (this.baseTable) this.writeSourceRows([{ source: origin?.source ?? 0, update }]);
		else this.mutate(update, { row: at, col: this.focus.col });
	}

	addColumnAtEnd(): void {
		const at = columnCount(this.table);
		if (this.baseTable) { this.insertColumnAt(at); return; }
		this.mutate((t) => insertColumn(t, at, "New column"), { row: this.focus.row, col: at });
	}

	removeColumn(headerColumn?: number): void {
		const selected = new Set(this.getSelectedCells().map(cell => cell.col));
		const cols = headerColumn !== undefined && !selected.has(headerColumn) ? [headerColumn] : [...selected];
		if (cols.length === 0) return;
		if (this.baseTable) {
			this.updateSourceColumns(cols, (table, columns) => deleteColumns(table, columns));
			return;
		}
		this.mutate((t) => deleteColumns(t, cols), this.focus);
	}

	private updateSourceColumns(columns: number[], update: (table: CsvTable, mapped: number[]) => CsvTable): void {
		const updates: { source: number; update: (table: CsvTable) => CsvTable }[] = [];
		for (let source = 0; source <= this.extraTables.length; source++) {
			const mapped = columns.flatMap(col => {
				const index = this.combinedColumnOrigin?.(source, col);
				return index === undefined ? [] : [index];
			});
			if (mapped.length) updates.push({ source, update: table => update(table, mapped) });
		}
		this.writeSourceRows(updates);
	}

	moveRowUp(): void {
		if (this.hasViewOrder() || this.hiddenRows.has(this.focus.row) || this.hiddenRows.has(this.focus.row - 1)) return;
		if (this.baseTable) { this.moveCombinedRow(-1); return; }
		this.mutate((t) => moveRow(t, this.focus.row, this.focus.row - 1), this.focus);
	}

	moveRowDown(): void {
		if (this.hasViewOrder() || this.hiddenRows.has(this.focus.row) || this.hiddenRows.has(this.focus.row + 1)) return;
		if (this.baseTable) { this.moveCombinedRow(1); return; }
		this.mutate((t) => moveRow(t, this.focus.row, this.focus.row + 1), this.focus);
	}

	private moveCombinedRow(offset: number): void {
		const from = this.sourceRow(this.focus.row);
		const to = this.sourceRow(this.focus.row + offset);
		if (from && to && from.source === to.source) {
			this.writeSourceRows([{ source: from.source, update: table => moveRow(table, from.row, to.row) }]);
		}
	}

	moveColumnLeft(): void {
		if (this.baseTable) { this.moveColumnLive(this.focus.col, this.focus.col - 1); return; }
		this.mutate((t) => moveColumn(t, this.focus.col, this.focus.col - 1), this.focus);
	}

	moveColumnRight(): void {
		if (this.baseTable) { this.moveColumnLive(this.focus.col, this.focus.col + 1); return; }
		this.mutate((t) => moveColumn(t, this.focus.col, this.focus.col + 1), this.focus);
	}

	editFocusedCell(): void {
		// After a click outside, the anchor is stale and no cell is selected,
		// so Enter must not silently start editing a cell the user dismissed.
		if (this.selection === null) {
			this.flashStatus("Select a cell first");
			return;
		}
		this.startEdit(this.focus.row, this.focus.col);
	}
}
