import { renameButtonFormulaTargets } from "./buttonFormula.ts";
import { isButtonRules, renameButtonRules, type ButtonRules } from "./buttonRules.ts";
import { isFilterGroup, NOTE_TITLE_VARIABLE, type FilterGroup } from "./viewFilters.ts";

export interface ViewOrderRule {
	column: string;
	direction: "asc" | "desc";
}

export type ViewColumnType = "text" | "date" | "number";

export interface SavedCsvView {
	name: string;
	default?: boolean;
	hideRowNumbers?: boolean;
	hideEmptyColumns?: boolean;
	noteTitleSearch?: boolean;
	hiddenColumns?: ViewColumnReference[];
	hiddenColumnTitles?: ViewColumnReference[];
	columnOrder?: ViewColumnReference[];
	columnFormulas?: { column: ViewColumnReference; expression: string }[];
	columnButtons?: ViewColumnButton[];
	/** Definitions shared by every named view. Stored on the first footer view. */
	sharedVirtualColumns?: SharedVirtualColumn[];
	shownVirtualColumns?: ViewColumnReference[];
	columnTypes?: { column: ViewColumnReference; type: ViewColumnType }[];
	minColumnWidth?: number;
	maxColumnWidth?: number;
	limit?: number;
	filter?: { column: string; value: string };
	filters?: FilterGroup;
	/** The file-wide filter is stored on the first view in the footer. */
	allViewFilters?: FilterGroup;
	sort?: ViewOrderRule;
	sorts?: ViewOrderRule[];
	group?: string;
	groupDirection?: ViewOrderRule["direction"];
	/** Additional CSV files combined into this view, by vault path. */
	sources?: string[];
	/** Combined sources hidden in this view. An empty path hides the file's own rows. */
	hiddenSources?: string[];
	/** Sources of the built-in Original view, kept on the first footer view like allViewFilters. */
	originalSources?: string[];
	originalHiddenSources?: string[];
}

export interface ViewColumnReference {
	header: string;
	occurrence: number;
	virtual?: true;
}

export const viewButtonActions = { "finish-log": "Finish log", "set-columns": "Set columns", rules: "Run button actions", formula: "Run button formula" } as const;

export interface ButtonColumnUpdate {
	column: string;
	expression: string;
}

export type ButtonOptions = { emoji: string } & (
	{ action: "finish-log" } | { action: "set-columns"; updates: ButtonColumnUpdate[]; condition?: string } | { action: "rules"; rules: ButtonRules } | { action: "formula"; expression: string }
);
export type ViewColumnButton = { column: ViewColumnReference } & ButtonOptions;

export type VirtualColumnContents = { expression: string } | ButtonOptions;
export type SharedVirtualColumn = { column: ViewColumnReference } & VirtualColumnContents;

