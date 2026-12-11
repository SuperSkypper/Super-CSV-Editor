import { readSavedViews, renameViewColumn, VIEW_MARKER, type SavedCsvView } from "./savedViews.ts";

export interface CsvTable {
	savedViews?: SavedCsvView[];
	/** Original file positions while an editable embed presents a sorted table. */
	fileRows?: number[];
	headers: string[];
	quotedEmptyHeader?: true;
	rows: string[][];
	/** Row indexes (0-based, data rows only) that do not match the header width. */
	raggedRows: number[];
	/** Line terminator detected in the source, so saves do not rewrite every line. */
	eol?: string;
	/** Whether the source ended with a line terminator. */
	trailingNewline?: boolean;
	/**
	 * How many fields each data row had in the file it was parsed from.
	 *
	 * The grid works on rectangular rows, so `parseCsv` pads a short row with
	 * empty cells — but those cells are not data, they are the parser's padding,
	 * and writing them back out would append delimiters to a line the user never
	 * touched. Serialisation trims trailing padding back to `rowWidths[i]`, so
	 * opening and closing a file is byte-for-byte a no-op.
	 *
	 * Absent for tables built in memory (a new file, a pasted grid): those rows
	 * are genuinely rectangular and need no trimming.
	 */
	rowWidths?: number[];
	/**
	 * Data rows that were a physically empty line, i.e. a bare EOL with no
	 * fields at all. Kept as their own row so the blank line survives a
	 * round-trip instead of collapsing into a line of delimiters.
	 */
	blankRows?: number[];
}

/** Widest row in the table, so the grid never hides or drops cells. */
export function columnCount(table: CsvTable): number {
	let max = table.headers.length;
	for (const row of table.rows) {
		if (row.length > max) max = row.length;
	}
	return max;
}

export function parseCsv(text: string, delimiter: string): CsvTable {
	const eol = text.includes("\r\n") ? "\r\n" : "\n";
	const trailingNewline = text.endsWith("\n");
	const rows: string[][] = [];
	const emptyLines = new Set<number>();
	const field: string[] = [];
	let row: string[] = [];
	let rowStart = 0;
	let inQuotes = false;
	let i = 0;

	const endField = () => {
		row.push(field.join(""));
		field.length = 0;
	};
	const endRow = () => {
		if (i === rowStart) emptyLines.add(rows.length);
		endField();
		rows.push(row);
		row = [];
	};

	// Only the final line terminator is stripped. A blank line at the end of the
	// file ("a,b\n1,2\n\n") is real content — it is a row the user left there —
	// and slicing it off before parsing is what used to lose it.
	const source =
		text.endsWith("\n") && !(text.endsWith("\n\n") || text.endsWith("\r\n\r\n"))
			? text.slice(0, text.endsWith("\r\n") ? -2 : -1)
			: text;

	while (i < source.length) {
		const ch = source[i]!;

		if (inQuotes) {
			if (ch === '"') {
				if (source[i + 1] === '"') {
					field.push('"');
					i += 2;
					continue;
				}
				inQuotes = false;
				i += 1;
				continue;
			}
			field.push(ch);
			i += 1;
			continue;
		}

		if (ch === '"' && field.length === 0) {
			inQuotes = true;
			i += 1;
			continue;
		}

		if (ch === delimiter) {
			endField();
			i += 1;
			continue;
		}

		if (ch === "\r" || ch === "\n") {
			endRow();
			if (ch === "\r" && source[i + 1] === "\n") i += 2;
			else i += 1;
			rowStart = i;
			continue;
		}

		field.push(ch);
		i += 1;
	}

	if (i > rowStart) endRow();

	const [headers = [], ...dataRows] = rows;
	const savedViews = !inQuotes && rows.length > 1 ? readSavedViews(dataRows[dataRows.length - 1]) : undefined;
	if (savedViews) dataRows.pop();
	const raggedRows: number[] = [];
	const padded: string[][] = [];
	const rowWidths: number[] = [];
	const blankRows: number[] = [];
	for (let index = 0; index < dataRows.length; index++) {
		const dataRow = dataRows[index];
		if (!dataRow) continue;
		if (emptyLines.has(index + 1)) blankRows.push(index);
		rowWidths.push(dataRow.length);
		if (dataRow.length !== headers.length) {
			raggedRows.push(index);
			if (dataRow.length < headers.length) {
				const filler: string[] = new Array<string>(headers.length - dataRow.length).fill("");
				padded.push([...dataRow, ...filler]);
				continue;
			}
		}
		padded.push(dataRow);
	}

	return {
		...(savedViews && { savedViews }),
		...(headers.length === 1 && headers[0] === "" && !emptyLines.has(0) && { quotedEmptyHeader: true }),
		headers,
		rows: padded,
		raggedRows,
		eol,
		trailingNewline,
		rowWidths,
		blankRows,
	};
}

