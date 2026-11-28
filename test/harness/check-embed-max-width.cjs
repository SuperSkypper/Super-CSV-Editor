"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(() => {
	const results = [];
	for (const paneWidth of [900, 240]) {
		const pane = document.body.createDiv();
		pane.style.width = paneWidth + "px";
		const host = pane.createDiv("super-csv-editor-embed");
		let maximum = 300;
		const grid = new window.__GRID__.GridController(host, window.__APP__, {
			onChange() {}, getSourcePath() { return "Logs Archive.csv"; },
			getColumnWidthLimits() { return { autoFit: true, min: 20, max: maximum }; },
		});
		grid.loadText("TYPE,TITLE,START\nmatch," + "Long title ".repeat(80) + ",2026-11-25", ",", false, null, false, "match", ["TYPE"]);
		for (maximum of [300, 100, 0]) {
			grid.refresh();
			const cell = host.querySelector("td[data-col='1']");
			const scroll = host.querySelector(".super-csv-editor-scroll");
			results.push({
				paneWidth, maximum, width: cell.getBoundingClientRect().width,
				scroller: scroll.clientWidth, content: scroll.scrollWidth,
			});
		}
		grid.dispose();
	}
	return results;
}, { loadStyles: true }).then(results => {
	console.table(results);
	for (const { maximum, width, paneWidth, scroller, content } of results) {
		if (maximum) assert.equal(width, maximum);
		else assert.ok(width > 300);
		if (maximum === 300 && paneWidth === 240) assert.ok(content > scroller && scroller <= paneWidth);
	}
}).catch(error => { console.error(error); process.exitCode = 1; });
