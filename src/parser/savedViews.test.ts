import assert from "node:assert/strict";
import { test } from "node:test";
import { csvDataText, parseCsv, preserveCsvViews, stringifyCsv, writeCsvViews } from "./csv.ts";
import { VIEW_MARKER, viewGroupSettings, viewGroups, viewSortSettings, viewSorts, type SavedCsvView } from "./savedViews.ts";
import { insertColumn, insertRow, setCell } from "./table.ts";

const pending: SavedCsvView = {
	name: 'Pending, "review"',
	filter: { column: "Status", value: "Pending" },
	sort: { column: "Task", direction: "desc" },
	group: "Status",
};

void test("view updates retain the CSV body exactly and add one final record", () => {
	for (const delimiter of [",", ";", "\t", "|"]) {
		for (const eol of ["\n", "\r\n"]) {
			for (const ending of ["", eol, eol + eol]) {
				const data = `Task${delimiter}Status${eol}"Keep these quotes"${delimiter}Pending${eol}short${ending}`;
				const text = writeCsvViews(data, parseCsv(data, delimiter), delimiter, [pending]);
				const table = parseCsv(text, delimiter);
				const original = parseCsv(data, delimiter);
				assert.deepEqual(table.savedViews, [pending]);
				assert.deepEqual(table.rows, original.rows);
				assert.deepEqual(table.rowWidths, original.rowWidths);
				assert.deepEqual(table.blankRows, original.blankRows);
				assert.equal(csvDataText(text, table), data);
				assert.equal(writeCsvViews(text, table, delimiter, []), data);
				assert.equal(text.split(/\r?\n/).at(ending ? -2 : -1)?.startsWith(`${delimiter}"${VIEW_MARKER}`), true);
			}
		}
	}
});

void test("row and column edits keep settings in the last cell and out of data rows", () => {
	const data = "Task,Status\nA,Pending\n";
	const text = writeCsvViews(data, parseCsv(data, ","), ",", [pending]);
	const table = insertColumn(insertRow(parseCsv(text, ","), 1), 2, "Notes");
	const updated = stringifyCsv(setCell(table, 1, 0, "B"), ",");
	assert.match(updated.split("\n").at(-2) ?? "", /^,,"@super-csv-views:v1 /);
	assert.deepEqual(parseCsv(updated, ",").rows, [["A", "Pending", ""], ["B", "", ""]]);
	assert.deepEqual(parseCsv(updated, ",").savedViews, [pending]);
});

void test("invalid or non-final metadata is visible as ordinary data", () => {
	const data = "Task,Status\nA,Pending\n";
	const text = writeCsvViews(data, parseCsv(data, ","), ",", [pending]);
	for (const input of [text + "B,Done\n", data + `,${VIEW_MARKER}broken`, text.replace(/"\n$/, "\n")]) {
		const table = parseCsv(input, ",");
		assert.equal(table.savedViews, undefined);
		assert.equal(table.rows[1]?.[1]?.startsWith(VIEW_MARKER), true);
	}
});

void test("cell edits preserve concurrently added or removed views", () => {
	const original = "Task,Status\nA,Pending";
	const withViews = writeCsvViews(original, parseCsv(original, ","), ",", [pending]);
	const dataEdit = "Task,Status\nA,Done";
	const merged = preserveCsvViews(withViews, dataEdit, ",");
	assert.deepEqual(parseCsv(merged, ",").savedViews, [pending]);
	assert.equal(csvDataText(merged, parseCsv(merged, ",")), dataEdit);
	assert.equal(preserveCsvViews(original, merged, ","), dataEdit);
});

void test("saving a renamed header updates view rules and ordered or hidden column references", () => {
	const data = "Task,Status\r\nA,Pending";
	const view: SavedCsvView = {
		...pending,
		hiddenColumns: [{ header: "Status", occurrence: 1 }],
		columnOrder: [{ header: "Status", occurrence: 1 }, { header: "Task", occurrence: 1 }],
		sorts: [{ column: "Task", direction: "desc" }, { column: "Status", direction: "asc" }],
	};
	const current = writeCsvViews(data, parseCsv(data, ","), ",", [view]);
	const renamed = "Task,Stage\r\nA,Pending";
	const saved = preserveCsvViews(current, renamed, ",");
	const table = parseCsv(saved, ",");
	assert.equal(csvDataText(saved, table), renamed);
	assert.deepEqual(table.savedViews, [{
		...view,
		filter: { column: "Stage", value: "Pending" },
		group: "Stage",
		hiddenColumns: [{ header: "Stage", occurrence: 1 }],
		columnOrder: [{ header: "Stage", occurrence: 1 }, { header: "Task", occurrence: 1 }],
		sorts: [{ column: "Task", direction: "desc" }, { column: "Stage", direction: "asc" }],
	}]);
	assert.equal(preserveCsvViews(saved, data, ","), current);
});

void test("additional sort rules and descending groups round-trip alongside legacy rules", () => {
	const text = "Task,Status\nA,Pending";
	const sorts = [{ column: "Status", direction: "asc" }, { column: "Task", direction: "desc" }] as const;
	const groups = [{ column: "Status", direction: "desc" }] as const;
	const view = { ...pending, ...viewSortSettings([...sorts]), ...viewGroupSettings([...groups]) };
	const output = writeCsvViews(text, parseCsv(text, ","), ",", [pending, { ...view, name: "Multi" }]);
	const [legacy, multi] = parseCsv(output, ",").savedViews ?? [];
	assert.deepEqual(viewSorts(legacy), [pending.sort]);
	assert.deepEqual(viewGroups(legacy), [{ column: "Status", direction: "asc" }]);
	assert.deepEqual(viewSorts(multi), sorts);
	assert.deepEqual(viewGroups(multi), groups);
	assert.deepEqual(multi?.sort, sorts[0]);
});
