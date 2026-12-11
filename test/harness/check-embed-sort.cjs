"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "TITLE,START\r\nKeep C,3\r\nOther,9\r\nKeep A,1\r\nKeep B,2\r\n\r\nshort";
	const { CsvSaveQueue, parseCsv, stringifyCsv } = window.__GRID__;
	const savedViews = ["asc", "desc"].map(direction => ({
		name: direction,
		limit: 2,
		filters: { mode: "all", items: [{ column: "TITLE", operator: "contains", value: "Keep" }] },
		sorts: [{ column: "START", direction }],
		hiddenColumns: [{ header: "START", occurrence: 1 }],
	}));
	const source = stringifyCsv({ ...parseCsv(csv, ","), savedViews }, ",");
	const app = window.__APP__;
	app.vault.read = async () => source;
	let saved;
	app.vault.modify = async (_, data) => { saved = data; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const plugin = { app, saveView: grid => saves.save(grid), settings: { delimiter: "," }, untrackEmbed() {} };
	const make = async direction => {
		const container = document.body.createDiv();
		const embed = new window.__GRID__.CsvEmbedComponent(container, plugin, { path: "Logs Archive.csv" }, {
			subpath: "#" + direction,
		});
		await embed.loadFile();
		return { embed, container };
	};
	const titles = container => [...container.querySelectorAll("tr[data-row]:not(.is-filtered-out) td[data-col='0']")].map(td => td.textContent);
	const first = await make("asc");
	const asc = titles(first.container);
	const numbers = [...first.container.querySelectorAll("tr[data-row]:not(.is-filtered-out) td.is-gutter-cell")].map(cell => cell.textContent);
	const cell = first.container.querySelector("tr[data-row]:not(.is-filtered-out) td[data-col='0']");
	window.__click(cell);
	cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	window.__editor(first.container).value = "Keep A edited";
	window.__key(window.__editor(first.container), { key: "Enter" });
	await new Promise(resolve => setTimeout(resolve, 25));
	first.embed.onunload();
	const second = await make("desc");
	const desc = titles(second.container);
	second.embed.onunload();
	return { asc, desc, numbers, preserved: saved === source.replace("Keep A", "Keep A edited") };
}).then(result => {
	assert.deepEqual(result, { numbers: ["1", "2"], asc: ["Keep A", "Keep B"], desc: ["Keep C", "Keep B"], preserved: true });
	console.log("Sorted embeds passed in both directions with search, hidden sort column, row limit and editing.");
}).catch(error => { console.error(error); process.exitCode = 1; });
