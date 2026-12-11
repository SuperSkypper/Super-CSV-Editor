import type { CsvTable } from "../parser/csv.ts";
import { viewColumn } from "../parser/savedViews.ts";
import { sortDateValue } from "../parser/table.ts";
import { normalizeFilterRule, type FilterGroup } from "../parser/viewFilters.ts";
import { splitWikilinks } from "./wikilinks.ts";
import { stripInvisible } from "./format.ts";

export interface ViewFilterContext {
	sourcePath: string;
	resolveLink?(target: string): string | undefined;
}

function comparablePath(path: string): string {
	return stripInvisible(path).trim().normalize("NFC").replace(/\\/g, "/").replace(/\.md$/i, "").toLowerCase();
}

function noteLinkFilter(context?: ViewFilterContext): (value: string) => boolean {
	if (!context?.sourcePath) return () => false;
	const sourcePath = comparablePath(context.sourcePath);
	const basename = sourcePath.split("/").at(-1);
	const checked = new Map<string, boolean>();
	const matches = (target: string): boolean => {
		const previous = checked.get(target);
		if (previous !== undefined) return previous;
		const normalized = comparablePath(target);
		const plausible = normalized === sourcePath || normalized.split("/").at(-1) === basename;
		const resolved = plausible ? context.resolveLink?.(target) : undefined;
		const result = plausible && (resolved ? comparablePath(resolved) === sourcePath : normalized === sourcePath || normalized === basename);
		checked.set(target, result);
		return result;
	};
	return value => splitWikilinks(value).some(segment => segment.kind === "link"
		? matches(segment.target)
		: segment.value.split(";").some(matches));
}

function noteDateFilter(context?: ViewFilterContext): (value: string) => boolean {
	const date = /^(\d{4}-\d{2}-\d{2})\.md$/i.exec(context?.sourcePath.split("/").at(-1) ?? "")?.[1];
	return value => date !== undefined && /^\d{4}-\d{2}-\d{2}(?=$|[T ])/i.exec(value.trim())?.[0] === date;
}

export function resolveFilterValue(value: string, sourcePath?: string): string | undefined {
	const title = sourcePath?.split("/").at(-1)?.replace(/\.[^.]+$/, "").trim();
	if (!title && /\{\{title\}\}/i.test(value)) return undefined;
	return title ? value.replace(/\{\{title\}\}/gi, () => title) : value;
}

export function compileRowFilter(headers: string[], group: FilterGroup, context?: ViewFilterContext, literalValues = false): (row: string[]) => boolean {
	const predicates = group.items.map(item => {
		if ("items" in item) return compileRowFilter(headers, item, context, literalValues);
		const rule = normalizeFilterRule(item);
		const col = rule.column === undefined ? -1 : viewColumn(headers, rule.column);
		const operator = rule.operator;
		const negate = operator === "is-not" || operator === "not-contains" || operator === "empty";
		const apply = (matches: (value: string) => boolean) => (row: string[]) => rule.anyColumn
			? row.some(matches) !== negate
			: col >= 0 && matches(row[col] ?? "") !== negate;
		if (operator === "links-to-note" || operator === "on-note-date") {
			return apply(operator === "links-to-note" ? noteLinkFilter(context) : noteDateFilter(context));
		}
		const resolved = literalValues ? rule.value ?? "" : resolveFilterValue(rule.value ?? "", context?.sourcePath);
		if (resolved === undefined) return () => false;
		const needle = resolved.trim().toLowerCase();
		const numeric = Number.isFinite(Number(needle));
		const comparisonValue = (value: string) => value === "" ? undefined : numeric ? Number(value) : sortDateValue(value.toUpperCase());
		const right = operator === "greater" || operator === "less" ? comparisonValue(needle) : undefined;
		return apply(raw => {
			const value = raw.trim().toLowerCase();
			switch (operator) {
				case "is":
				case "is-not": return value === needle;
				case "contains":
				case "not-contains": return value.includes(needle);
				case "starts-with": return value.startsWith(needle);
				case "ends-with": return value.endsWith(needle);
				case "empty":
				case "not-empty": return value !== "";
				case "greater":
				case "less": {
					if (right === undefined) return false;
					const left = comparisonValue(value);
					if (left === undefined || !Number.isFinite(left)) return false;
					return operator === "greater" ? left > right : left < right;
				}
			}
		});
	});
	if (!predicates.length) return () => true;
	if (group.mode === "all") return row => predicates.every(test => test(row));
	if (group.mode === "none") return row => !predicates.some(test => test(row));
	return row => predicates.some(test => test(row));
}

/**
 * The row indexes a search shows, in file order.
 *
 * A row is kept when ANY of its cells (or only the specified `column`, when
 * scoped) contains the query, matched case-insensitively the way the browser's
 * own find behaves. An empty (or whitespace-only) query matches every row, so
 * clearing the box brings the whole sheet back rather than leaving an empty grid.
 */
export function matchingRowIndexes(
	table: CsvTable,
	query: string,
	column?: number | null,
): number[] {
	const needle = query.trim().toLowerCase();
	const all = table.rows.map((_, index) => index);
	if (needle === "") return all;
	if (column !== undefined && column !== null) {
		return all.filter((index) =>
			(table.rows[index]?.[column] ?? "").toLowerCase().includes(needle),
		);
	}
	return all.filter((index) =>
		(table.rows[index] ?? []).some((value) => value.toLowerCase().includes(needle)),
	);
}
