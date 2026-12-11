"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { CsvView, CsvSaveQueue, parseCsv } = window.__GRID__;
	const app = window.__APP__;
	const file = { path: "Rules.csv", name: "Rules.csv" };
	const csv = "TITLE,STATUS,COUNT\nAlpha,draft,2\nBeta,pending,3\nGamma,ready,4\n";
	let stored = csv;
	app.vault.read = async () => stored;
	app.vault.modify = async (_, text) => { stored = text; };
	const saves = new CsvSaveQueue(app.vault, message => { throw Error(message); });
	const view = new CsvView({ app }, {
		settings: { delimiter: ",", autoFitColumns: true },
		requestSave: source => { void saves.save(source); },
		saveView: source => saves.save(source),
	});
	view.file = file;
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	const change = (field, value) => {
		field.value = value;
		field.dispatchEvent(new Event("change", { bubbles: true }));
	};
	const press = (root, label) => [...root.querySelectorAll("button")].find(button => button.textContent === label).click();

	try {
		await view.onLoadFile(file);
		const menu = view.contentEl.querySelector(".super-csv-editor-properties-menu");
		const opened = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await opened;
		press(menu, "Add button");
		change(menu.querySelector('input[type="text"]'), "Apply");
		change(menu.querySelector('[aria-label="Button emoji"]'), "✅");
		const ifGroup = menu.querySelector('[aria-label="If"]');
		const thenGroup = menu.querySelector('[aria-label="Then"]');
		const elseGroup = menu.querySelector('[aria-label="Else"]');
		const dropdown = menu.querySelector(".super-csv-editor-order-column-picker");
		const search = dropdown.querySelector('input[type="search"]');
		const searchFor = value => {
			search.value = value;
			search.dispatchEvent(new Event("input", { bubbles: true }));
		};
		const key = key => search.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
		const pick = (field, query, label, keyboard = false) => {
			field.scrollIntoView({ block: "nearest" });
			field.click();
			if (dropdown.hidden || document.activeElement !== search) throw new Error("Picker did not open and focus search.");
			searchFor(query);
			const matches = [...dropdown.querySelectorAll(".super-csv-editor-order-column-results > button")];
			if (!matches.some(button => button.textContent === label)) throw new Error("The searched option is missing: " + label);
			if (keyboard && matches.length === 1) key("Enter");
			else matches.find(button => button.textContent === label).click();
			if (!dropdown.hidden || document.activeElement !== field) throw new Error("Picker did not return focus.");
		};
		const addCondition = (column, operator, value) => {
			press(ifGroup, "Add condition");
			const row = ifGroup.querySelector(".super-csv-editor-button-rule:last-child");
			pick(row.querySelector('[aria-label="Condition column"]'), column.toLowerCase(), column, true);
			pick(row.querySelector('[aria-label="Operator"]'), operator, "Is");
			change(row.querySelector('[aria-label="Value"]'), value);
		};
		const addAction = (group, column, action, value) => {
			press(group, "Add action");
			const row = group.querySelector(".super-csv-editor-button-rule:last-child");
			const [query, label] = {
				text: ["set value", "Set value"], copy: ["copy", "Copy from column"], clear: ["clear", "Clear value"],
			}[action];
			pick(row.querySelector('[aria-label="Action type"]'), query, label, true);
			if (action === "copy") pick(row.querySelector('[aria-label="Source column"]'), value.toLowerCase(), value, true);
			if (action === "text") change(row.querySelector('[aria-label="Value"]'), value);
			pick(row.querySelector('[aria-label="Column to update"]'), column.toLowerCase(), column, true);
		};
		addCondition("STATUS", "is", "draft");
		addCondition("TITLE", "is", "Gamma");
		const matchMode = ifGroup.querySelector('[aria-label="How to match conditions"]');
		matchMode.click();
		searchFor("zz-no-match");
		const noMatches = !!dropdown.querySelector(".super-csv-editor-order-column-empty");
		key("Escape");
		const cancelKeepsEditor = dropdown.hidden && menu.open && document.activeElement === matchMode;
		pick(matchMode, "any", "Any condition matches", true);
		addAction(thenGroup, "STATUS", "text", "done");
		addAction(thenGroup, "COUNT", "copy", "STATUS");
		addAction(elseGroup, "STATUS", "text", "review");
		await settle();
		const read = () => parseCsv(stored, ",");
		const saved = read().savedViews[0].sharedVirtualColumns[0];
		const noFormulas = !menu.querySelector("textarea");
		const click = async row => {
			view.contentEl.querySelector(`tr[data-row="${row}"] .super-csv-editor-row-action`).click();
			await saves.save(view);
		};
		await click(0);
		await click(1);
		await click(2);
		const afterBranches = read().rows;
		view.grid.undo();
		await saves.save(view);
		const afterUndo = read().rows;
		pick(matchMode, "all", "All conditions match", true);
		await settle();
		await click(2);
		const allMode = read().rows[2];
		addAction(elseGroup, "COUNT", "clear");
		await settle();
		await click(2);
		const cleared = read().rows[2];
		press(menu, "Formula");
		const formulas = menu.querySelector(".super-csv-editor-button-mode-panel:not([hidden])");
		const fields = formulas.querySelectorAll("textarea");
		const fallback = fields[0];
		const singleFormula = fields.length === 1 && fallback.value.startsWith("if(") &&
			fallback.value.includes('["STATUS", "review"]') && fallback.value.includes('["COUNT", ""]');
		change(fallback, fallback.value.replace('["STATUS", "review"]', '["STATUS", column["TITLE"].upper().replace(/(G)[,]?/, "$1") + ", [ok]"]'));
		await settle();
		await click(2);
		const formulaResult = read().rows[2];
		const rule = read().savedViews[0].sharedVirtualColumns[0];
		const savedMode = rule.action;
		const savedExpression = rule.expression === fallback.value;
		press(menu, "If/Else");
		const visual = menu.querySelector(".super-csv-editor-button-mode-panel:not([hidden])");
		const visualShowsUpdates = visual.querySelector('[aria-label="Else"]').textContent.includes("Formula");
		menu.querySelector('[aria-label="Back to properties"]').click();
		await settle();
		menu.querySelector('[aria-label="Edit column 4: Apply"]').click();
		const reopened = menu.querySelector(".super-csv-editor-button-mode-panel:not([hidden])");
		const reopenedFormula = reopened.querySelectorAll("textarea").length === 1 &&
			reopened.querySelector("textarea").value === rule.expression;
		const dialog = menu.querySelector("dialog[open]");
		const rect = dialog.getBoundingClientRect();
		const padding = { clientX: rect.left + 3, clientY: rect.top + 3 };
		const backdrop = { clientX: rect.left - 3, clientY: rect.top };
		const pointerDown = where => dialog.dispatchEvent(new PointerEvent("pointerdown", {
			...where, button: 0, isPrimary: true, bubbles: true,
		}));
		const clickAt = where => dialog.dispatchEvent(new MouseEvent("click", { ...where, bubbles: true, cancelable: true }));
		pointerDown(padding);
		clickAt(padding);
		const paddingKeepsDialog = dialog.open;
		pointerDown(padding);
		clickAt(backdrop);
		const dragKeepsDialog = dialog.open;
		const formula = reopened.querySelector("textarea");
		formula.value = formula.value.replace(", [ok]", ", [closed]");
		formula.dispatchEvent(new Event("input", { bubbles: true }));
		const pendingUntilDismiss = read().savedViews[0].sharedVirtualColumns[0].expression === rule.expression;
		pointerDown(backdrop);
		clickAt(backdrop);
		await settle();
		const backdropClosesAndSaves = !dialog.open && !menu.open &&
			read().savedViews[0].sharedVirtualColumns[0].expression === formula.value.trim();
		return { paddingKeepsDialog, dragKeepsDialog, pendingUntilDismiss, backdropClosesAndSaves, singleFormula, savedExpression, visualShowsUpdates, reopenedFormula, saved, noMatches, cancelKeepsEditor, noFormulas, afterBranches, afterUndo, allMode, cleared, savedMode, formulaResult };
	} finally {
		await view.onClose();
	}
}, { loadStyles: true }).then(result => {
	assert.equal(result.noFormulas, true);
	assert.equal(result.noMatches, true);
	assert.equal(result.cancelKeepsEditor, true);
	assert.equal(result.saved.action, "rules");
	assert.equal(result.saved.rules.mode, "any");
	assert.deepEqual(result.afterBranches, [["Alpha", "done", "draft"], ["Beta", "review", "3"], ["Gamma", "done", "ready"]]);
	assert.deepEqual(result.afterUndo[2], ["Gamma", "ready", "4"]);
	assert.deepEqual(result.allMode, ["Gamma", "review", "4"]);
	assert.deepEqual(result.cleared, ["Gamma", "review", ""]);
	assert.deepEqual(result.formulaResult, ["Gamma", "GAMMA, [ok]", ""]);
	assert.equal(result.singleFormula, true);
	assert.equal(result.savedExpression, true);
	assert.equal(result.visualShowsUpdates, true);
	assert.equal(result.reopenedFormula, true);
	assert.equal(result.paddingKeepsDialog, true);
	assert.equal(result.dragKeepsDialog, true);
	assert.equal(result.pendingUntilDismiss, true);
	assert.equal(result.backdropClosesAndSaves, true);
	assert.equal(result.savedMode, "formula");
	console.log("Visual button conditions run Then or Else, with per-row atomic updates and undo.");
}).catch(error => { console.error(error); process.exitCode = 1; });
