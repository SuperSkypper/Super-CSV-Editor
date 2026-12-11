
"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { CsvView, CsvSaveQueue, parseCsv, stringifyCsv, viewWithSharedColumns } = window.__GRID__;
	const file = { path: "Logs.csv", name: "Logs.csv" };
	const original = "TITLE,START,END,TIME,SEC\r\nOlder,2026-12-01T08:00:00-03:00,,old,17\r\nFinished,2026-12-01T09:00:00-03:00,2026-12-01T09:12:00-03:00,00h 12m,\r\nCurrent,2026-12-01T10:00:00-03:00,,,\r\nInvalid,bad,,,,\r\n";
	const baseline = parseCsv(original, ",");
	const initialView = {
		name: "Now", default: true,
		sorts: [{ column: "START", direction: "desc" }],
		filters: { mode: "all", items: [{ column: "END", operator: "empty" }] },
	};
	let stored = stringifyCsv({ ...baseline, savedViews: [{ ...initialView, columnFormulas: [{ column: { header: "Virtual", occurrence: 1, virtual: true }, expression: "2 + 3" }] }, { name: "Other" }] }, ",");
	const legacyRule = { column: { header: "Finish", occurrence: 1, virtual: true }, emoji: "✅", action: "finish-log" };
	const app = window.__APP__;
	app.vault.read = async () => stored;
	app.vault.modify = async (_, data) => { stored = data; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const plugin = {
		settings: { delimiter: ",", autoFitColumns: true },
		requestSave: view => { void saves.save(view); },
		saveView: view => saves.save(view),
	};
	const view = new CsvView({ app }, plugin);
	view.file = file;
	const clock = Date.now;
	Date.now = () => Date.parse("2026-12-01T11:02:34.500-03:00");
	const localClock = new Date(Date.now());
	const expectedEnd = new Date(+localClock - localClock.getTimezoneOffset() * 60000).toISOString().slice(0, 19);
	const findButton = (root, title) => [...root.querySelectorAll("button")].find(button => button.textContent === title);
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	try {
		await view.onLoadFile(file);
		const theme = document.createElement("style");
		theme.textContent = "button { height: 32px; min-height: 32px; } .is-mobile button { height: 44px; min-height: 44px; }";
		document.head.append(theme);
		const currentRow = () => [...view.contentEl.querySelectorAll("tr[data-row]")].find(row => row.querySelector('td[data-col="0"]')?.textContent === "Current");
		const rowHeight = () => currentRow().getBoundingClientRect().height;
		const mobileHeight = () => {
			document.body.classList.add("is-mobile");
			const height = rowHeight();
			document.body.classList.remove("is-mobile");
			return height;
		};
		const beforeHeight = [rowHeight(), mobileHeight()];
		const menu = view.contentEl.querySelector(".super-csv-editor-properties-menu");
		const shown = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await shown;
		findButton(menu, "Add button").click();
		const emojiField = () => menu.querySelector('[aria-label="Button emoji"]');
		const change = (field, value) => {
			field.value = value;
			field.dispatchEvent(new Event("change", { bubbles: true }));
		};
		const blankEmoji = emojiField().value === "";
		findButton(menu, "Load log template").click();
		change(emojiField(), "✅");
		await settle();
		const untouchedDoesNotCreate = parseCsv(stored, ",").savedViews[0]?.sharedVirtualColumns?.every(rule => !("action" in rule)) ?? true;
		const nameField = menu.querySelector(".super-csv-editor-button-editor input[type=text]");
		nameField.value = "Finish";
		nameField.dispatchEvent(new Event("change", { bubbles: true }));
		await settle();
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		const configured = parseCsv(stored, ",");
		const afterHeight = [rowHeight(), mobileHeight()];
		const buttonRule = configured.savedViews[0].sharedVirtualColumns.find(rule => "action" in rule);
		const afterConfiguration = configured.rows;
		const button = title => [...view.contentEl.querySelectorAll("tr[data-row]")].find(row => row.querySelector('td[data-col="0"]')?.textContent === title)?.querySelector(".super-csv-editor-row-action");
		const invalidDisabled = button("Invalid").disabled;
		const emoji = button("Current").textContent;
		button("Current").click();
		await saves.save(view);
		const saved = parseCsv(stored, ",");
		const currentHidden = !!button("Current")?.closest("tr").classList.contains("is-filtered-out");
		view.grid.undo();
		await saves.save(view);
		const undone = parseCsv(stored, ",");
		const created = parseCsv(stored, ",");
		created.savedViews[0].sharedVirtualColumns = created.savedViews[0].sharedVirtualColumns.map(rule => "action" in rule ? legacyRule : rule);
		stored = stringifyCsv(created, ",");
		await view.reloadFromDisk();
		menu.querySelector('[aria-label="Edit column 8: Finish"]').click();
		const ifGroup = menu.querySelector('[aria-label="If"]');
		const thenGroup = menu.querySelector('[aria-label="Then"]');
		const legacyEditable = [...ifGroup.querySelectorAll('[aria-label="Operator"]')].map(field => field.value).join() === "empty,date-started" &&
			[...thenGroup.querySelectorAll('[aria-label="Action type"]')].map(field => field.value).join() === "now,duration" &&
			!menu.querySelector('textarea, [aria-label="Time zone reference"]');
		change(emojiField(), "⏱️");
		await settle();
		const editedRulesSaved = parseCsv(stored, ",").savedViews[0].sharedVirtualColumns
			.find(rule => "action" in rule).action === "rules";
		const updatedEmoji = button("Current").textContent;
		const width = () => Number.parseFloat(view.contentEl.querySelector('col[data-col="7"]').style.width);
		const buttonHeader = () => view.contentEl.querySelector('th[data-col="7"]');
		const startWidth = width();
		const resize = buttonHeader().querySelector(".super-csv-editor-resizer");
		resize.setPointerCapture = () => {};
		const pointer = (type, clientX) => resize.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX, button: 0, bubbles: true }));
		pointer("pointerdown", 100);
		pointer("pointermove", 145);
		pointer("lostpointercapture", 145);
		const hide = menu.querySelector('.super-csv-editor-property-rename input[type="checkbox"]');
		hide.click();
		await settle();
		const titleHidden = buttonHeader().querySelector(".super-csv-editor-column-heading-label").hidden &&
			buttonHeader().getAttribute("aria-label") === "Finish" && buttonHeader().title === "Finish";
		const savedTitle = parseCsv(stored, ",").savedViews[0].hiddenColumnTitles[0];
		const widthAfterRerender = width() - startWidth;
		buttonHeader().querySelector(".super-csv-editor-resizer").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		const autoFitWidth = width();
		hide.click();
		await settle();
		const restoredTitle = !buttonHeader().querySelector(".super-csv-editor-column-heading-label").hidden;
		const context = target => target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
		const physicalHeader = view.contentEl.querySelector('th[data-col="0"]');
		context(physicalHeader);
		const prototype = Object.getPrototypeOf(window.__MENUS__.at(-1));
		const show = prototype.showAtMouseEvent;
		const menuItems = [];
		prototype.showAtMouseEvent = function () { menuItems.push(this.items.map(item => item.title)); };
		try {
			context(physicalHeader);
			context(window.__cell(view.contentEl, 0, 0));
		} finally {
			prototype.showAtMouseEvent = show;
		}
		const headerCanDelete = menuItems[0].includes("Delete column");
		const cellCanDelete = menuItems[1].some(title => /^Delete .*column/.test(title));
		const buttonForm = menu.querySelector(".super-csv-editor-button-editor");
		const checkboxWidth = hide.getBoundingClientRect().width;
		const compactEditor = checkboxWidth > 0 && checkboxWidth <= 24 && !buttonForm.querySelector(".super-csv-editor-button-emojis") && !findButton(buttonForm, "Rename") && !findButton(buttonForm, "Save button");
		const buttonIcon = buttonHeader().querySelector(".super-csv-editor-column-heading-icon").getAttribute("data-icon");
		hide.click();
		await settle();
		buttonForm.querySelector('input[type="text"]').value = "End log";
		change(emojiField(), "🏁");
		await settle();
		const updatedView = parseCsv(stored, ",").savedViews[0];
		const renamedButton = updatedView.sharedVirtualColumns.find(rule => "action" in rule);
		const hiddenTitleFollowedRename = updatedView.hiddenColumnTitles[0].header === "End log";
		view.grid.setSavedView({ ...viewWithSharedColumns(updatedView, updatedView.sharedVirtualColumns), filters: undefined });
		const closedDisabled = button("Finished").disabled;
		button("Finished").click();
		const rewrite = parseCsv(stored, ",");
		const finishedIndex = rewrite.rows.findIndex(row => row[0] === "Finished");
		rewrite.rows[finishedIndex][3] = "";
		stored = stringifyCsv(rewrite, ",");
		await view.reloadFromDisk();
		const completeView = parseCsv(stored, ",").savedViews[0];
		view.grid.setSavedView({ ...viewWithSharedColumns(completeView, completeView.sharedVirtualColumns), filters: undefined });
		const finishedEnabled = !button("Finished").disabled;
		button("Finished").click();
		await saves.save(view);
		const completedTime = parseCsv(stored, ",").rows.find(row => row[0] === "Finished").slice(2, 4);
		view.grid.setSavedView(undefined);
		const absentInOriginal = !view.contentEl.querySelector(".super-csv-editor-row-action");
		view.activateView("Other");
		await settle();
		const openOtherProperties = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await openOtherProperties;
		const formulaCheckbox = menu.querySelector('[aria-label="Show column 7: Virtual"]');
		const buttonCheckbox = menu.querySelector('[aria-label="Show column 8: End log"]');
		const sharedHiddenByDefault = !formulaCheckbox.checked && !buttonCheckbox.checked;
		formulaCheckbox.click();
		buttonCheckbox.click();
		await settle();
		const visibleInOther = button("Current").textContent === "🏁" &&
			view.contentEl.querySelector('td[data-col="6"]').textContent === "5";
		menu.querySelector('[aria-label="Edit column 7: Virtual"]').click();
		const expression = menu.querySelector("textarea");
		expression.value = "3 + 4";
		expression.dispatchEvent(new Event("change", { bubbles: true }));
		await settle();
		view.activateView("Now");
		const changeSharedWithOrigin = button("Current").textContent === "🏁" &&
			view.contentEl.querySelector('td[data-col="6"]').textContent === "7";
		const sharedSavedOnce = !parseCsv(stored, ",").savedViews[1].sharedVirtualColumns;
		await settle();
		const opening = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await opening;
		menu.querySelector('[aria-label="Edit column 8: End log"]').click();
		const startLabel = menu.querySelector('[aria-label="Start column"]').closest("label");
		const endLabel = menu.querySelector('[aria-label="End column"]').closest("label");
		const dateFieldsLabeled = startLabel.firstChild.textContent === "Start" && endLabel.firstChild.textContent === "End";
		const format = [...menu.querySelectorAll("label")].find(label => label.firstChild.textContent === "Date format").querySelector("input");
		const [year, month, day] = expectedEnd.slice(0, 10).split("-");
		const expectedFormattedEnd = day + "/" + month + "/" + year + " " + expectedEnd.slice(11, 16);
		change(format, "DD/MM/YYYY HH:mm");
		await settle();
		const formatPreview = format.closest("label").nextElementSibling.textContent.includes(expectedFormattedEnd);
		const formatSaved = parseCsv(stored, ",").savedViews[0].sharedVirtualColumns.find(rule => "action" in rule).rules.then[0].format;
		button("Current").click();
		await saves.save(view);
		const rowWithCustomFormat = parseCsv(stored, ",").rows.find(row => row[0] === "Current");
		const customFormatApplied = rowWithCustomFormat[2] === expectedFormattedEnd && rowWithCustomFormat[3] === "01h 02m";
		const dialog = menu.querySelector("dialog[open]");
		const modalOpened = !!dialog && dialog.getBoundingClientRect().width >= 450;
		const modes = dialog.querySelector(".super-csv-editor-button-modes");
		const modeContent = dialog.querySelector(".super-csv-editor-button-mode-content");
		const position = () => [dialog, modes].flatMap(node => {
			const rect = node.getBoundingClientRect();
			return [rect.x, rect.y, rect.width, rect.height];
		});
		const visualPosition = position();
		modeContent.querySelector(".super-csv-editor-button-mode-panel:not([hidden])")
			.createDiv({ attr: { style: "height: 400px" } });
		modeContent.scrollTop = 80;
		const visualScroll = modeContent.scrollTop;
		findButton(dialog, "Formula").click();
		const samePosition = () => position().every((value, i) => Math.abs(value - visualPosition[i]) < 1);
		const stableInFormula = visualScroll > 0 && modeContent.scrollTop === 0 && samePosition();
		const formulaPanel = dialog.querySelector(".super-csv-editor-button-mode-panel:not([hidden])");
		const translated = [...formulaPanel.querySelectorAll("textarea")].map(field => field.value);
		const formulaTranslation = translated.length === 1 && translated.some(expression => expression.includes("matches(raw")) &&
			translated.some(expression => expression.includes("now().format(")) && translated.some(expression => expression.includes('parseButtonDate(raw("END")'));
		findButton(dialog, "If/Else").click();
		await settle();
		const stableModalPosition = stableInFormula && modeContent.scrollTop === visualScroll && samePosition();
		const switchingPreservesRules = parseCsv(stored, ",").savedViews[0].sharedVirtualColumns
			.find(rule => "action" in rule).rules.then[0].kind === "now";
		return { modalOpened, stableModalPosition, formulaTranslation, switchingPreservesRules, finishedEnabled, completedTime, dateFieldsLabeled, formatPreview, formatSaved, customFormatApplied, expectedEnd, blankEmoji, legacyEditable, editedRulesSaved, untouchedDoesNotCreate, beforeHeight, afterHeight, headers: saved.headers, before: baseline.rows, afterConfiguration, buttonRule, result: saved.rows, emoji, invalidDisabled, currentHidden, undone: undone.rows, updatedEmoji, titleHidden, savedTitle, widthAfterRerender, autoFitReduced: autoFitWidth < startWidth + 45, restoredTitle, headerCanDelete, cellCanDelete, compactEditor, buttonIcon, renamedButton, hiddenTitleFollowedRename, closedDisabled, absentInOriginal, sharedHiddenByDefault, visibleInOther, changeSharedWithOrigin, sharedSavedOnce };
	} finally {
		Date.now = clock;
		await view.onClose();
	}
}, { loadStyles: true }).then(result => {
	assert.equal(result.untouchedDoesNotCreate, true);
	assert.equal(result.blankEmoji, true);
	assert.equal(result.modalOpened, true);
	assert.equal(result.stableModalPosition, true);
	assert.equal(result.formulaTranslation, true);
	assert.equal(result.switchingPreservesRules, true);
	assert.equal(result.finishedEnabled, true);
	assert.deepEqual(result.completedTime, ["2026-12-01T09:12:00-03:00", "00h 12m"]);
	assert.equal(result.dateFieldsLabeled, true);
	assert.equal(result.formatPreview, true);
	assert.equal(result.formatSaved, "DD/MM/YYYY HH:mm");
	assert.equal(result.customFormatApplied, true);
	assert.equal(result.legacyEditable, true);
	assert.equal(result.editedRulesSaved, true);
	assert.ok(result.beforeHeight.every(height => height > 0));
	assert.deepEqual(result.afterHeight, result.beforeHeight);
	assert.deepEqual(result.headers, ["TITLE", "START", "END", "TIME", "SEC"]);
	assert.deepEqual(result.afterConfiguration, result.before);
	assert.equal(result.buttonRule.action, "rules");
	assert.deepEqual(result.buttonRule.rules.then[0], { column: "END", kind: "now" });
	assert.deepEqual(result.buttonRule.rules.then.map(update => update.column), ["END", "TIME"]);
	assert.equal(result.buttonRule.emoji, "✅");
	assert.equal(result.emoji, "✅");
	assert.equal(result.invalidDisabled, true);
	assert.equal(result.currentHidden, true);
	assert.deepEqual(result.result, result.before.map((row, index) => index === 2
		? ["Current", "2026-12-01T10:00:00-03:00", result.expectedEnd, "01h 02m", ""]
		: row));
	assert.deepEqual(result.undone, result.before);
	assert.equal(result.updatedEmoji, "⏱️");
	assert.equal(result.titleHidden, true);
	assert.deepEqual(result.savedTitle, { header: "Finish", occurrence: 1, virtual: true });
	assert.equal(result.widthAfterRerender, 45);
	assert.equal(result.autoFitReduced, true);
	assert.equal(result.restoredTitle, true);
	assert.equal(result.headerCanDelete, true);
	assert.equal(result.cellCanDelete, false);
	assert.equal(result.compactEditor, true);
	assert.equal(result.buttonIcon, "square-dot");
	assert.deepEqual(result.renamedButton, {
		...result.buttonRule, column: { header: "End log", occurrence: 1, virtual: true }, emoji: "🏁",
	});
	assert.equal(result.hiddenTitleFollowedRename, true);
	assert.equal(result.closedDisabled, true);
	assert.equal(result.absentInOriginal, true);
	assert.equal(result.sharedHiddenByDefault, true);
	assert.equal(result.visibleInOther, true);
	assert.equal(result.changeSharedWithOrigin, true);
	assert.equal(result.sharedSavedOnce, true);
	console.log("Properties adds and edits a virtual emoji button. Finish log saves and can undo the correct sorted row.");
}).catch(error => { console.error(error); process.exitCode = 1; });
