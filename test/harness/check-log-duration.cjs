"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "NOW,TITLE,START,END,TIME\n,Open,2026-12-01T10:00:00,,\n,Closed,2026-12-01T09:00:00-03:00,2026-12-01T09:12:00-03:00,00h 12m\n,Missing,,,\n,Invalid,bad,,\nManual,Custom,2026-12-01T10:00:00,,\n";
	const { grid, el } = window.__mk(csv);
	const readClock = Date.now;
	let now = Date.parse("2026-12-01T10:51:00");
	Date.now = () => now;
	const shown = () => [...el.querySelectorAll('td[data-col="0"]')].map(cell => cell.textContent);
	try {
		const baseline = grid.getViewData();
		grid.setSavedView({ name: "Now" });
		const initial = shown();
		const timerStarted = grid.durationTimer !== null;
		now += 60000;
		await new Promise(resolve => setTimeout(resolve, 1200));
		const afterTick = shown();
		const rawIntact = grid.getViewData() === baseline && !grid.isDirty();
		window.__click(el.querySelector('td[data-row="0"][data-col="3"]'));
		grid.editFocusedCell();
		const editor = window.__editor(el);
		editor.value = "2026-12-01T11:04:00";
		window.__key(editor, { key: "Enter" });
		const afterEnd = shown();
		const timerStopped = grid.durationTimer === null;
		grid.setSavedView(undefined);
		const original = shown();
		const sizing = window.__mk("NOW,TITLE,START,END\n,Open,2026-12-01T10:00:00,,\n");
		const beforeSizing = now;
		const readWidth = () => parseFloat(sizing.el.querySelector('col[data-col="0"]').style.width);
		const fits = () => {
			const cell = sizing.el.querySelector('td[data-col="0"]');
			return cell.scrollWidth <= cell.clientWidth;
		};
		now = Date.parse("2026-12-01T10:00:00") + (99 * 60 + 59) * 60000;
		sizing.grid.setSavedView({ name: "Auto-fit" });
		const initialWidth = readWidth();
		const initiallyFits = fits();
		now += 60000;
		sizing.grid.refreshDurationCells();
		const growsToFit = readWidth() > initialWidth && fits();
		sizing.grid.setSavedView({ name: "Capped", maxColumnWidth: initialWidth });
		const respectsCap = readWidth() === initialWidth && !fits();
		sizing.grid.dispose();
		now = beforeSizing;
		const linked = window.__mk("TITLE\nAlpha\n");
		const virtual = header => ({ header, occurrence: 1, virtual: true });
		linked.grid.setSavedView({ name: "References", columnFormulas: [
			{ column: virtual("Clean title"), expression: 'column["TITLE"].upper()' },
			{ column: virtual("Link"), expression: 'link(note.TITLE, formula["Clean title"])' },
			{ column: virtual("Date"), expression: 'date("2025-12-31").format("[On] DD/MM/YYYY")' },
		] });
		const link = linked.el.querySelector('td[data-col="2"] a');
		const linkedFormulas = link?.textContent === "ALPHA" && link.dataset.target === "Alpha" &&
			linked.el.querySelector('td[data-col="3"]').textContent === "On 31/12/2025";
		linked.grid.dispose();

		const app = window.__APP__;
		const file = { path: "formula.csv", name: "formula.csv" };
		const { CsvView, parseCsv } = window.__GRID__;
		let stored = csv;
		app.vault.read = async () => stored;
		app.vault.modify = async (_, value) => { stored = value; };
		const open = async () => {
			const view = new CsvView({ app }, { settings: { delimiter: ",", autoFitColumns: true } });
			view.file = file;
			await view.onLoadFile(file);
			return view;
		};
		const view = await open();
		const menu = view.contentEl.querySelector(".super-csv-editor-properties-menu");
		const toggle = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await toggle;
		const headerIcon = view.contentEl.querySelector('th[data-col="0"] .super-csv-editor-column-heading-icon').getAttribute("data-icon");
		const propertiesIcon = menu.querySelector('[aria-label="Move column 1: NOW"]').getAttribute("data-icon");
		menu.querySelector('[aria-label="Edit column 1: NOW"]').click();
		const input = menu.querySelector("textarea");
		const prefilled = input.value.includes('note["Start"]') && input.value.includes(".seconds");
		const popup = menu.querySelector(".super-csv-editor-properties-popup");
		popup.style.width = "220px";
		const highlight = menu.querySelector(".super-csv-editor-formula-highlight");
		const originalFormula = input.value;
		const initialHeight = input.offsetHeight;
		const formulaFullyVisible = initialHeight > 100 && input.scrollHeight <= input.clientHeight + 1;
		const noResetFormula = ![...menu.querySelectorAll("button")].some(button => button.textContent === "Reset formula");
		const colors = ["function", "string", "value", "operator"].map(kind =>
			getComputedStyle(highlight.querySelector(".super-csv-editor-formula-" + kind)).color);
		const coloredTokens = new Set(colors).size === colors.length &&
			highlight.textContent === originalFormula + "\u200b" && highlight.getAttribute("aria-hidden") === "true";
		input.value = 'note["TITLE"] + "edited"';
		input.dispatchEvent(new Event("input", { bubbles: true }));
		const shrinksOnEdit = input.offsetHeight < initialHeight && highlight.textContent.includes('"edited"');
		input.value = Array(80).fill('note["TITLE"] +').join("\n") + '\n"end"';
		input.dispatchEvent(new Event("input", { bubbles: true }));
		const longFormulaPanelScrolls = popup.scrollHeight > popup.clientHeight && input.scrollHeight <= input.clientHeight + 1;
		const noSaveFormula = ![...menu.querySelectorAll("button")].some(button => button.textContent === "Save formula");
		const change = field => field.dispatchEvent(new Event("change", { bubbles: true }));
		const settle = () => new Promise(resolve => setTimeout(resolve, 0));
		input.value = 'unknownFunction("oops")';
		change(input);
		await settle();
		const rejectsInvalid = stored === csv && menu.querySelector('[role="status"]').textContent.includes("Unsupported formula function");
		input.value = 'if(note["Start"].isEmpty(), "", ((if(note.End.isEmpty(), now(), note.End) - date(note.Start)).seconds / 60).floor() + " min")';
		change(input);
		await settle();
		const expressionSaved = parseCsv(stored, ",").savedViews[0].columnFormulas[0].expression === input.value;
		const cellsUnchanged = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(csv, ",").rows);
		const button = (parent, label) => [...parent.querySelectorAll("button")].find(item => item.textContent === label);
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu.querySelector('[aria-label="Edit column 4: END"]').click();
		const inferredDate = menu.querySelector("select").value === "date";
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu.querySelector('[aria-label="Edit column 3: START"]').click();
		const ordinary = !menu.querySelector("textarea");
		const type = menu.querySelector("select");
		const options = [...type.options].map(option => option.textContent);
		type.value = "text";
		type.dispatchEvent(new Event("change"));
		await settle();
		const rawDate = view.contentEl.querySelector('td[data-col="2"]').textContent;
		const textIcon = view.contentEl.querySelector('th[data-col="2"] .super-csv-editor-column-heading-icon').getAttribute("data-icon");
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		button(menu, "Add formula").click();
		menu.querySelector('input[type="text"]').value = "Elapsed units";
		menu.querySelector("textarea").value = 'number("4") + 1';
		change(menu.querySelector("textarea"));
		await settle();
		const savedTable = parseCsv(stored, ",");
		const formulaMetadata = stored.startsWith(csv) &&
			savedTable.headers.length === 5 && savedTable.rows.every(row => row.length === 5) &&
			savedTable.savedViews[0].sharedVirtualColumns[0].column.virtual === true;
		const formulaCell = () => view.contentEl.querySelector('td[data-col="5"]');
		const newColumn = formulaCell().textContent === "5";
		const readOnly = formulaCell().getAttribute("aria-readonly") === "true" && !formulaCell().hasAttribute("data-row");
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu.querySelector('[aria-label="Show column 6: Elapsed units"]').click();
		await settle();
		const hidden = !formulaCell();
		menu.querySelector('[aria-label="Edit column 6: Elapsed units"]').click();
		const rename = menu.querySelector('input[type="text"]');
		rename.value = "Units";
		change(rename);
		await settle();
		const remainsHidden = !formulaCell();
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu.querySelector('[aria-label="Show column 6: Units"]').click();
		await settle();
		view.grid.setSavedView(undefined);
		const originalHasNoFormula = !formulaCell();
		const savedType = savedTable.savedViews[0].columnTypes[0].type;
		await view.onClose();
		const reopened = await open();
		const restored = reopened.contentEl.querySelector('td[data-col="0"]').textContent;
		const restoredFormula = reopened.contentEl.querySelector('td[data-col="5"]').textContent;
		const restoredName = reopened.contentEl.querySelector('th[data-col="5"]').textContent;
		const reopenedMenu = reopened.contentEl.querySelector(".super-csv-editor-properties-menu");
		const reopenedToggle = new Promise(resolve => reopenedMenu.addEventListener("toggle", resolve, { once: true }));
		reopenedMenu.open = true;
		await reopenedToggle;
		reopenedMenu.querySelector('[aria-label="Edit column 6: Units"]').click();
		const draft = reopenedMenu.querySelector("textarea");
		draft.value = "";
		change(draft);
		await settle();
		const blankKeepsFormula = reopened.contentEl.querySelector('td[data-col="5"]').textContent === "5";
		button(reopenedMenu, "Remove formula").click();
		await settle();
		const removed = !reopened.contentEl.querySelector('td[data-col="5"]') &&
			stored.startsWith(csv) && parseCsv(stored, ",").savedViews[0].columnFormulas.length === 1 &&
			!parseCsv(stored, ",").savedViews[0].sharedVirtualColumns;
		await reopened.onClose();
		return { linkedFormulas, initiallyFits, growsToFit, respectsCap, initial, timerStarted, afterTick, rawIntact, afterEnd, timerStopped, original, headerIcon, propertiesIcon, prefilled, noSaveFormula, noResetFormula, formulaFullyVisible, coloredTokens, shrinksOnEdit, longFormulaPanelScrolls, rejectsInvalid, expressionSaved, cellsUnchanged, restored, ordinary, options, inferredDate, rawDate, textIcon, newColumn, formulaMetadata, readOnly, hidden, remainsHidden, originalHasNoFormula, restoredFormula, restoredName, blankKeepsFormula, removed, savedType };
	} finally {
		Date.now = readClock;
		grid.dispose();
	}
}, { loadStyles: true }).then(result => {
	assert.deepEqual(result, {
		linkedFormulas: true,
		initiallyFits: true,
		growsToFit: true,
		respectsCap: true,
		initial: ["00h 51m", "00h 12m", "00h 00m", "", "Manual"],
		timerStarted: true,
		afterTick: ["00h 52m", "00h 12m", "00h 00m", "", "Manual"],
		rawIntact: true,
		afterEnd: ["01h 04m", "00h 12m", "00h 00m", "", "Manual"],
		timerStopped: true,
		original: ["", "", "", "", "Manual"],
		headerIcon: "square-function",
		propertiesIcon: "square-function",
		prefilled: true,
		noSaveFormula: true,
		noResetFormula: true,
		formulaFullyVisible: true,
		coloredTokens: true,
		shrinksOnEdit: true,
		longFormulaPanelScrolls: true,
		rejectsInvalid: true,
		expressionSaved: true,
		cellsUnchanged: true,
		restored: "52 min",
		ordinary: true,
		options: ["Text", "Date", "Number"],
		inferredDate: true,
		rawDate: "2026-12-01T10:00:00",
		textIcon: "align-left",
		newColumn: true,
		formulaMetadata: true,
		readOnly: true,
		hidden: true,
		remainsHidden: true,
		originalHasNoFormula: true,
		restoredFormula: "5",
		restoredName: "Units",
		blankKeepsFormula: true,
		removed: true,
		savedType: "text",
	});
	console.log("Live and completed log durations passed without changing the CSV values.");
}).catch(error => { console.error(error); process.exitCode = 1; });
