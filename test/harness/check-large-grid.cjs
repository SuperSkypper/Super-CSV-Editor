"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	document.body.style.height = '500px';
	const lines = Array.from({ length: 9980 }, (_, i) => [i, "item-" + i, "category", 15, "active", "note"].join(","));
	const csv = ["id,name,type,qty,state,note", ...lines].join("\r\n");
	const start = performance.now();
	const { grid, el } = window.__mk(csv);
	const rows = () => el.querySelectorAll("tbody tr[data-row]").length;
	const initial = rows();
	el.getBoundingClientRect();
	const openMs = Math.round(performance.now() - start);
	const scroll = el.querySelector(".super-csv-editor-scroll");
	const settle = async () => {
		for (let n = 0; n < 5; n++) await new Promise(requestAnimationFrame);
	};
	scroll.scrollTop = Math.round(scroll.scrollHeight / 2);
	await settle();
	const middle = [...el.querySelectorAll("tr[data-row]")].some(tr => Math.abs(Number(tr.dataset.row) - 4990) < 100);
	const bounded = rows() < 500 && !window.__cell(el, 0, 0);
	scroll.scrollTop = scroll.scrollHeight;
	await settle();
	const last = !!window.__cell(el, 9979, 1);
	grid.setFocus({ row: 0, col: 0 });
	await settle();
	const first = window.__cell(el, 0, 0).getBoundingClientRect().top < scroll.getBoundingClientRect().bottom;
	grid.setFilter("item-9979", 1);
	const matched = rows();
	grid.setFocus({ row: 9979, col: 1 });
	grid.editFocusedCell();
	const editor = window.__editor(el);
	editor.value = "updated";
	window.__key(editor, { key: "Enter" });
	const after = rows();
	const saved = grid.getViewData() === csv.replace("item-9979", "updated");
	grid.undo();
	const restored = rows() === 1 && grid.getViewData() === csv;
	grid.dispose();
	return { openMs, boundedOpen: initial > 0 && initial < 500, middle, bounded, first, last, matched, after, saved, restored };
}, { loadStyles: true }).then(({ openMs, ...result }) => {
	assert.deepEqual(result, { boundedOpen: true, middle: true, bounded: true, first: true, last: true, matched: 1, after: 0, saved: true, restored: true });
	console.log("9980 rows, 6 columns, initial grid layout:", openMs, "ms");
}).catch(error => { console.error(error); process.exitCode = 1; });
