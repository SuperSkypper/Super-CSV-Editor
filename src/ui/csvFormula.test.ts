import assert from "node:assert/strict";
import { test } from "node:test";
import { compileCsvFormula, DEFAULT_NOW_FORMULA } from "./csvFormula.ts";

void test("Bases formula evaluates time elapsed from the START column", () => {
	const evaluate = compileCsvFormula(DEFAULT_NOW_FORMULA, ["START", "END"]);
	const now = Date.parse("2026-12-01T14:51:30Z");
	assert.deepEqual(evaluate(["2026-12-01T14:00:00Z", ""], now), { text: "00h 51m", running: true });
	assert.deepEqual(evaluate(["2026-12-01T13:00:00Z", "2026-12-01T14:05:00Z"], now), { text: "01h 05m", running: false });
	assert.deepEqual(evaluate(["", ""], now), { text: "00h 00m", running: false });
	assert.deepEqual(evaluate(["2026-11-25T12:00:00Z", "2026-11-29T16:03:00Z"], now), { text: "100h 03m", running: false });
});

void test("Bases column notation, arithmetic and list methods compose", () => {
	const evaluate = compileCsvFormula('if(note.Amount > 2, [1, 2, 3].filter(value > 1).map(value * note.Amount).reduce(acc + value, 0).toFixed(1), "small")', ["AMOUNT"]);
	assert.deepEqual(evaluate(["4"], 0), { text: "20.0", running: false });
	assert.equal(evaluate(["1"], 0).text, "small");
	assert.equal(compileCsvFormula('note["Etiqueta da nota"].trim().lower()', ["Etiqueta da nota"])(["  Texto  "], 0).text, "texto");
	assert.throws(() => compileCsvFormula('note["Missing"]', []), /Unknown column/);
	assert.throws(() => compileCsvFormula('now().constructor()', []), /Unsupported formula method/);
});

void test("Bases regular expressions support replacement groups, flags, matching and splitting", () => {
	const evaluate = (source: string) => compileCsvFormula(source, [], undefined, { throwOnError: true })([], 0).text;
	assert.equal(evaluate(String.raw`"John Smith".replace(/(\w+) (\w+)/, "$2, $1")`), "Smith, John");
	assert.equal(evaluate(String.raw`"a:b:c".replace(/:/g, "-")`), "a-b-c");
	assert.equal(evaluate(String.raw`"a:b:c".replace(/:/, "-")`), "a-b:c");
	assert.equal(evaluate(String.raw`/a[,b]/i.matches("A,")`), "true");
	assert.equal(evaluate(String.raw`"1, 2;3".split(/[,;]\s*/, 2).join("-")`), "1-2");
	assert.equal(evaluate("12 / 3 / 2"), "2");
});

void test("Bases dates distinguish minutes and calendar months", () => {
	const evaluate = (source: string) => compileCsvFormula(source, [], undefined, { throwOnError: true })([], 0).text;
	assert.equal(evaluate('(date("2024-01-31") + "1M").format("YYYY-MM-DD")'), "2024-02-29");
	assert.equal(evaluate('(date("2024-02-29") + duration("1 year")).format("YYYY-MM-DD")'), "2025-02-28");
	assert.equal(evaluate('(date("2024/01/31T10:00:00") + "1m").minute'), "1");
	assert.equal(evaluate('duration("1 hour").minutes'), "60");
});

void test("Bases object operations and links work with CSV values", () => {
	const evaluate = (source: string, row = ['{"nested":{"count":3},"extra":4}']) =>
		compileCsvFormula(source, ["DATA"], undefined, { throwOnError: true })(row, 0).text;
	assert.equal(evaluate('note.DATA["nested"].count'), "3");
	assert.equal(evaluate("note.DATA.keys().join(\"/\")"), "nested/extra");
	assert.equal(evaluate("note.DATA.isEmpty()", ["{}"]), "true");
	assert.equal(evaluate('link("[[Archive]]", "Read")'), "[[Archive|Read]]");
	assert.equal(evaluate('link("https://example.org", "Read")'), "[Read](https://example.org)");
});

void test("Bases formula references preserve value types and reject cycles", () => {
	const formulas = new Map([
		["total amount", { source: "note.Price * 2", column: 1 }],
		["padded", { source: 'formula["Total amount"].toFixed(2)' }],
	]);
	const evaluate = compileCsvFormula("formula.padded", ["PRICE", "TOTAL AMOUNT"], undefined, { formulas });
	assert.equal(evaluate(["4", ""], 0).text, "8.00");
	assert.equal(evaluate(["4", "9"], 0).text, "9.00");
	formulas.set("total amount", { source: "formula.padded" });
	assert.throws(() => compileCsvFormula("formula.padded", [], undefined, { formulas }), /Circular formula reference/);
});

void test("column is an alias for note and reads the same CSV row", () => {
	const headers = ["TITLE", "Date added", "column"];
	const row = ["  A title  ", "2025-12-31", "ordinary column"];
	const evaluate = (expression: string) => compileCsvFormula(expression, headers)(row, 0).text;
	assert.equal(evaluate('column["TITLE"].trim()'), evaluate('note["TITLE"].trim()'));
	assert.equal(evaluate('column["Date added"].year'), "2025");
	assert.equal(evaluate("column"), "ordinary column");
	assert.equal(compileCsvFormula("column[0]", headers)([row[0]!, row[1]!, '["existing"]'], 0).text, "existing");
	assert.throws(() => compileCsvFormula('column["Missing"]', headers), /Unknown column/);
});
