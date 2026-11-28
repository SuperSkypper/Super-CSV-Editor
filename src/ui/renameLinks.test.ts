import assert from "node:assert/strict";
import { it } from "node:test";
import { linkRename, retryRenameAccess, rewriteCsvLinks } from "./renameLinks.ts";

it("updates only wikilink destinations and retains extensions, aliases and subpaths", () => {
	const update = linkRename("Projects/Old.md", "Projects/New.md", []);
	const value = "Old ![[Old#Section|Old]] [[Old.md#^id]] [[Old extra]] [[Other|Old]]";
	assert.equal(update(value, "logs.csv"), "Old ![[New#Section|Old]] [[New.md#^id]] [[Old extra]] [[Other|Old]]");
});

it("uses source-relative paths and avoids redirecting ambiguous short names", () => {
	const update = linkRename("Projects/Old.md", "Archive/New.md", ["Other/Old.md", "Notes/New.md"]);
	assert.equal(update("[[Old]] [[../Projects/Old]] [[/Projects/Old.md]]", "Other/log.csv"),
		"[[Old]] [[Archive/New]] [[/Archive/New.md]]");
	assert.equal(update("[[Old]]", "Projects/log.csv"), "[[Archive/New]]");
	assert.equal(update("[[Old]]", "log.csv"), "[[Old]]");
});

it("keeps unrelated CSV bytes, multiline fields, ragged records and quoting", () => {
	const rename = linkRename("Old.md", "Project, New.md", []);
	const source = '"title",link\r\n"one\ntwo",[[Old]]\r\n\r\n"[[Old|Alias]]"\r\nOld,[[Oldish]],';
	const result = rewriteCsvLinks(source, ",", value => rename(value, "log.csv"));
	assert.equal(result, '"title",link\r\n"one\ntwo","[[Project, New]]"\r\n\r\n"[[Project, New|Alias]]"\r\nOld,[[Oldish]],');
});

it("handles quoted note names and pipe-delimited CSV without matching across fields", () => {
	const rename = linkRename('The "old".md', "New.md", []);
	const source = 'a|b\n1|"[[The ""old""|Alias]]"\n[[The |other]]';
	assert.equal(rewriteCsvLinks(source, "|", value => rename(value, "log.csv")),
		'a|b\n1|"[[New|Alias]]"\n[[The |other]]');
});

it("rechecks current contents after a transient open failure", async () => {
	let contents = "[[old]]";
	let attempts = 0;
	await retryRenameAccess(() => {
		if (++attempts === 1) return Promise.reject(new Error("UNKNOWN: unknown error, open"));
		contents = contents.replace("[[old]]", "[[new]]");
		return Promise.resolve();
	}, () => {
		contents += ",external edit";
		return Promise.resolve();
	});
	assert.equal(contents, "[[new]],external edit");
	assert.equal(attempts, 2);
});

it("reports persistent and non-transient errors", async () => {
	for (const [code, expected] of [["EBUSY", 4], ["EACCES", 1]] as const) {
		let attempts = 0;
		const error = Object.assign(new Error("open failed"), { code });
		await assert.rejects(retryRenameAccess(() => {
			attempts++;
			return Promise.reject(error);
		}, () => Promise.resolve()), error);
		assert.equal(attempts, expected);
	}
});