function needsQuotes(value: string, delimiter: string): boolean {
	return (
		value.includes(delimiter) ||
		value.includes('"') ||
		value.includes("\n") ||
		value.includes("\r")
	);
}

function renderRow(cells: string[], delimiter: string): string {
	return cells.map(cell => needsQuotes(cell, delimiter) ? `"${cell.replace(/"/g, '""')}"` : cell).join(delimiter);
}

function renderFooter(table: CsvTable, delimiter: string, views: SavedCsvView[]): string {
	const cells = Array<string>(Math.max(1, columnCount(table))).fill("");
	cells[cells.length - 1] = VIEW_MARKER + JSON.stringify(views);
	return renderRow(cells, delimiter);
}

/** Remove the recognized footer while retaining the original data bytes and EOF style. */
export function csvDataText(text: string, table: CsvTable): string {
	if (!table.savedViews) return text;
	const footer = text.replace(/(?:\r\n|\r|\n)$/, "");
	const end = Math.max(footer.lastIndexOf("\n"), footer.lastIndexOf("\r"));
	const data = text.slice(0, end + 1);
	return table.trailingNewline ? data : data.replace(/(?:\r\n|\r|\n)$/, "");
}

export function writeCsvViews(text: string, table: CsvTable, delimiter: string, views: SavedCsvView[]): string {
	const data = csvDataText(text, table);
	if (!views.length) return data;
	if (!table.headers.length) throw new Error("Add a column before saving a view.");
	const eol = table.eol ?? "\n";
	const output = data + (table.trailingNewline ? "" : eol) + renderFooter(table, delimiter, views) + (table.trailingNewline ? eol : "");
	const parsed = parseCsv(output, delimiter);
	if (!parsed.savedViews || csvDataText(output, parsed) !== data) throw new Error("Could not write view settings to this CSV.");
	return output;
}

/** Keep view changes made by other tabs when saving cell edits. */
export function preserveCsvViews(current: string, edited: string, delimiter: string): string {
	if (!current.includes(VIEW_MARKER) && !edited.includes(VIEW_MARKER)) return edited;
	const previous = parseCsv(current, delimiter);
	const table = parseCsv(edited, delimiter);
	let views = previous.savedViews;
	if (!views && !table.savedViews) return edited;
	const count = columnCount(previous);
	if (views && count === columnCount(table)) views = renameViewColumn(views, previous.headers, table.headers, count);
	return writeCsvViews(edited, table, delimiter, views ?? []);
}

export function stringifyCsv(
	table: CsvTable,
	delimiter: string,
): string {
	const eol = table.eol ?? "\n";
	const render = (cells: string[]): string => renderRow(cells, delimiter);

	const widths = table.rowWidths;
	const blanks = table.blankRows ? new Set(table.blankRows) : null;
	const body: string[] = [table.quotedEmptyHeader && table.headers.length === 1 && table.headers[0] === "" ? '""' : render(table.headers)];
	for (let index = 0; index < table.rows.length; index++) {
		const row = table.rows[index] ?? [];
		// A line that was blank in the file stays blank. Writing it as a join
		// of empty cells would produce ",,", turning one blank line into noise.
		if (blanks?.has(index)) {
			body.push("");
			continue;
		}
		// Trim only the padding `parseCsv` added. A row the user shortened by
		// hand keeps its trailing empty fields; a row the parser padded is
		// written back at the width it came in with.
		const original = widths?.[index];
		const cells =
			original !== undefined && original < row.length
				? row.slice(0, original)
				: row;
		// An empty one-cell record needs quotes to survive at end of file.
		body.push(cells.length === 1 && cells[0] === "" ? '""' : render(cells));
	}

	if (table.savedViews?.length) body.push(renderFooter(table, delimiter, table.savedViews));
	const text = body.join(eol);
	// A file that ended without a newline must not gain one: that would turn a
	// one-cell edit into a whole-file diff.
	return table.trailingNewline === false ? text : text + eol;
}
