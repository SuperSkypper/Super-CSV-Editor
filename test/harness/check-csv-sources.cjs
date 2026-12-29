"use strict";
// CSV sources must survive closing and reopening the pane. Versions 0.0.15
// kept them in the workspace leaf state, so closing the tab dropped them and
// the second CSV vanished on reopen. They now live in the CSV footer with the
// view's other settings; this drives the real view twice to prove it.
//
//   node test/harness/check-csv-sources.cjs
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { CsvView, parseCsv } = window.__GRID__;
	const app = window.__APP__;
	const primary = { path: "Logs.csv", basename: "Logs", name: "Logs.csv" };
	const secondary = { path: "Notes/Extra.csv", basename: "Extra", name: "Extra.csv" };
	const stored = {
		[primary.path]: "Title,Start\nA,1\n",
		[secondary.path]: "Title,Start\nB,2\n",
	};
	app.vault.getFiles = () => [primary, secondary];
	app.vault.getFileByPath = path => (path in stored ? (path === primary.path ? primary : secondary) : null);
	app.vault.read = async file => stored[file.path];
	app.vault.modify = async (file, text) => { stored[file.path] = text; };
	app.vault.process = async (file, update) => {
		const next = update(stored[file.path]);
		stored[file.path] = next;
		return next;
	};
	const plugin = { settings: { delimiter: ",", autoFitColumns: false }, saveView: async () => true };
	const open = async () => {
		const view = new CsvView({ app }, plugin);
		view.file = primary;
		await view.onLoadFile(primary);
		await new Promise(resolve => setTimeout(resolve, 0));
		return view;
	};
	const openSources = async view => {
		const menu = view.contentEl.querySelector(".super-csv-editor-filter-menu");
		const toggled = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await toggled;
		return menu.querySelector(".super-csv-source-settings");
	};
	const sourceNames = section => Array.from(section.querySelectorAll(".super-csv-source-name"), el => el.textContent);
	const titles = view => Array.from(view.contentEl.querySelectorAll('tr[data-row] td[data-col="0"]'), el => el.textContent);
	const settle = () => new Promise(resolve => setTimeout(resolve, 20));
	const waitFor = async (test, label) => {
		for (let attempt = 0; attempt < 100; attempt++) {
			if (test()) return;
			await settle();
		}
		throw new Error("timed out waiting for " + label);
	};
	const savedViews = () => parseCsv(stored[primary.path], ",").savedViews ?? [];

	const first = await open();
	const section = await openSources(first);
	const before = sourceNames(section);
	section.querySelector('button[aria-label="Add CSV"]').click();
	const picker = window.__MODALS__.at(-1);
	picker.onChooseItem(picker.getItems().find(file => file.path === secondary.path));
	await waitFor(() => savedViews()[0]?.sources?.includes("Notes/Extra.csv"), "the source to be saved in the CSV footer");
	await waitFor(() => sourceNames(section).length === 2, "the source list to redraw");
	const afterAdd = sourceNames(section);
	const savedWithSource = savedViews()[0]?.sources?.includes("Notes/Extra.csv") === true;
	const combinedTitles = titles(first);
	await first.onClose();

	// Reopen with fresh state, exactly like closing the tab and opening the file again.
	const second = await open();
	await settle();
	const reopenedSection = await openSources(second);
	await settle();
	const afterReopen = sourceNames(reopenedSection);
	const reopenedTitles = titles(second);
	const checkbox = reopenedSection.querySelector('input[type="checkbox"]');
	const hiddenStore = parseCsv(stored[primary.path], ",").savedViews?.[0]?.hiddenSources;

	// Hiding the second source is a view setting too, so it must persist as well.
	const checkboxes = reopenedSection.querySelectorAll('input[type="checkbox"]');
	checkboxes[1].checked = false;
	checkboxes[1].dispatchEvent(new Event("change"));
	await waitFor(() => savedViews()[0]?.hiddenSources?.includes("Notes/Extra.csv"), "the hidden toggle to be saved");
	await waitFor(() => titles(second).length === 1, "the grid to drop the hidden rows");
	const hiddenStored = savedViews()[0]?.hiddenSources;
	const hiddenTitles = titles(second);
	await second.onClose();

	const third = await open();
	await settle();
	const thirdSection = await openSources(third);
	await settle();
	const thirdChecked = Array.from(thirdSection.querySelectorAll('input[type="checkbox"]'), el => el.checked);
	const thirdTitles = titles(third);
	await third.onClose();

	return {
		before,
		afterAdd,
		savedWithSource,
		combinedTitles,
		afterReopen,
		reopenedTitles,
		checkboxChecked: checkbox?.checked,
		hiddenStore,
		hiddenStored,
		hiddenTitles,
		thirdChecked,
		thirdTitles,
	};
}).then(result => {
	const assert = require("node:assert/strict");
	const { before, afterAdd, savedWithSource, combinedTitles, afterReopen, reopenedTitles, checkboxChecked, hiddenStored, hiddenTitles, thirdChecked, thirdTitles } = result;
	assert.deepEqual(before, ["Logs.csv"]);
	assert.deepEqual(afterAdd, ["Logs.csv", "Extra.csv"]);
	assert.equal(savedWithSource, true);
	assert.deepEqual(combinedTitles.sort(), ["A", "B"]);
	assert.deepEqual(afterReopen, ["Logs.csv", "Extra.csv"]);
	assert.equal(checkboxChecked, true);
	assert.deepEqual(reopenedTitles.sort(), ["A", "B"]);
	assert.deepEqual(hiddenStored, ["Notes/Extra.csv"]);
	assert.deepEqual(hiddenTitles, ["A"]);
	assert.deepEqual(thirdChecked, [true, false]);
	assert.deepEqual(thirdTitles, ["A"]);
	console.log("ok   CSV sources persist across closing and reopening the pane");
}).catch(error => {
	console.error("FAIL", error.message);
	process.exit(1);
});
