import assert from "node:assert/strict";
import { test } from "node:test";
import { combineCsvTables, editCombinedCsv, editCombinedCsvCell } from "./combinedCsv.ts";
import { parseCsv, stringifyCsv } from "./csv.ts";
import { deleteRows, reorderRows } from "./table.ts";

void test("projects CSVs with reordered columns and different delimiters without modifying the sources", () => {
	const logs = "Title,Status\nDesktop,Done\n";
	const android = "status;Title;Date\r\nNew;Android;2026-12-27";
	const primary = parseCsv(logs, ",");
	const extra = parseCsv(android, ";");
	const { table, cellOrigin } = combineCsvTables([primary, extra]);
	assert.deepEqual(table.headers, ["Title", "Status", "Date"]);
	assert.deepEqual(table.rows, [["Desktop", "Done", ""], ["Android", "New", "2026-12-27"]]);
	assert.deepEqual(cellOrigin(1, 1), { source: 1, row: 0, col: 0 });
	assert.equal(cellOrigin(0, 2), undefined);
	table.rows[1]![0] = "Changed projection";
	assert.equal(stringifyCsv(primary, ","), logs);
	assert.equal(stringifyCsv(extra, ";"), android);
});

void test("deletes the original row after the combined view is sorted", () => {
	const primary = "Title,Status\nAlpha,New\n";
	const extra = "Status;Title\r\nNew;Bravo\r\nDone;Zulu";
	const { table, rowOrigin } = combineCsvTables([parseCsv(primary, ","), parseCsv(extra, ";")]);
	const sorted = reorderRows({ ...table, fileRows: [0, 1, 2] }, [2, 1, 0]);
	const origin = rowOrigin(sorted.fileRows![0]!)!;
	assert.deepEqual(origin, { source: 1, row: 1 });
	assert.equal(editCombinedCsv(extra, extra, ";", source => deleteRows(source, [origin.row])), "Status;Title\r\nNew;Bravo");
	assert.deepEqual(table.rows[0], ["Alpha", "New"]);
});

void test("hiding the primary CSV preserves headers and the extra row origin", () => {
	const primary = parseCsv("Title,Date\nDesktop,Today\n", ",");
	const extra = parseCsv("Status,Title\nNew,Android\n", ",");
	const projection = combineCsvTables([primary, extra], new Set([0]));
	assert.deepEqual(projection.table.headers, ["Title", "Date", "Status"]);
	assert.deepEqual(projection.table.rows, [["Android", "", "New"]]);
	assert.deepEqual(projection.cellOrigin(0, 0), { source: 1, row: 0, col: 1 });
	assert.deepEqual(combineCsvTables([primary, extra], new Set([0, 1])).table.rows, []);
});

void test("updates only the mapped source cell and rejects stale data", () => {
	const text = "Status;Title\r\nNew;Android";
	const primary = parseCsv("Title,Status\nA,New\nB,Done", ",");
	const reordered = { ...primary, rows: [primary.rows[1]!, primary.rows[0]!], fileRows: [1, 0] };
	const { cellOrigin } = combineCsvTables([reordered, parseCsv(text, ";")]);
	assert.deepEqual(cellOrigin(0, 1), { source: 0, row: 1, col: 1 });
	const origin = cellOrigin(2, 1)!;
	assert.equal(editCombinedCsvCell(text, text, ";", origin.row, origin.col, "Read"), "Status;Title\r\nRead;Android");
	assert.throws(() => editCombinedCsvCell(text.replace("Android", "Other"), text, ";", origin.row, origin.col, "Read"), /source changed/i);
});
