import { sortColumnType, type SortColumnType } from "../parser/table.ts";
import { stripInvisible } from "./format.ts";

const icons = { date: "clock", number: "hash", text: "align-left" };
const columnsByRows = new WeakMap<readonly string[][], Map<number, { type: SortColumnType; icon: string }>>();

export function columnPresentation(rows: readonly string[][], col: number, explicitType?: SortColumnType): { type: SortColumnType; icon: string } {
	if (explicitType) return { type: explicitType, icon: icons[explicitType] };
	let columns = columnsByRows.get(rows);
	if (!columns) {
		columns = new Map();
		columnsByRows.set(rows, columns);
	}
	let column = columns.get(col);
	if (!column) {
		const type = sortColumnType(rows, col);
		column = { type, icon: icons[type] };
		columns.set(col, column);
	}
	return column;
}

export function columnLabel(header: string, index: number): string {
	return stripInvisible(header).trim() || `Column ${index + 1}`;
}
