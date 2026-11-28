"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "TYPE,TITLE,PLAT,PROJECT & MEDIA,NOTE\r\n0,hidden,,,\r\n1,MY Project today,,,\r\n2,hidden,,,\r\n3,My Project,,,";
	const app = window.__APP__;
	app.vault.read = async () => csv;
	let saved;
	app.vault.modify = async (_, data) => { saved = data; };
	const plugin = {
		app, settings: { delimiter: ",", saveDelayMs: 0, embedShowStatusBar: false, embedShowAddButtons: false },
		untrackEmbed() {},
	};
	const file = { path: "Logs Archive.csv" };
	const container = document.body.createDiv();
	const embed = new window.__GRID__.CsvEmbedComponent(container, plugin, file, {
		sourcePath: "Projects/My Project.md", filter: "#search={{title}}&columnhide={TYPE},{PLAT},{PROJECT & MEDIA},{NOTE}", rowLimit: 1,
	});
	await embed.loadFile();
	const shown = () => Array.from(container.querySelectorAll("tr[data-row]:not(.is-filtered-out)"), el => el.dataset.row);
	const initial = shown();
	const hidden = !container.querySelector("th[data-col='0'], td[data-col='0']") && container.querySelectorAll("th[data-col]").length === 1;
	const cell = window.__cell(container, 1, 1);
	window.__click(cell);
	cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
	window.__editor(container).value = "done";
	window.__key(window.__editor(container), { key: "Enter" });
	await new Promise(resolve => setTimeout(resolve, 20));
	const after = shown();
	embed.onunload();
	return { initial, after, hidden, wholeFile: saved === csv.replace("MY Project today", "done") };
}).then(result => {
	assert.deepEqual(result, { initial: ["1"], after: ["3"], hidden: true, wholeFile: true });
	console.log("Filtered embed matched its host title, advanced the limit, and saved the complete CSV.");
}).catch(error => { console.error(error); process.exitCode = 1; });
