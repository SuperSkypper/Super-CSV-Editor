import { Notice, setIcon } from "obsidian";
import type { CsvTable } from "../parser/csv.ts";
import { viewColumn } from "../parser/savedViews.ts";
import { activeFilter, filterModes, filterOperators, NOTE_TITLE_VARIABLE, takesFilterValue, type FilterGroup, type FilterMode, type FilterOperator, type FilterRule } from "../parser/viewFilters.ts";
import { columnLabel, columnPresentation } from "./columnPresentation.ts";
import { mountOrderingPicker } from "./viewOrdering.ts";

const modeLabels: Record<FilterMode, string> = {
	all: "All the following are true",
	any: "Any of the following are true",
	none: "None of the following are true",
};

const operatorLabels: Record<FilterOperator, string> = {
	is: "Is",
	"is-not": "Is not",
	contains: "Contains",
	"not-contains": "Does not contain",
	"starts-with": "Starts with",
	"ends-with": "Ends with",
	empty: "Is empty",
	"not-empty": "Is not empty",
	greater: "Is greater than",
	less: "Is less than",
	"links-to-note": "Links to this note",
	"on-note-date": "Is on this note’s date",
	"contains-note-title": "Contains this note’s title",
};

type Scope = "all" | "current";

export function mountViewFilters(
	panel: HTMLElement,
	table: CsvTable,
	initial: Record<Scope, FilterGroup | undefined>,
	onChange: (scope: Scope, filter?: FilterGroup) => Promise<void>,
	columnIcon?: (col: number) => string,
): void {
	const scroll = panel.createDiv({ cls: "super-csv-editor-filter-scroll" });
	const picker = mountOrderingPicker(panel);
	scroll.addEventListener("scroll", () => picker.close());
	const anyColumn = { value: "any", label: "Any column", icon: "table" };
	const columns = [anyColumn, ...table.headers.flatMap((column, index) => viewColumn(table.headers, column) === index
		? [{ value: "column:" + column, label: columnLabel(column, index), icon: columnIcon?.(index) ?? columnPresentation(table.rows, index).icon }] : [])];
	const operatorOptions = filterOperators.filter(value => value !== "contains-note-title").map(value => ({ value, label: operatorLabels[value] }));
	const modeOptions = filterModes.map(value => ({ value, label: modeLabels[value] }));
	let pending = Promise.resolve();

	const action = (parent: HTMLElement, label: string, icon: string, handler: () => void, text = false) => {
		const button = parent.createEl("button", { cls: "clickable-icon super-csv-editor-search-button", attr: { type: "button", title: label, "aria-label": label } });
		setIcon(button, icon);
		if (text) button.createSpan({ text: label });
		button.addEventListener("click", handler);
		return button;
	};
	const select = (parent: HTMLElement, label: string, caption: string, icon?: string) => {
		const button = parent.createEl("button", { cls: "clickable-icon super-csv-editor-filter-select", attr: { type: "button", "aria-label": label, title: caption, "aria-expanded": "false" } });
		if (icon) setIcon(button.createSpan({ cls: "super-csv-editor-filter-glyph" }), icon);
		button.createSpan({ cls: "super-csv-editor-view-label", text: caption });
		setIcon(button.createSpan({ cls: "super-csv-editor-filter-chevron" }), "chevrons-up-down");
		return button;
	};

	for (const [scope, label] of [["all", "All views"], ["current", "This view"]] as const) {
		const draft = activeFilter(initial[scope] ?? { mode: "all", items: [] }) ?? { mode: "all", items: [] };
		let persisted = JSON.stringify(activeFilter(draft));
		const section = scroll.createEl("details", { cls: "super-csv-editor-filter-section" });
		section.open = true;
		const summary = section.createEl("summary");
		setIcon(summary.createSpan({ cls: "super-csv-editor-filter-disclosure" }), "chevron-right");
		summary.createSpan({ text: label });
		const count = summary.createSpan({ cls: "super-csv-editor-filter-count" });
		const body = section.createDiv();

		const refreshCount = () => {
			const length = activeFilter(draft)?.items.length ?? 0;
			count.hidden = length === 0;
			count.setText(String(length));
		};
		const save = () => {
			refreshCount();
			const filter = activeFilter(draft);
			const encoded = JSON.stringify(filter);
			pending = pending.then(async () => {
				if (persisted === encoded) return;
				await onChange(scope, filter);
				persisted = encoded;
			}).catch(error => { new Notice(error instanceof Error ? error.message : String(error)); });
		};
		const renderGroup = (parent: HTMLElement, group: FilterGroup, removeGroup?: () => void) => {
			const block = parent.createDiv({ cls: "super-csv-editor-filter-group" });
			const draw = (): void => {
				block.empty();
				const header = block.createDiv({ cls: "super-csv-editor-filter-group-header" });
				const mode = select(header, "Match mode", modeLabels[group.mode]);
				mode.addEventListener("click", () => picker.open(mode, modeOptions, group.mode, value => {
					group.mode = value as FilterMode;
					draw();
					block.querySelector<HTMLElement>('button[aria-label="Match mode"]')?.focus();
					save();
				}, "match mode"));
				if (removeGroup) action(header, "Remove filter group", "x", removeGroup);
				for (const [index, item] of group.items.entries()) {
					const remove = () => {
						picker.close();
						group.items.splice(index, 1);
						draw();
						save();
						block.querySelector<HTMLElement>(':scope > .super-csv-editor-filter-footer > button')?.focus();
					};
					const line = block.createDiv({ cls: "super-csv-editor-filter-line" });
					line.createSpan({ cls: "super-csv-editor-filter-join", text: index === 0 ? "where" : group.mode === "all" ? "and" : "or" });
					if ("items" in item) {
						renderGroup(line, item, remove);
						continue;
					}
					const controls = line.createDiv({ cls: "super-csv-editor-filter-rule" });
					const renderRule = (focus?: "property" | "operator" | "value") => {
						controls.empty();
						const allColumns = item.anyColumn === true;
						const selectedColumn = allColumns ? anyColumn.value : item.column === undefined ? undefined : "column:" + item.column;
						const column = columns.find(option => option.value === selectedColumn);
						const operator = operatorLabels[item.operator];
						const property = select(controls, "Filter property", column?.label ?? item.column ?? "Property", column?.icon);
						property.toggleClass("is-placeholder", selectedColumn === undefined);
						property.addEventListener("click", () => picker.open(property, columns, selectedColumn, value => {
							if (value === anyColumn.value) {
								delete item.column;
								item.anyColumn = true;
							} else {
								delete item.anyColumn;
								item.column = value.slice("column:".length);
							}
							renderRule(takesFilterValue(item.operator) ? "value" : "property");
							save();
						}, "property"));
						const condition = select(controls, "Filter operator", operator);
						condition.disabled = selectedColumn === undefined;
						condition.addEventListener("click", () => picker.open(condition, operatorOptions, item.operator, value => {
							item.operator = value as FilterOperator;
							renderRule("operator");
							save();
						}, "operator"));
						const valueField = controls.createDiv({ cls: "super-csv-editor-filter-value-field" });
						valueField.hidden = !takesFilterValue(item.operator);
						const value = valueField.createEl("input", { cls: "super-csv-editor-filter-value", attr: { type: "text", "aria-label": "Filter value", placeholder: "Value" }, value: item.value ?? "" });
						value.disabled = selectedColumn === undefined;
						const commitValue = () => { item.value = value.value; save(); };
						value.addEventListener("change", commitValue);
						value.addEventListener("keydown", event => { if (event.key === "Enter") value.blur(); });
						const variable = action(valueField, "Insert this note’s title", "variable", () => {
							const cursor = value.selectionStart ?? value.value.length;
							value.setRangeText(NOTE_TITLE_VARIABLE, cursor, value.selectionEnd ?? cursor, "end");
							commitValue();
							value.focus();
						});
						variable.disabled = value.disabled;
						action(controls, "Remove filter", "x", remove).addClass("super-csv-editor-filter-remove");
						if (focus) ({ property, operator: condition, value })[focus].focus({ preventScroll: true });
					};
					renderRule();
				}
				const footer = block.createDiv({ cls: "super-csv-editor-filter-footer" });
				const add = (item: FilterRule | FilterGroup, selector: string) => {
					group.items.push(item);
					draw();
					const last = block.querySelectorAll(":scope > .super-csv-editor-filter-line");
					last[last.length - 1]?.querySelector<HTMLButtonElement>(selector)?.focus();
				};
				action(footer, "Add filter", "plus", () => add({ operator: "is" }, '[aria-label="Filter property"]'), true);
				action(footer, "Add filter group", "plus", () => add({ mode: "all", items: [] }, '[aria-label="Match mode"]'), true);
			};
			draw();
		};
		renderGroup(body, draft);
		refreshCount();
	}
}
