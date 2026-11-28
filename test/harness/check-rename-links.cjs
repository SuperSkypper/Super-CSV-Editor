"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(() => {
	const { el, grid } = window.__mk("Project,Log\n[[Old]],Draft");
	grid.setFocus({ row: 0, col: 1 });
	grid.editFocusedCell();
	window.__editor(el).value = "Edited";
	window.__key(window.__editor(el), { key: "Enter", ctrlKey: true });
	grid.setFocus({ row: 0, col: 0 });
	grid.editFocusedCell();
	window.__editor(el).value = "[[Old]] in progress";
	grid.renameLinks(value => value.replaceAll("[[Old]]", "[[New]]"));
	const editor = window.__editor(el);
	const typing = editor.value;
	window.__key(editor, { key: "Enter", ctrlKey: true });
	const saved = grid.getViewData();
	grid.undo();
	grid.undo();
	const undone = grid.getViewData();
	grid.dispose();
	return { typing, saved, undone };
}).then(result => {
	assert.deepEqual(result, {
		typing: "[[New]] in progress",
		saved: "Project,Log\n[[New]] in progress,Edited",
		undone: "Project,Log\n[[New]],Draft",
	});
	console.log("Active draft, pending edits and undo history retained the renamed link.");
}).catch(error => { console.error(error); process.exitCode = 1; });
