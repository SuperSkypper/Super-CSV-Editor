import { displayedViewColumns, viewColumnKey, type SavedCsvView } from "../parser/savedViews.ts";
import { DEFAULT_NOW_FORMULA, type FormulaDefinition } from "./csvFormula.ts";

export const FORMULA_ICON = "square-function";
export const BUTTON_ICON = "square-dot";

interface LogDates {
	start: number;
	end: number;
}

interface FinishLogColumns extends LogDates {
	time: number;
}

function uniqueLogColumn(headers: string[], name: string): number {
	const names = headers.map(header => header.trim().toLowerCase());
	const index = names.indexOf(name);
	return index === names.lastIndexOf(name) ? index : -1;
}

export function finishLogColumns(headers: string[]): FinishLogColumns | undefined {
	const start = uniqueLogColumn(headers, "start");
	const end = uniqueLogColumn(headers, "end");
	const time = uniqueLogColumn(headers, "time");
	return start >= 0 && end >= 0 && time >= 0 ? { start, end, time } : undefined;
}

export interface LogDurationColumns {
	start: number;
	end: number;
	now: number;
}

export function logDurationColumns(headers: string[]): LogDurationColumns | undefined {
	const start = uniqueLogColumn(headers, "start");
	const end = uniqueLogColumn(headers, "end");
	const now = uniqueLogColumn(headers, "now");
	return start >= 0 && end >= 0 && now >= 0 ? { start, end, now } : undefined;
}

export function formulaSources(headers: string[], count: number, view?: SavedCsvView): Map<number, string> {
	const formulas = new Map<number, string>();
	const duration = logDurationColumns(headers);
	if (duration) formulas.set(duration.now, DEFAULT_NOW_FORMULA);
	if (view?.columnFormulas?.length) {
		const indexes = new Map(displayedViewColumns(headers, count, view).map((column, index) => [viewColumnKey(column), index]));
		for (const rule of view.columnFormulas) {
			const col = indexes.get(viewColumnKey(rule.column));
			if (col !== undefined) formulas.set(col, rule.expression);
		}
	}
	return formulas;
}



export function namedFormulaSources(
	headers: string[],
	count: number,
	view?: SavedCsvView,
	sources = formulaSources(headers, count, view),
): Map<string, FormulaDefinition> {
	const definitions = new Map<string, FormulaDefinition>();
	const columns = displayedViewColumns(headers, count, view);
	for (const [col, source] of sources) {
		const reference = columns[col];
		if (!reference) continue;
		const name = reference.header.trim().toLowerCase();
		if (name) definitions.set(name, { source, column: reference.virtual ? undefined : col });
	}
	return definitions;
}
