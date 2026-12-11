"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { grid, el } = window.__mk("NOW,TITLE,START,END\n,Open,2026-12-01T10:00:00,,\n,Closed,2026-12-01T09:00:00,2026-12-01T09:12:00,\n");
	const readClock = Date.now;
	let now = Date.parse("2026-12-01T10:51:00");
	Date.now = () => now;
	try {
		grid.setSavedView({ name: "Now" });
		const evaluate = grid.columnFormulas.get(0);
		let closedEvaluations = 0;
		grid.columnFormulas.set(0, (row, clock) => {
			if (row[1] === "Closed") closedEvaluations++;
			return evaluate(row, clock);
		});
		const open = el.querySelector('td[data-col="0"][data-row="0"]');
		const scrollWidth = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth").get;
		let measurements = 0;
		Object.defineProperty(open, "scrollWidth", { get() { measurements++; return scrollWidth.call(this); } });
		await new Promise(resolve => setTimeout(resolve, 1150));
		const unchangedMeasurements = measurements;
		now += 60000;
		await new Promise(resolve => setTimeout(resolve, 1150));
		return { closedEvaluations, unchangedMeasurements, text: open.textContent };
	} finally {
		Date.now = readClock;
		grid.dispose();
	}
}).then(result => {
	assert.deepEqual(result, { closedEvaluations: 0, unchangedMeasurements: 0, text: "00h 52m" });
}).catch(error => {
	console.error(error);
	process.exitCode = 1;
});
