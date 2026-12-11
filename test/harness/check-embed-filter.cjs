"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "TYPE,TITLE,PLAT,PROJECT & MEDIA,NOTE,TIME\r\n0,hidden,,,\r\n1,MY Project today,,,,0\r\n2,hidden,,,\r\n3,My Project,,,later,";
	const { CsvSaveQueue, parseCsv, stringifyCsv } = window.__GRID__;
	const columns = names => names.map(header => ({ header, occurrence: 1 }));
	const savedViews = [
		{
			name: "Project", limit: 1, hideEmptyColumns: true,
			filters: { mode: "all", items: [{ anyColumn: true, operator: "contains", value: "{{title}}" }] },
			hiddenColumns: columns(["TYPE", "PLAT", "PROJECT & MEDIA"]),
			columnOrder: columns(["TIME", "TITLE"]),
		},
		{
			name: "Selected columns",
			hiddenColumns: columns(["TYPE", "PLAT", "NOTE"]),
			columnOrder: columns(["TIME", "TITLE", "PROJECT & MEDIA"]),
		},
	];
	const source = stringifyCsv({ ...parseCsv(csv, ","), savedViews }, ",");
	const app = window.__APP__;
	app.vault.read = async () => source;
	let saved;
	app.vault.modify = async (_, data) => { saved = data; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const plugin = {
		app, saveView: grid => saves.save(grid), settings: { delimiter: ",", embedShowStatusBar: false, embedShowAddButtons: false },
		untrackEmbed() {},
	};
	const file = { path: "Logs Archive.csv" };
	const container = document.body.createDiv();
	const embed = new window.__GRID__.CsvEmbedComponent(container, plugin, file, {
		sourcePath: "Projects/My Project.md", subpath: "#Project",
	});
	await embed.loadFile();
	const shown = () => Array.from(container.querySelectorAll("tr[data-row]:not(.is-filtered-out)"), el => el.dataset.row);
	const initial = shown();
	const hidden = !container.querySelector("th[data-col='0'], td[data-col='0']") && Array.from(container.querySelectorAll("th[data-col]"), el => el.dataset.col).join(",") === "5,1";
	const cell = window.__cell(container, 1, 1);
	window.__click(cell);
	cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	window.__editor(container).value = "done";
	window.__key(window.__editor(container), { key: "Enter" });
	await new Promise(resolve => setTimeout(resolve, 20));
	const after = shown();
	const updatedHeaders = Array.from(container.querySelectorAll("th[data-col]"), el => el.dataset.col).join(",");
	embed.onunload();
	const allowListContainer = document.body.createDiv();
	const allowListEmbed = new window.__GRID__.CsvEmbedComponent(allowListContainer, plugin, file, {
		subpath: "#Selected columns",
	});
	await allowListEmbed.loadFile();
	const allowedHeaders = Array.from(allowListContainer.querySelectorAll("th[data-col]"), el => el.dataset.col);
	const allowedCells = Array.from(allowListContainer.querySelectorAll("tr[data-row='1'] td[data-col]"), el => el.dataset.col);
	allowListEmbed.onunload();
	return { initial, after, hidden, updatedHeaders, allowedHeaders, allowedCells, wholeFile: saved === source.replace("MY Project today", "done") };
}).then(result => {
	assert.deepEqual(result, {
		initial: ["1"], after: ["3"], hidden: true, updatedHeaders: "1,4",
		allowedHeaders: ["5", "1", "3"], allowedCells: ["5", "1", "3"], wholeFile: true,
	});
	console.log("Filtered embed matched its host title, advanced the limit, and saved the complete CSV.");
}).catch(error => { console.error(error); process.exitCode = 1; });
