export const filterOperators = ["is", "is-not", "contains", "not-contains", "starts-with", "ends-with", "empty", "not-empty", "greater", "less", "links-to-note", "on-note-date", "contains-note-title"] as const;
export type FilterOperator = typeof filterOperators[number];
export const NOTE_TITLE_VARIABLE = "{{title}}";
export const filterModes = ["all", "any", "none"] as const;
export type FilterMode = typeof filterModes[number];

export interface FilterRule {
	column?: string;
	anyColumn?: true;
	operator: FilterOperator;
	value?: string;
}

export interface FilterGroup {
	mode: FilterMode;
	items: (FilterRule | FilterGroup)[];
}

export function takesFilterValue(operator: FilterOperator): boolean {
	return operator !== "empty" && operator !== "not-empty" && operator !== "links-to-note" && operator !== "on-note-date" && operator !== "contains-note-title";
}

export function normalizeFilterRule(rule: FilterRule): Omit<FilterRule, "operator"> & { operator: Exclude<FilterOperator, "contains-note-title"> } {
	if (rule.operator !== "contains-note-title") return { ...rule, operator: rule.operator };
	return {
		...(rule.column === undefined ? { anyColumn: true } : { column: rule.column }),
		operator: "contains",
		value: NOTE_TITLE_VARIABLE,
	};
}

export function activeFilter(group: FilterGroup): FilterGroup | undefined {
	const items: FilterGroup["items"] = [];
	for (const item of group.items) {
		if ("items" in item) {
			const nested = activeFilter(item);
			if (nested) items.push(nested);
		} else {
			const rule = normalizeFilterRule(item);
			if ((rule.column !== undefined || rule.anyColumn) && (!takesFilterValue(rule.operator) || rule.value !== undefined)) items.push({ ...rule });
		}
	}
	return items.length ? { mode: group.mode, items } : undefined;
}

export function isFilterGroup(group: unknown): group is FilterGroup {
	if (!group || typeof group !== "object" || !("mode" in group) || !filterModes.some(mode => mode === group.mode) || !("items" in group) || !Array.isArray(group.items)) return false;
	return group.items.every((item: unknown) => {
		if (!item || typeof item !== "object") return false;
		if ("items" in item) return isFilterGroup(item);
		const value = "value" in item ? item.value : undefined;
		const column = "column" in item ? item.column : undefined;
		const anyColumn = "anyColumn" in item ? item.anyColumn : undefined;
		if (anyColumn !== undefined && (anyColumn !== true || column !== undefined)) return false;
		return "operator" in item && (value === undefined || typeof value === "string") &&
			filterOperators.some(operator => operator === item.operator &&
				(typeof column === "string" || anyColumn === true || (operator === "contains-note-title" && column === undefined)) &&
				(!takesFilterValue(operator) || typeof value === "string"));
	});
}
