import { columnCount, csvDataText, parseCsv, stringifyCsv, type CsvTable } from "./csv.ts";
import { setCell } from "./table.ts";

export interface CombinedRowOrigin {
	source: number;
	row: number;
}

export interface CombinedCellOrigin extends CombinedRowOrigin {
	col: number;
}

export function combineCsvTables(sources: readonly CsvTable[], hiddenSources: ReadonlySet<number> = new Set()): {
	table: CsvTable;
	rowOrigin: (row: number) => CombinedRowOrigin | undefined;
	columnOrigin: (source: number, col: number) => number | undefined;
	cellOrigin: (row: number, col: number) => CombinedCellOrigin | undefined;
} {
	const titles = new Map<string, string>();
	const columnsBySource = sources.map(source => {
		const columns = new Map<string, number>();
		const occurrences = new Map<string, number>();
		for (let col = 0; col < columnCount(source); col++) {
			const title = source.headers[col] ?? "";
			const name = title.trim().toLowerCase();
			const occurrence = occurrences.get(name) ?? 0;
			occurrences.set(name, occurrence + 1);
			const key = JSON.stringify([name, occurrence]);
			columns.set(key, col);
			if (!titles.has(key)) titles.set(key, title);
		}
		return columns;
	});
	const keys = [...titles.keys()];
	const origins = sources.flatMap((source, index) => hiddenSources.has(index) ? [] : source.rows.map((_, row) => ({
		source: index,
		row: source.fileRows?.[row] ?? row,
	})));
	return {
		table: {
			savedViews: sources[0]?.savedViews,
			headers: [...titles.values()],
			rows: sources.flatMap((source, index) => hiddenSources.has(index) ? [] : source.rows.map(row =>
				keys.map(key => row[columnsBySource[index]!.get(key) ?? -1] ?? ""))),
			raggedRows: [],
		},
		rowOrigin: row => origins[row],
		columnOrigin: (source, col) => {
			const key = keys[col];
			return key === undefined ? undefined : columnsBySource[source]?.get(key);
		},
		cellOrigin: (row, col) => {
			const origin = origins[row];
			const key = keys[col];
			if (!origin || key === undefined) return;
			const sourceCol = columnsBySource[origin.source]?.get(key);
			return sourceCol === undefined ? undefined : { ...origin, col: sourceCol };
		},
	};
}

export function editCombinedCsvCell(current: string, baseline: string, delimiter: string, row: number, col: number, value: string): string {
	return editCombinedCsv(current, baseline, delimiter, table => setCell(table, row, col, value));
}

export function editCombinedCsv(current: string, baseline: string, delimiter: string, update: (table: CsvTable) => CsvTable): string {
	const table = parseCsv(current, delimiter);
	if (current !== baseline && csvDataText(current, table) !== csvDataText(baseline, parseCsv(baseline, delimiter))) {
		throw new Error("This source changed. Refresh the view and try again.");
	}
	const next = update(table);
	return next === table ? current : stringifyCsv(next, delimiter);
}
