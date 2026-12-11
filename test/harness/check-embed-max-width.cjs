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
		grid.loadText("TYPE,TITLE,Long column name containing several words\nmatch," + "Long title ".repeat(80) + ",2026-11-25", ",", {
			showStatus: false,
			view: { selected: { name: "Logs", hiddenColumns: [{ header: "TYPE", occurrence: 1 }] } },
		});
		grid.setFilter("match");
		for (maximum of [300, 100, 0]) {
			grid.refresh();
			const cell = host.querySelector("td[data-col='1']");
			const header = host.querySelector("th[data-col='2']");
			const label = document.createRange();
			label.selectNodeContents(header.querySelector(".super-csv-editor-column-heading-label"));
			const headerWidth = header.getBoundingClientRect().width;
			const labelWidth = label.getBoundingClientRect().width;
			const iconWidth = header.querySelector(".super-csv-editor-column-heading-icon").getBoundingClientRect().width;
			const gap = Number.parseFloat(getComputedStyle(header.querySelector(".super-csv-editor-column-heading")).columnGap);
			const scroll = host.querySelector(".super-csv-editor-scroll");
			results.push({
				paneWidth, maximum, headerWidth, labelWidth, iconWidth, gap, width: cell.getBoundingClientRect().width,
				scroller: scroll.clientWidth, content: scroll.scrollWidth,
			});
		}
		grid.dispose();
	}
	return results;
}, { loadStyles: true }).then(results => {
	console.table(results);
	for (const { maximum, width, paneWidth, scroller, content, headerWidth, labelWidth, iconWidth, gap } of results) {
		assert.ok(iconWidth > 0);
		assert.ok(headerWidth >= Math.min(maximum || Infinity, labelWidth + iconWidth + gap + 20));
		if (maximum) assert.ok(headerWidth <= maximum);
		if (maximum) assert.equal(width, maximum);
		else assert.ok(width > 300);
		if (maximum === 300 && paneWidth === 240) assert.ok(content > scroller && scroller <= paneWidth);
	}
}).catch(error => { console.error(error); process.exitCode = 1; });
