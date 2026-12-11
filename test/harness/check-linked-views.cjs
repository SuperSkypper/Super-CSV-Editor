
"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const app = window.__APP__;
	const { CsvEmbedComponent, CsvSaveQueue, CsvView, invalidateEmbedFile, parseCsv, stringifyCsv } = window.__GRID__;
	const csv = 'TITLE,START,PROJECT,TIME\nFirst,2026-12-02T10:00:00,[[Projects/Alpha|alias]],\nSecond,2026-12-03T12:00:00,[[Projects/Beta]],\nThird,2026-12-02T11:00:00,[[Projects/Alpha]],\n';
	const file = { path: "Logs.csv", name: "Logs.csv" };
	const table = parseCsv(csv, ",");
	const contextual = {
		name: "Project logs",
		filters: { mode: "all", items: [{ column: "PROJECT", operator: "links-to-note" }] },
		sorts: [{ column: "START", direction: "desc" }],
		columnOrder: [{ header: "START", occurrence: 1 }],
		hideEmptyColumns: true,
		limit: 1,
	};
	const day = {
		name: "Daily Notes",
		filters: { mode: "all", items: [{ column: "START", operator: "on-note-date" }] },
	};
	const byTitle = { name: "Games & Media", noteTitleSearch: true };
	const write = view => stringifyCsv({ ...table, savedViews: [{ name: "View", default: true }, view, day, byTitle] }, ",");
	let stored = write(contextual);
	app.vault.read = async () => stored;
	app.vault.getAbstractFileByPath = path => path === file.path ? file : undefined;
	app.vault.modify = async (_, text) => { stored = text; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const plugin = { app, saveView: grid => saves.save(grid), settings: { delimiter: "," }, untrackEmbed() {} };
	const mount = async (fragment, sourcePath) => {
		const element = document.body.createDiv();
		const component = new CsvEmbedComponent(element, plugin, file, { subpath: fragment, sourcePath });
		await component.loadFile();
		return { element, component };
	};
	const titles = element => Array.from(element.querySelectorAll('tr[data-row]:not(.is-filtered-out) td[data-col="0"]'), cell => cell.textContent);
	const alpha = await mount("#Project logs", "Projects/Alpha.md");
	const beta = await mount("#Project%20logs", "Projects/Beta.md");
	const daily = await mount("#Daily Notes", "Days/2026-12-02.md");
	const title = await mount("#Games & Media", "Projects/Beta.md");
	const original = await mount("#Original", "Projects/Alpha.md");
	const unknown = await mount("#search=Alpha", "Projects/Alpha.md");
	const legacyRejected = unknown.element.querySelector('[role="status"]')?.textContent
		&& !unknown.element.querySelector("table");
	const initial = [alpha, beta, daily, title, original].map(embed => titles(embed.element));
	const firstColumn = alpha.element.querySelector("th[data-col]").dataset.col;
	const emptyHidden = !alpha.element.querySelector('th[data-col="3"]');
	const standalone = new CsvView({ app }, plugin);
	await standalone.setState({ file: file.path, csvViewFragment: "Project logs", csvSourcePath: "Projects/Alpha.md" }, { history: false });
	const linked = titles(standalone.contentEl);
	await standalone.setState({ file: file.path, csvViewFragment: "Project logs", csvSourcePath: "Projects/Beta.md" }, { history: false });
	const switched = titles(standalone.contentEl);
	const state = standalone.getState();

	await standalone.setState({ file: file.path, csvViewFragment: "Games & Media", csvSourcePath: "Projects/Beta.md" }, { history: false });
	const filter = standalone.contentEl.querySelector(".super-csv-editor-filter-menu");
	const opened = new Promise(resolve => filter.addEventListener("toggle", resolve, { once: true }));
	filter.open = true;
	await opened;
	const current = filter.querySelectorAll(".super-csv-editor-filter-section")[1];
	const titleFilter = {
		count: current.querySelector(".super-csv-editor-filter-count").textContent,
		column: current.querySelector('[aria-label="Filter property"]').textContent,
		operator: current.querySelector('[aria-label="Filter operator"]').textContent,
		value: current.querySelector('[aria-label="Filter value"]').value,
	};
	const value = current.querySelector('[aria-label="Filter value"]');
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	value.value = "first";
	value.dispatchEvent(new Event("change", { bubbles: true }));
	await settle();
	const literalMatches = titles(standalone.contentEl);
	const savedAnyColumn = parseCsv(stored, ",").savedViews.find(view => view.name === "Games & Media").filters.items[0];
	value.select();
	current.querySelector('[aria-label="Insert this note’s title"]').click();
	await settle();
	const variableMatches = titles(standalone.contentEl);
	current.querySelector('[aria-label="Remove filter"]').click();
	await new Promise(resolve => setTimeout(resolve, 0));
	const titleFilterRemoved = titles(standalone.contentEl);
	const legacyCleared = !parseCsv(stored, ",").savedViews.find(view => view.name === "Games & Media").noteTitleSearch;

	stored = write({ ...contextual, limit: 2 });
	invalidateEmbedFile(file);
	await alpha.component.reloadFromDisk();
	const changedLimit = titles(alpha.element);

	for (const entry of [alpha, beta, daily, title, original, unknown]) entry.component.onunload();
	await standalone.onClose();
	return { initial, legacyRejected, firstColumn, emptyHidden, linked, switched, state, titleFilter, literalMatches, savedAnyColumn, variableMatches, titleFilterRemoved, legacyCleared, changedLimit, rows: parseCsv(stored, ",").rows };
}).then(result => {
	assert.deepEqual(result.initial, [["Third"], ["Second"], ["First", "Third"], ["Second"], ["First", "Second", "Third"]]);
	assert.equal(result.legacyRejected, true);
	assert.equal(result.firstColumn, "1");
	assert.equal(result.emptyHidden, true);
	assert.deepEqual(result.linked, ["Third"]);
	assert.deepEqual(result.switched, ["Second"]);
	assert.equal(result.state.csvView, "Project logs");
	assert.equal(result.state.csvSourcePath, "Projects/Beta.md");
	assert.deepEqual(result.titleFilter, { count: "1", column: "Any column", operator: "Contains", value: "{{title}}" });
	assert.deepEqual(result.literalMatches, ["First"]);
	assert.deepEqual(result.savedAnyColumn, { anyColumn: true, operator: "contains", value: "first" });
	assert.deepEqual(result.variableMatches, ["Second"]);
	assert.deepEqual(result.titleFilterRemoved, ["First", "Second", "Third"]);
	assert.equal(result.legacyCleared, true);
	assert.deepEqual(result.changedLimit, ["Third", "First"]);
	assert.equal(result.rows.length, 3);
	console.log("Named links and editable embeds respect their note, view settings and file metadata.");
}).catch(error => { console.error(error); process.exitCode = 1; });
