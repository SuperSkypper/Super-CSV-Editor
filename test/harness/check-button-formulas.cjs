"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { CsvView, CsvSaveQueue, parseCsv, stringifyCsv } = window.__GRID__;
	const app = window.__APP__;
	const file = { path: "Buttons.csv", name: "Buttons.csv" };
	const initial = "TITLE,STATUS,COUNT\nalpha,draft,2\nbeta,pending,3\n";
	const column = { header: "Apply", occurrence: 1, virtual: true };
	let stored = stringifyCsv({ ...parseCsv(initial, ","), savedViews: [{
		name: "View", default: true,
		sharedVirtualColumns: [{ column, emoji: "✅", action: "set-columns", updates: [
			{ column: "STATUS", expression: 'note["TITLE"].upper()' },
			{ column: "COUNT", expression: 'if(note["STATUS"] == "draft", note["COUNT"] + 1, 0)' },
		] }],
		shownVirtualColumns: [column],
	}] }, ",");
	const legacy = stored;
	app.vault.read = async () => stored;
	app.vault.modify = async (_, csv) => { stored = csv; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const view = new CsvView({ app }, {
		settings: { delimiter: ",", autoFitColumns: true },
		requestSave: source => { void saves.save(source); },
		saveView: source => saves.save(source),
	});
	view.file = file;
	const read = () => parseCsv(stored, ",");
	const menu = () => view.contentEl.querySelector(".super-csv-editor-properties-menu");
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	const open = async () => {
		const opened = new Promise(resolve => menu().addEventListener("toggle", resolve, { once: true }));
		menu().open = true;
		await opened;
	};
	const header = () => view.contentEl.querySelector('th[data-col="3"]');
	const rowButton = () => view.contentEl.querySelector('tr[data-row="0"] .super-csv-editor-row-action');
	const context = node => {
		node.dispatchEvent(new MouseEvent("contextmenu", { button: 2, bubbles: true, cancelable: true }));
		return window.__MENUS__.at(-1).items;
	};
	const change = (node, value) => {
		node.value = value;
		node.dispatchEvent(new Event("change", { bubbles: true }));
	};
	const formulaField = () => menu().querySelector(".super-csv-editor-button-mode-panel:not([hidden]) textarea");
	const setUpdate = (existing, replacement) => {
		const field = formulaField();
		change(field, field.value.replace(existing, replacement));
	};

	try {
		await view.onLoadFile(file);
		await open();
		menu().querySelector('[aria-label="Edit column 4: Apply"]').click();
		setUpdate('note["TITLE"].upper()', "unsupported()");
		await settle();
		const badFormulaRejected = stored === legacy && menu().querySelector('[role="status"]').dataset.state === "error";
		setUpdate("unsupported()", 'note["TITLE"].upper()');
		await settle();
		const configured = read();
		const close = new Promise(resolve => menu().addEventListener("toggle", resolve, { once: true }));
		menu().open = false;
		await close;
		const headerOptions = context(header());
		const cellOptions = context(rowButton());
		const physicalHeader = () => view.contentEl.querySelector('th[data-col="0"]');
		const title = node => node.querySelector(".super-csv-editor-column-heading-label");
		headerOptions.find(item => item.title === "Hide title").action();
		await settle();
		const titleHidden = title(header()).hidden && !!rowButton() &&
			read().savedViews[0].hiddenColumnTitles[0].header === "Apply";
		context(header()).find(item => item.title === "Show title").action();
		await settle();
		const titleShown = !title(header()).hidden && !read().savedViews[0].hiddenColumnTitles;
		context(physicalHeader()).find(item => item.title === "Hide title").action();
		await settle();
		const physicalTitleHidden = title(physicalHeader()).hidden && read().headers[0] === "TITLE";
		context(physicalHeader()).find(item => item.title === "Show title").action();
		await settle();
		const opened = new Promise(resolve => menu().addEventListener("toggle", resolve, { once: true }));
		headerOptions.find(item => item.title === "Edit button").action();
		await opened;
		const editorOpened = formulaField().value.includes('note["TITLE"].upper()');
		rowButton().click();
		await saves.save(view);
		const afterClick = read();
		view.grid.undo();
		await saves.save(view);
		const afterUndo = read();
		setUpdate('if(note["STATUS"] == "draft", note["COUNT"] + 1, 0)', "1 / 0");
		await settle();
		rowButton().click();
		await saves.save(view);
		const failedClickIsAtomic = JSON.stringify(read().rows) === JSON.stringify(configured.rows);
		headerOptions.find(item => item.title === "Hide column").action();
		await settle();
		const hidden = !header();
		menu().querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu().querySelector('[aria-label="Show column 4: Apply"]').click();
		await settle();
		context(header()).find(item => item.title === "Delete column").action();
		await settle();
		const deleted = !header() && !read().savedViews?.[0]?.sharedVirtualColumns;
		return {
			badFormulaRejected, editorOpened, failedClickIsAtomic, hidden, deleted, titleHidden, titleShown, physicalTitleHidden,
			headerOptions: headerOptions.map(item => item.title), cellOptions: cellOptions.map(item => item.title),
			action: configured.savedViews[0].sharedVirtualColumns[0].action,
			rawRows: configured.rows, writtenRows: afterClick.rows, undoneRows: afterUndo.rows,
		};
	} finally {
		await view.onClose();
	}
}, { loadStyles: true }).then(result => {
	assert.deepEqual(result, {
		badFormulaRejected: true, editorOpened: true, failedClickIsAtomic: true, hidden: true, deleted: true,
		titleHidden: true, titleShown: true, physicalTitleHidden: true,
		headerOptions: ["Hide column", "Hide title", "Edit button", "Delete column"], cellOptions: ["Hide column", "Edit button"],
		action: "set-columns",
		rawRows: [["alpha", "draft", "2"], ["beta", "pending", "3"]],
		writtenRows: [["alpha", "ALPHA", "3"], ["beta", "pending", "3"]],
		undoneRows: [["alpha", "draft", "2"], ["beta", "pending", "3"]],
	});
	console.log("Button context menus and multi-column formulas update and undo only the clicked row.");
}).catch(error => { console.error(error); process.exitCode = 1; });
