"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(() => {
	const header = "TYPE,TITLE,PLAT,PROJECT & MEDIA,NOTE";
	const matches = ["creation,Thumb (AF),,Cut,", "creation,Edit (DR),,Cut,"];
	const other = "creation,A much longer title from a different project,,Stream,";
	const make = (rows, query, limit = null) => {
		const container = document.body.createDiv("super-csv-editor-embed");
		const grid = new window.__GRID__.GridController(container, window.__APP__, {
			onChange() {}, getSourcePath() { return "Logs Archive.csv"; },
			getColumnWidthLimits() { return { autoFit: true, min: 20, max: 350 }; },
		});
		grid.loadText([header, ...rows].join("\n"), ",", {
			showStatus: false,
			view: { selected: {
				name: "Logs",
				limit: limit ?? undefined,
				hiddenColumns: ["TYPE", "PLAT", "PROJECT & MEDIA", "NOTE"].map(header => ({ header, occurrence: 1 })),
			} },
		});
		grid.setFilter(query);
		return {
			grid,
			width: () => parseFloat(container.querySelector("col[data-col='1']").style.width),
			renderedWidth: () => container.querySelector("th[data-col='1']").getBoundingClientRect().width,
		};
	};
	const result = make([...matches, other], "Cut");
	const filtered = result.width();
	const renderedFiltered = result.renderedWidth();
	const expected = make(matches, "").width();
	const limited = make([...matches, other], "", 2).width();
	result.grid.setFilter("");
	const all = result.width();
	const renderedAll = result.renderedWidth();
	result.grid.setFilter("Cut");
	return { expected, filtered, limited, all, renderedAll, renderedFiltered, refiltered: result.width() };
}, { loadStyles: true }).then(({ expected, filtered, limited, all, renderedAll, renderedFiltered, refiltered }) => {
	assert.ok(filtered > 0 && all > filtered);
	assert.ok(renderedFiltered > 0 && renderedAll > renderedFiltered);
	assert.equal(filtered, expected);
	assert.equal(limited, expected);
	assert.equal(refiltered, expected);
	console.log("TITLE rendered width in pixels:", { renderedFiltered, renderedAll });
}).catch(error => { console.error(error); process.exitCode = 1; });