export function isButtonEmoji(value: string): boolean {
	return value.length <= 40 && /^(?:\p{Regional_Indicator}{2}|[#*\d]\uFE0F?\u20E3|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*)*)$/u.test(value);
}

export function viewColumns(headers: string[], count: number): ViewColumnReference[] {
	const occurrences = new Map<string, number>();
	return Array.from({ length: count }, (_, index) => {
		const header = headers[index] ?? "";
		const occurrence = (occurrences.get(header) ?? 0) + 1;
		occurrences.set(header, occurrence);
		return { header, occurrence };
	});
}

export function displayedViewColumns(headers: string[], count: number, view?: SavedCsvView): ViewColumnReference[] {
	const columns = viewColumns(headers, count);
	for (const { column } of view?.columnFormulas ?? []) {
		if (column.virtual) columns.push(column);
	}
	for (const { column } of view?.columnButtons ?? []) columns.push(column);
	return columns;
}

export function viewColumnKey(column: ViewColumnReference): string {
	return JSON.stringify(column.virtual ? [column.header, column.occurrence, true] : [column.header, column.occurrence]);
}

export function viewColumnTypes(headers: string[], count: number, view?: SavedCsvView): Map<number, ViewColumnType> {
	const result = new Map<number, ViewColumnType>();
	if (!view?.columnTypes?.length) return result;
	const types = new Map(view.columnTypes.map(rule => [viewColumnKey(rule.column), rule.type]));
	viewColumns(headers, count).forEach((reference, col) => {
		const type = types.get(viewColumnKey(reference));
		if (type) result.set(col, type);
	});
	return result;
}

/** A single header edit keeps view settings attached to the same columns. */
export function renameViewColumn(views: SavedCsvView[], before: string[], after: string[], count: number): SavedCsvView[] {
	let renamed = false;
	for (let index = 0; index < Math.max(before.length, after.length); index++) {
		if ((before[index] ?? "") === (after[index] ?? "")) continue;
		if (renamed) return views;
		renamed = true;
	}
	if (!renamed) return views;
	const previous = viewColumns(before, count);
	const next = viewColumns(after, count);
	const updated = new Map(previous.map((column, index) => [viewColumnKey(column), next[index]!]));
	const mapReference = (column: ViewColumnReference) => updated.get(viewColumnKey(column)) ?? column;
	const mapName = (name: string) => next[viewColumn(before, name)]?.header ?? name;
	const mapRule = <T extends { column: string }>(rule: T): T => ({ ...rule, column: mapName(rule.column) });
	const mapGroup = (group: FilterGroup): FilterGroup => ({ ...group, items: group.items.map(item =>
		"items" in item ? mapGroup(item) : item.column === undefined ? item : { ...item, column: mapName(item.column) }) });
	const mapButton = <T extends ButtonOptions>(button: T): T => button.action === "set-columns"
		? { ...button, updates: button.updates.map(mapRule) }
		: button.action === "rules" ? { ...button, rules: renameButtonRules(button.rules, mapName) }
		: button.action === "formula" ? { ...button, expression: renameButtonFormulaTargets(button.expression, mapName) } : button;
	return views.map(view => ({
		...view,
		hiddenColumns: view.hiddenColumns?.map(mapReference),
		hiddenColumnTitles: view.hiddenColumnTitles?.map(mapReference),
		columnOrder: view.columnOrder?.map(mapReference),
		columnFormulas: view.columnFormulas?.map(rule => ({ ...rule, column: mapReference(rule.column) })),
		columnButtons: view.columnButtons?.map(rule => ({ ...mapButton(rule), column: mapReference(rule.column) })),
		sharedVirtualColumns: view.sharedVirtualColumns?.map(rule => "action" in rule ? mapButton(rule) : rule),
		columnTypes: view.columnTypes?.map(rule => ({ ...rule, column: mapReference(rule.column) })),
		filter: view.filter && mapRule(view.filter),
		filters: view.filters && mapGroup(view.filters),
		allViewFilters: view.allViewFilters && mapGroup(view.allViewFilters),
		sort: view.sort && mapRule(view.sort),
		sorts: view.sorts?.map(mapRule),
		group: view.group === undefined ? undefined : mapName(view.group),
	}));
}

export function orderedViewColumnIndexes(columns: ViewColumnReference[], order: ViewColumnReference[] = []): number[] {
	const indexes = columns.map((_, index) => index);
	if (!order.length) return indexes;
	const ranks = new Map(order.map((column, index) => [viewColumnKey(column), index]));
	const rank = (index: number) => ranks.get(viewColumnKey(columns[index]!)) ?? ranks.size;
	return indexes.sort((a, b) => rank(a) - rank(b));
}

function isViewColumnReference(value: unknown): value is ViewColumnReference {
	return !!value && typeof value === "object" && "header" in value && typeof value.header === "string" &&
		"occurrence" in value && typeof value.occurrence === "number" && Number.isSafeInteger(value.occurrence) && value.occurrence > 0 &&
		(!("virtual" in value) || value.virtual === true);
}

export const VIEW_MARKER = "@super-csv-views:v1 ";
export const INITIAL_VIEW_NAME = "View";
export const ORIGINAL_VIEW_NAME = "Original";

export function csvViewFragment(subpath = ""): string {
	return subpath.replace(/^#/, "").trim();
}

export function findNamedView(views: SavedCsvView[], name: string): SavedCsvView | undefined {
	const find = (label: string) => views.find(view => view.name.toLowerCase() === label.toLowerCase());
	const exact = find(name);
	if (exact || !name.includes("%")) return exact;
	try {
		return find(decodeURIComponent(name));
	} catch {
		return undefined;
	}
}

export function availableViewName(views: SavedCsvView[], base: string): string {
	const names = new Set(views.map(view => view.name.toLowerCase()));
	let name = base;
	for (let number = 2; names.has(name.toLowerCase()); number++) name = `${base} ${number}`;
	return name;
}

export function configuredViews(stored: SavedCsvView[] = []): SavedCsvView[] {
	const hasDefault = stored.some(view => view.default);
	// Older files stored the built-in view's sort under a reserved name.
	const legacy = hasDefault ? undefined : stored.find(view => view.name === "All rows");
	const named = stored.filter(view => view !== legacy);
	const views = hasDefault ? named : [{ ...legacy, name: availableViewName(named, INITIAL_VIEW_NAME), default: true }, ...named];
	const shared = [...(stored.find(view => view.sharedVirtualColumns?.length)?.sharedVirtualColumns ?? [])];
	if (!views.some(view => view.columnButtons?.length || view.columnFormulas?.some(rule => rule.column.virtual))) {
		if (shared.length && !views[0]?.sharedVirtualColumns) {
			return views.map((view, index) => ({ ...view, sharedVirtualColumns: index === 0 ? shared : undefined }));
		}
		return views;
	}

	const definitionKey = (rule: SharedVirtualColumn) => JSON.stringify(!("action" in rule)
		? [viewColumnKey(rule.column), "formula", rule.expression] : [viewColumnKey(rule.column), rule.action, rule.emoji, rule.action === "set-columns" ? [rule.updates, rule.condition] : rule.action === "rules" ? rule.rules : rule.action === "formula" ? rule.expression : undefined]);
	const byDefinition = new Map(shared.map(rule => [definitionKey(rule), rule.column]));
	const migrated = views.map<SavedCsvView>(view => {
		const local = [
			...(view.columnFormulas ?? []).filter(rule => rule.column.virtual),
			...(view.columnButtons ?? []),
		];
		if (!local.length) return { ...view, sharedVirtualColumns: undefined };
		const hidden = new Set(view.hiddenColumns?.map(viewColumnKey));
		const shown = new Map(view.shownVirtualColumns?.map(column => [viewColumnKey(column), column]));
		const references = new Map<string, ViewColumnReference>();
		for (const rule of local) {
			const name = rule.column.header;
			const definition = definitionKey(rule);
			const match = byDefinition.get(definition);
			const column = match ?? { ...rule.column, header: availableViewName(shared.map(candidate => ({ name: candidate.column.header })), name) };
			if (!match) {
				shared.push({ ...rule, column });
				byDefinition.set(definition, column);
			}
			const key = viewColumnKey(rule.column);
			references.set(key, column);
			if (!hidden.has(key)) shown.set(viewColumnKey(column), column);
		}
		const mapReference = (column: ViewColumnReference) => references.get(viewColumnKey(column)) ?? column;
		return {
			...view,
			columnFormulas: view.columnFormulas?.filter(rule => !rule.column.virtual),
			columnButtons: undefined,
			sharedVirtualColumns: undefined,
			shownVirtualColumns: [...shown.values()],
			hiddenColumns: view.hiddenColumns?.filter(column => !column.virtual),
			hiddenColumnTitles: view.hiddenColumnTitles?.map(mapReference),
			columnOrder: view.columnOrder?.map(mapReference),
		};
	});
	migrated[0] = { ...migrated[0]!, sharedVirtualColumns: shared };
	return migrated;
}

export function viewWithSharedColumns(view: SavedCsvView, shared: SharedVirtualColumn[] = []): SavedCsvView {
	if (!shared.length) return view;
	const shown = new Set(view.shownVirtualColumns?.map(viewColumnKey));
	return {
		...view,
		columnFormulas: [...(view.columnFormulas ?? []), ...shared.flatMap(rule => "action" in rule ? [] : [rule])],
		columnButtons: shared.filter(rule => "action" in rule),
		hiddenColumns: [
			...(view.hiddenColumns ?? []),
			...shared.filter(rule => !shown.has(viewColumnKey(rule.column))).map(rule => rule.column),
		],
	};
}

export function savedViewFilter(view?: SavedCsvView): FilterGroup | undefined {
	const filter = view?.filters ?? (view?.filter && { mode: "all", items: [{ ...view.filter, operator: "is" }] });
	if (!view?.noteTitleSearch) return filter;
	const title: FilterGroup["items"][number] = { anyColumn: true, operator: "contains", value: NOTE_TITLE_VARIABLE };
	const rules = filter?.mode === "all" ? filter.items : filter ? [filter] : [];
	return { mode: "all", items: [title, ...rules] };
}

/** A stored source path, or the empty path that marks the file's own rows as hidden. */
function isSourcePath(value: unknown): value is string {
	return typeof value === "string" && value.length > 0 && /\.csv$/i.test(value);
}

function isHiddenSourcePath(value: unknown): value is string {
	return value === "" || isSourcePath(value);
}

/** Reads the CSV sources attached to one view; the built-in Original view keeps them on the first footer view. */
export function viewSourcePaths(views: readonly SavedCsvView[], name: string): { sources: string[]; hiddenSources: string[] } {
	const holder = name === "" ? views[0] : views.find(view => view.name === name);
	const sources = name === "" ? holder?.originalSources : holder?.sources;
	const hiddenSources = name === "" ? holder?.originalHiddenSources : holder?.hiddenSources;
	return { sources: [...(sources ?? [])], hiddenSources: [...(hiddenSources ?? [])] };
}

/** Attaches CSV sources to one view, replacing its previous list. */
export function setViewSourcePaths(views: SavedCsvView[], name: string, sources: readonly string[], hiddenSources: readonly string[]): void {
	const index = name === "" ? 0 : views.findIndex(view => view.name === name);
	const holder = views[index];
	if (!holder || (name === "" && views.length === 0)) throw new Error("This view changed elsewhere. Open its settings again.");
	const clean = (paths: readonly string[]) => {
		const unique = [...new Set(paths)];
		return unique.length ? unique : undefined;
	};
	views[index] = name === ""
		? { ...holder, originalSources: clean(sources), originalHiddenSources: clean(hiddenSources) }
		: { ...holder, sources: clean(sources), hiddenSources: clean(hiddenSources) };
}

function columnOption(value: unknown): value is { column: string } {
	return !!value && typeof value === "object" && "column" in value && typeof value.column === "string";
}

function isDirection(value: unknown): value is ViewOrderRule["direction"] {
	return value === "asc" || value === "desc";
}

function isOrderRule(value: unknown): value is ViewOrderRule {
	return columnOption(value) && "direction" in value && isDirection(value.direction);
}

export function viewSorts(view?: SavedCsvView): ViewOrderRule[] {
	return view?.sorts ?? (view?.sort ? [view.sort] : []);
}

export function viewGroups(view?: SavedCsvView): ViewOrderRule[] {
	return view?.group === undefined ? [] : [{ column: view.group, direction: view.groupDirection ?? "asc" }];
}

export function viewSortSettings(rules: ViewOrderRule[]): Pick<SavedCsvView, "sort" | "sorts"> {
	// Keep the first sort readable by versions that understand only one rule.
	return { sort: rules[0], sorts: rules.length > 1 ? rules : undefined };
}

export function viewGroupSettings(rules: ViewOrderRule[]): Pick<SavedCsvView, "group" | "groupDirection"> {
	return { group: rules[0]?.column, groupDirection: rules[0]?.direction === "desc" ? "desc" : undefined };
}

function isColumnButton(value: unknown): value is ViewColumnButton {
	return !!value && typeof value === "object" && "column" in value &&
		isViewColumnReference(value.column) && value.column.virtual === true &&
		"emoji" in value && typeof value.emoji === "string" && isButtonEmoji(value.emoji) &&
		"action" in value && (value.action === "finish-log" ||
			(value.action === "formula" && "expression" in value && typeof value.expression === "string" && value.expression.trim() !== "") ||
			(value.action === "rules" && "rules" in value && isButtonRules(value.rules)) ||
			(value.action === "set-columns" && "updates" in value && Array.isArray(value.updates) &&
				(!("condition" in value) || value.condition === undefined ||
					(typeof value.condition === "string" && value.condition.length <= 2048)) &&
				value.updates.length > 0 && value.updates.every((rule: unknown) =>
					columnOption(rule) && "expression" in rule && typeof rule.expression === "string" &&
					rule.expression.trim() !== "" && rule.expression.length <= 2048)));
}

function isColumnFormula(value: unknown): value is { column: ViewColumnReference; expression: string } {
	return !!value && typeof value === "object" && "column" in value &&
		isViewColumnReference(value.column) && !("action" in value) && "expression" in value &&
		typeof value.expression === "string" && value.expression.length <= 2048;
}

function isView(value: unknown): value is SavedCsvView {
	if (!value || typeof value !== "object") return false;
	const { name, default: isDefault, hideRowNumbers, hideEmptyColumns, noteTitleSearch, hiddenColumns, hiddenColumnTitles, columnOrder, columnFormulas, columnButtons, sharedVirtualColumns, shownVirtualColumns, columnTypes, minColumnWidth, maxColumnWidth, limit, filter, filters, allViewFilters, sort, sorts, group, groupDirection, sources, hiddenSources, originalSources, originalHiddenSources } = value as Record<string, unknown>;
	return typeof name === "string" && name.trim() !== "" &&
		(isDefault === undefined || typeof isDefault === "boolean") &&
		(hideRowNumbers === undefined || typeof hideRowNumbers === "boolean") &&
		(hideEmptyColumns === undefined || typeof hideEmptyColumns === "boolean") &&
		(noteTitleSearch === undefined || typeof noteTitleSearch === "boolean") &&
		(hiddenColumns === undefined || (Array.isArray(hiddenColumns) && hiddenColumns.every(isViewColumnReference))) &&
		(hiddenColumnTitles === undefined || (Array.isArray(hiddenColumnTitles) && hiddenColumnTitles.every(isViewColumnReference))) &&
		(columnOrder === undefined || (Array.isArray(columnOrder) && columnOrder.every(isViewColumnReference))) &&
		(columnFormulas === undefined || (Array.isArray(columnFormulas) && columnFormulas.every(isColumnFormula))) &&
		(columnButtons === undefined || (Array.isArray(columnButtons) && columnButtons.every(isColumnButton))) &&
		(sharedVirtualColumns === undefined || (Array.isArray(sharedVirtualColumns) && sharedVirtualColumns.every((rule: unknown) =>
			isColumnButton(rule) || (isColumnFormula(rule) && rule.column.virtual === true)))) &&
		(shownVirtualColumns === undefined || (Array.isArray(shownVirtualColumns) && shownVirtualColumns.every((column: unknown) =>
			isViewColumnReference(column) && column.virtual === true))) &&
		(columnTypes === undefined || (Array.isArray(columnTypes) && columnTypes.every((rule: unknown) => !!rule && typeof rule === "object" && "column" in rule && isViewColumnReference(rule.column) && "type" in rule && (rule.type === "text" || rule.type === "date" || rule.type === "number")))) &&
		(minColumnWidth === undefined || (typeof minColumnWidth === "number" && Number.isSafeInteger(minColumnWidth) && minColumnWidth >= 0)) &&
		(maxColumnWidth === undefined || (typeof maxColumnWidth === "number" && Number.isSafeInteger(maxColumnWidth) && maxColumnWidth >= 0)) &&
		(limit === undefined || (typeof limit === "number" && Number.isSafeInteger(limit) && limit > 0)) &&
		(filter === undefined || (columnOption(filter) && "value" in filter && typeof filter.value === "string")) &&
		(filters === undefined || isFilterGroup(filters)) && (allViewFilters === undefined || isFilterGroup(allViewFilters)) &&
		(sort === undefined || isOrderRule(sort)) &&
		(sorts === undefined || (Array.isArray(sorts) && sorts.every(isOrderRule))) &&
		(group === undefined || typeof group === "string") &&
		(groupDirection === undefined || isDirection(groupDirection)) &&
		(sources === undefined || (Array.isArray(sources) && sources.every(isSourcePath))) &&
		(hiddenSources === undefined || (Array.isArray(hiddenSources) && hiddenSources.every(isHiddenSourcePath))) &&
		(originalSources === undefined || (Array.isArray(originalSources) && originalSources.every(isSourcePath))) &&
		(originalHiddenSources === undefined || (Array.isArray(originalHiddenSources) && originalHiddenSources.every(isHiddenSourcePath)));
}

export function readSavedViews(row: string[] | undefined): SavedCsvView[] | undefined {
	const cell = row?.[row.length - 1];
	if (!cell?.startsWith(VIEW_MARKER) || /[\r\n]/.test(cell) || row?.slice(0, -1).some(Boolean)) return;
	try {
		const values: unknown = JSON.parse(cell.slice(VIEW_MARKER.length));
		if (!Array.isArray(values) || values.length === 0 || !values.every(isView)) return;
		if (values.filter(view => view.default).length > 1) return;
		if (new Set(values.map(view => view.name.toLowerCase())).size === values.length) return values;
	} catch {
		// A lookalike that fails validation is ordinary CSV data.
	}
	return undefined;
}

/** A missing or ambiguous header never falls back to a different column. */
export function viewColumn(headers: string[], name: string): number {
	const index = headers.indexOf(name);
	return index === headers.lastIndexOf(name) ? index : -1;
}
