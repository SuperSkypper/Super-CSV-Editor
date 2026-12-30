"use strict";
// Editing a cell with a long wikilink used to leave the rendered link behind
// and give it `overflow: visible`, so the value painted over the next column
// and mixed with its text. The editor also stayed cell-width (`width: 100%`
// defeats `field-sizing: content`), clipping the value while editing. This
// drives the real grid with the shipped CSS.
//
//   node test/harness/check-edit-overflow.cjs
const { withGrid } = require("./browser.cjs");

withGrid(() => {
	const link = "[[{170910-0000} 🔴 Gameplay = The Crew = Aleatoriedade 040 🎬STZ✅🗑️]]";
	const csv = `Project,Date\n${link},2017-09-10\n`;
	const hostEl = document.createElement("div");
	hostEl.style.width = "760px";
	hostEl.style.height = "200px";
	document.body.appendChild(hostEl);
	const grid = new window.__GRID__.GridController(hostEl, window.__APP__, {
		onChange() {},
		getSourcePath() { return "grid.csv"; },
		getViewData() { return ""; },
		getColumnWidthLimits: () => ({ autoFit: true, min: 20, max: 350 }),
	});
	grid.loadText(csv, ",", { showAddButtons: false });
	grid.mount();

	const cell = (row, col) => hostEl.querySelector(`td.super-csv-editor-cell[data-row="${row}"][data-col="${col}"]`);
	const editorOf = element => element.querySelector(".super-csv-editor-cell-editor");

	// Display mode: clipped, never overflowing visibly.
	const idleOverflow = getComputedStyle(cell(0, 0)).overflow;
	const displayed = !!cell(0, 0).querySelector("a.super-csv-editor-wikilink");
	const dateShown = cell(0, 1).textContent;

	// Editing: the rendered link is gone and the editor grows to fit the value.
	grid.startEdit(0, 0);
	const editing = cell(0, 0);
	const editingClass = editing.classList.contains("is-editing");
	const textarea = editorOf(editing);
	const renderedDuringEdit = !!editing.querySelector("a.super-csv-editor-wikilink");
	const cellWidth = editing.getBoundingClientRect().width;
	const editorWidth = textarea.getBoundingClientRect().width;
	const innerScroll = textarea.scrollWidth - textarea.clientWidth;

	// Escape cancels and restores the rendered content and the cell's clipping.
	textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
	const afterCancel = {
		classRemoved: !cell(0, 0).classList.contains("is-editing"),
		overflow: getComputedStyle(cell(0, 0)).overflow,
		rendered: !!cell(0, 0).querySelector("a.super-csv-editor-wikilink"),
		editorGone: !editorOf(cell(0, 0)),
	};

	// A committed change also clears `is-editing` and re-renders the cell.
	grid.startEdit(0, 0);
	const secondEditor = editorOf(cell(0, 0));
	secondEditor.value = "[[Other note]]";
	secondEditor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	const committed = cell(0, 0);
	const afterCommit = {
		classRemoved: !committed.classList.contains("is-editing"),
		cellText: committed.querySelector("a.super-csv-editor-wikilink")?.textContent,
		overflow: getComputedStyle(committed).overflow,
		tableValue: grid.getViewData().split("\n")[1]?.split(",")[0],
	};

	// An unchanged commit of a plain cell restores its formatted text too.
	grid.startEdit(0, 1);
	editorOf(cell(0, 1)).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
	const dateRestored = cell(0, 1).textContent;

	grid.dispose();
	return {
		checks: {
			idleOverflow,
			displayed,
			dateShown,
			editingClass,
			renderedDuringEdit,
			cellWidth,
			editorWidth,
			innerScroll,
			afterCancel,
			afterCommit,
			dateRestored,
		},
	};
}, { loadStyles: true }).then(({ checks }) => {
	const assert = require("node:assert/strict");
	assert.equal(checks.idleOverflow, "hidden");
	assert.equal(checks.displayed, true);
	assert.equal(checks.editingClass, true);
	assert.equal(checks.renderedDuringEdit, false, "rendered link must be removed while editing");
	assert.ok(checks.editorWidth > checks.cellWidth + 20, `editor ${checks.editorWidth} should grow past cell ${checks.cellWidth}`);
	assert.ok(checks.innerScroll <= 1, `editor should show the whole value without scrolling (extra ${checks.innerScroll}px)`);
	assert.deepEqual(checks.afterCancel, { classRemoved: true, overflow: "hidden", rendered: true, editorGone: true });
	assert.equal(checks.afterCommit.classRemoved, true);
	assert.equal(checks.afterCommit.cellText, "Other note");
	assert.equal(checks.afterCommit.overflow, "hidden");
	assert.equal(checks.afterCommit.tableValue, "[[Other note]]");
	assert.equal(checks.dateRestored, checks.dateShown);
	console.log("ok   editing a cell clears the rendered value, grows the editor, and restores clipping");
}).catch(error => {
	console.error("FAIL", error.message);
	process.exit(1);
});
