import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { embedQuery, parseEmbedFilter, parseRowLimit } from "./embedParams.ts";

/**
 * `![[file.csv|5]]` reaches the plugin as an ALIAS, not as a parameter:
 * Obsidian splits the linktext on the first `|` ({href, title, isAlias}) and
 * renders the alias into the container's `alt` attribute. A note that embeds
 * its CSV with a readable alias must still render every row.
 */
describe("parseRowLimit", () => {
	it("returns null when there is no alias", () => {
		assert.equal(parseRowLimit(null), null);
		assert.equal(parseRowLimit(""), null);
		assert.equal(parseRowLimit("   "), null);
	});

	it("returns null when the alias is not a number", () => {
		assert.equal(parseRowLimit("Absurd Planet"), null);
		assert.equal(parseRowLimit("rows=5"), null);
	});

	it("reads a plain row count", () => {
		assert.equal(parseRowLimit("5"), 5);
		assert.equal(parseRowLimit("1"), 1);
		assert.equal(parseRowLimit("100"), 100);
	});

	it("tolerates surrounding whitespace", () => {
		assert.equal(parseRowLimit(" 5 "), 5);
	});

	it("ignores zero and negatives, which would hide everything", () => {
		assert.equal(parseRowLimit("0"), null);
		assert.equal(parseRowLimit("-3"), null);
	});

	it("ignores a fraction, which is not a row boundary", () => {
		assert.equal(parseRowLimit("2.5"), null);
	});
});

describe("embedQuery", () => {
	it("accepts empty and literal filters", () => {
		assert.equal(embedQuery(), "");
		assert.equal(embedQuery("#  Release notes  "), "Release notes");
	});

	it("expands the containing note title literally, including dots and replacement characters", () => {
		assert.equal(embedQuery("#{{title}} / {{title}}", "Projects/A.$&.md"), "A.$& / A.$&");
	});

	it("keeps an unresolved variable when there is no source path", () => {
		assert.equal(embedQuery("#{{title}}"), "{{title}}");
	});
});

describe("parseEmbedFilter", () => {
	it("keeps literal ampersands in searches and header names", () => {
		assert.deepEqual(parseEmbedFilter("#R&D&columnhide=PROJECT & MEDIA&columnhide=TYPE"), {
			filter: "R&D", hiddenColumns: ["PROJECT & MEDIA", "TYPE"],
		});
	});
	it("reads named searches in either order with repeated hide parameters", () => {
		for (const fragment of ["#search={{title}}&columnhide=TYPE", "#columnhide=TYPE&search={{title}}"]) {
			assert.deepEqual(parseEmbedFilter(fragment), { filter: "{{title}}", hiddenColumns: ["TYPE"] });
		}
		assert.deepEqual(parseEmbedFilter("#search=R&D&columnhide=PROJECT & MEDIA&columnhide=TYPE"),
			{ filter: "R&D", hiddenColumns: ["PROJECT & MEDIA", "TYPE"] });
	});
	it("supports braced header lists alongside searches and repeated options", () => {
		assert.deepEqual(parseEmbedFilter("#search={{title}}&columnhide={TYPE},{PLAT},{PROJECT & MEDIA},{NOTE}"),
			{ filter: "{{title}}", hiddenColumns: ["TYPE", "PLAT", "PROJECT & MEDIA", "NOTE"] });
		assert.deepEqual(parseEmbedFilter("#columnhide={A,B}, {A&search=B}&columnhide=C,D&search=R&D"),
			{ filter: "R&D", hiddenColumns: ["A,B", "A&search=B", "C,D"] });
	});
	it("accepts column hiding with or without a row query", () => {
		assert.deepEqual(parseEmbedFilter("#columnhide=TYPE"), { filter: "", hiddenColumns: ["TYPE"] });
		assert.deepEqual(parseEmbedFilter("#{{title}}&columnhide=TYPE"), { filter: "{{title}}", hiddenColumns: ["TYPE"] });
	});
});

describe("embed sorting", () => {
	it("combines both sort directions with search and hidden columns", () => {
		for (const [input, direction] of [["AZ", "asc"], ["ZA", "desc"]]) {
			assert.deepEqual(parseEmbedFilter(`#columnhide={TYPE}&sort=${input}{PROJECT & MEDIA}&search={{title}}`), {
				hiddenColumns: ["TYPE"], filter: "{{title}}", sort: { column: "PROJECT & MEDIA", direction },
			});
		}
	});
	it("ignores malformed sort values", () => {
		assert.deepEqual(parseEmbedFilter("#sort=AZ{}&search=log"), { hiddenColumns: [], filter: "log" });
	});
});
