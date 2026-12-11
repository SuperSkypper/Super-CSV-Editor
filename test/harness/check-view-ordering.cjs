"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "Task,State,Rank\nB,Open,2\nD,Done,2\nA,Open,2\nC,Open,1\n";
	const { grid, el } = window.__mk(csv);
	const { CsvView, mountOrderingControls, parseCsv, preserveCsvViews, stringifyCsv } = window.__GRID__;
	const sortEl = document.body.createDiv();
	const groupEl = document.body.createDiv();
	document.body.style.setProperty("--text-faint", "rgb(115, 115, 115)");
	document.body.style.setProperty("--text-normal", "rgb(220, 220, 220)");
	document.head.createEl("style", { text: "select.dropdown { color: var(--text-normal); }" });
	const table = grid.getTable();
	let sorts = [];
	let groups = [];
	const refresh = () => grid.setSavedView({ name: "Test", sorts, group: groups[0]?.column, groupDirection: groups[0]?.direction });
	mountOrderingControls(sortEl, table, "sort", sorts, next => { sorts = next; refresh(); });
	mountOrderingControls(groupEl, table, "group", groups, next => { groups = next; refresh(); });
	const set = async (container, label, value) => {
		const field = container.querySelector(`[aria-label="${label}"]`);
		field.value = value;
		field.dispatchEvent(new Event("change"));
		await Promise.resolve();
	};
	const trigger = async (button) => { button.click(); await Promise.resolve(); };
	const columnButton = (container, index) => container.querySelector(`[aria-label="Sort column ${index}"]`);
	const columnSearch = container => container.querySelector('[aria-label="Find a column"]');
	const columnOptions = container => Array.from(container.querySelectorAll(".super-csv-editor-order-column-results button"));
	const searchFor = (container, query) => {
		const search = columnSearch(container);
		search.value = query;
		search.dispatchEvent(new Event("input"));
		return search;
	};
	const key = (element, value) => element.dispatchEvent(new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true }));
	const tasks = () => Array.from(el.querySelectorAll("tr[data-row] td[data-col='0']"), cell => cell.textContent);
	const headings = () => Array.from(el.querySelectorAll(".super-csv-editor-group"), cell => cell.textContent);
	const add = () => sortEl.querySelector(".super-csv-editor-order-add");
	const groupColumn = () => groupEl.querySelector('[aria-label="Group column"]');
	const color = element => getComputedStyle(element).color;
	const placeholderColors = { emptyGroup: color(groupColumn()) };
	await trigger(add());
	const firstColumn = columnButton(sortEl, 1);
	placeholderColors.emptySort = color(firstColumn);
	placeholderColors.availableColumn = color(columnOptions(sortEl)[0]);
	const pendingSort = { column: firstColumn.textContent, focused: document.activeElement === columnSearch(sortEl), rules: sorts.length, tasks: tasks() };
	const search = searchFor(sortEl, "missing");
	const noMatches = columnOptions(sortEl).length === 0 && sortEl.querySelector(".super-csv-editor-order-column-empty").textContent === "No matching columns";
	key(search, "Escape");
	const dismissRestoresFocus = firstColumn.getAttribute("aria-expanded") === "false" && document.activeElement === firstColumn;
	await trigger(sortEl.querySelector('[aria-label="Remove sort rule 1"]'));
	const cancelledSort = { rows: sortEl.querySelectorAll(".super-csv-editor-order-row").length, rules: sorts.length };
	await trigger(add());
	const rankSearch = searchFor(sortEl, "raN");
	const filteredChoices = columnOptions(sortEl).map(button => button.textContent);
	key(rankSearch, "ArrowDown");
	const keyboardFocus = document.activeElement === columnOptions(sortEl)[0];
	key(rankSearch, "Enter");
	await Promise.resolve();
	placeholderColors.selectedSort = color(columnButton(sortEl, 1));
	await trigger(add());
	const availableChoices = columnOptions(sortEl).map(button => button.textContent);
	await trigger(columnOptions(sortEl).find(button => button.textContent === "Task"));
	await trigger(sortEl.querySelector('[aria-label="Sort direction 2"]'));
	await trigger(columnOptions(sortEl).find(button => button.textContent === "Z → A"));
	const sorted = tasks();

	const firstGrip = sortEl.querySelector('[aria-label="Move sort rule 1"]');
	const firstRow = firstGrip.parentElement;
	const secondRow = sortEl.querySelectorAll(".super-csv-editor-order-row")[1];
	const transfer = new DataTransfer();
	let preview;
	transfer.setDragImage = element => { preview = element; };
	const startDrag = () => firstGrip.dispatchEvent(new DragEvent("dragstart", { dataTransfer: transfer }));
	const hover = (row, clientY) => row.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, clientY }));
	const destinationY = secondRow.getBoundingClientRect().bottom - 1;
	startDrag();
	hover(secondRow, destinationY);
	const dragFeedback = {
		fullRowPreview: preview === firstRow,
		sourceDimmed: firstRow.classList.contains("is-dragging"),
		insertAfter: secondRow.getAttribute("data-sort-drop"),
	};
	secondRow.dispatchEvent(new DragEvent("dragleave", { bubbles: true, relatedTarget: groupEl }));
	const markerClearedOutside = !sortEl.querySelector("[data-sort-drop]");
	firstGrip.dispatchEvent(new DragEvent("dragend"));
	const cancelledDrag = markerClearedOutside && !firstRow.classList.contains("is-dragging") && tasks().join() === sorted.join();
	startDrag();
	hover(secondRow, destinationY);
	secondRow.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, clientY: destinationY }));
	await Promise.resolve();
	const reordered = tasks();
	const movedGrip = sortEl.querySelector('[aria-label="Move sort rule 2"]');
	const topRow = sortEl.querySelector(".super-csv-editor-order-row");
	movedGrip.dispatchEvent(new DragEvent("dragstart", { dataTransfer: new DataTransfer() }));
	hover(topRow, topRow.getBoundingClientRect().top + 1);
	const insertBefore = topRow.getAttribute("data-sort-drop");
	movedGrip.dispatchEvent(new DragEvent("dragend"));
	await trigger(sortEl.querySelector('[aria-label="Remove sort rule 1"]'));
	const removedSort = tasks();

	await trigger(groupColumn());
	const groupSearch = searchFor(groupEl, "stat");
	const groupPicker = {
		focused: document.activeElement === groupSearch,
		matches: columnOptions(groupEl).map(button => button.textContent),
	};
	key(groupSearch, "Enter");
	await Promise.resolve();
	groupPicker.selected = groupColumn().textContent;
	await trigger(groupColumn());
	groupPicker.currentResult = columnOptions(groupEl).find(button => button.getAttribute("aria-current") === "true")?.textContent;
	key(columnSearch(groupEl), "Escape");
	placeholderColors.selectedGroup = color(groupColumn());
	const ascending = headings();
	await set(groupEl, "Group direction", "desc");
	const descending = headings();
	const grouped = tasks();
	await trigger(groupEl.querySelector('[aria-label="Remove grouping"]'));
	const removedGroup = headings();
	const dateEl = document.body.createDiv();
	const dates = parseCsv("Name,Start\nFirst,2026-05-02T06:00:00+02:00\nSecond,2026/05/02 05:00:00", ",");
	mountOrderingControls(dateEl, dates, "sort", [{ column: "Start", direction: "desc" }], () => {});
	const dateDirection = dateEl.querySelector('[aria-label="Sort direction 1"]');
	await trigger(dateDirection);
	const directionSearch = dateEl.querySelector('[aria-label="Find a direction"]');
	const currentOption = columnOptions(dateEl).find(option => option.getAttribute("aria-current") === "true");
	const dateRule = {
		labels: columnOptions(dateEl).map(option => option.textContent),
		selected: currentOption.textContent,
		selectedHasCheck: !!currentOption.querySelector(".super-csv-editor-order-choice-check"),
		hasIcon: !!columnButton(dateEl, 1).querySelector(".super-csv-editor-order-column-icon"),
	};
	directionSearch.value = "old to";
	directionSearch.dispatchEvent(new Event("input"));
	dateRule.filtered = columnOptions(dateEl).map(option => option.textContent);
	key(directionSearch, "Enter");
	await Promise.resolve();
	dateRule.changed = dateEl.querySelector('[aria-label="Sort direction 1"]').textContent;
	placeholderColors.clearedGroup = color(groupColumn());
	const filePreserved = grid.getViewData() === csv && !grid.isDirty();
	grid.dispose();

	const app = window.__APP__;
	const file = { path: "tasks.csv", basename: "tasks" };
	const plugin = {
		settings: { delimiter: ",", autoFitColumns: false },
		requestSave() {},
		async saveView(view) {
			const edited = view.getViewData();
			stored = preserveCsvViews(stored, edited, ",");
			view.markSaved(stored, edited);
			return true;
		},
	};
	let stored = csv;
	app.vault.read = async () => stored;
	app.vault.modify = async (_, text) => { stored = text; };
	const open = async () => {
		const view = new CsvView({ app }, plugin);
		view.file = file;
		await view.onLoadFile(file);
		return view;
	};
	const openMenu = async menu => {
		const opened = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await opened;
		return menu;
	};
	const openSort = view => openMenu(view.contentEl.querySelector(".super-csv-editor-order-menu"));
	const active = view => view.contentEl.querySelector(".super-csv-editor-order-menu summary").classList.contains("has-sort");
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	const firstView = await open();
	const firstMenu = await openSort(firstView);
	await trigger(firstMenu.querySelector(".super-csv-editor-order-add"));
	const unchangedWhilePicking = stored === csv && !active(firstView);
	await trigger(columnOptions(firstMenu).find(button => button.textContent === "Task"));
	await settle();
	const activeAfterSaving = active(firstView);
	const saved = parseCsv(stored, ",");
	await firstView.onClose();

	const reopened = await open();
	const activeAfterReopen = active(reopened);
	const reopenedRows = Array.from(reopened.contentEl.querySelectorAll("tr[data-row] td[data-col='0']"), cell => cell.textContent);
	reopened.contentEl.style.width = "196px";
	const theme = document.head.createEl("style", { text: `
		select.dropdown { min-width: 10em; padding: 0 24px 0 12px; }
		button.clickable-icon { min-width: 3em; }
	` });
	const reopenedMenu = await openSort(reopened);
	const list = reopenedMenu.querySelector(".super-csv-editor-order-list");
	const remove = reopenedMenu.querySelector('[aria-label="Remove sort rule 1"]');
	const removeBounds = remove.getBoundingClientRect();
	const listBounds = list.getBoundingClientRect();
	const directionBounds = reopenedMenu.querySelector('[aria-label="Sort direction 1"]').getBoundingClientRect();
	const narrowLayout = {
		fitsWithoutHorizontalScroll: list.scrollWidth === list.clientWidth,
		removeFits: removeBounds.width > 0 && removeBounds.right <= listBounds.right && removeBounds.left > directionBounds.right,
	};
	await trigger(remove);
	await settle();
	const cleared = stored === csv && !active(reopened);
	await reopened.onClose();
	theme.remove();

	const longColumn = "Excalidraw export included in the selected project";
	const wideCsv = parseCsv(`Task,${longColumn}\nB,Beta\nA,Alpha`, ",");
	stored = stringifyCsv({ ...wideCsv, savedViews: [{ name: "View", default: true, sort: { column: "Task", direction: "asc" } }] }, ",");
	const wide = await open();
	wide.contentEl.style.width = "600px";
	const wideSort = await openSort(wide);
	const width = (menu, selector = ".super-csv-editor-order-popup") => menu.querySelector(selector).getBoundingClientRect().width;
	const shortSortWidth = width(wideSort);
	await trigger(wideSort.querySelector(".super-csv-editor-order-add"));
	await trigger(columnOptions(wideSort).find(button => button.textContent === longColumn));
	await settle();
	const longSortWidth = width(wideSort);
	const sortRows = Array.from(wideSort.querySelectorAll(".super-csv-editor-order-row"));
	const alignedRows = sortRows[0].querySelector(".super-csv-editor-order-selects").getBoundingClientRect().right ===
		sortRows[1].querySelector(".super-csv-editor-order-selects").getBoundingClientRect().right;
	await trigger(wideSort.querySelector('[aria-label="Remove sort rule 2"]'));
	await settle();
	const shrankAfterRemoval = width(wideSort) === shortSortWidth;
	const wideGroup = await openMenu(wide.contentEl.querySelectorAll(".super-csv-editor-order-menu")[1]);
	const shortGroupWidth = width(wideGroup);
	await trigger(wideGroup.querySelector('[aria-label="Group column"]'));
	await trigger(columnOptions(wideGroup).find(button => button.textContent === longColumn));
	await settle();
	const longGroupWidth = width(wideGroup);
	const properties = await openMenu(wide.contentEl.querySelector(".super-csv-editor-properties-menu"));
	const longPropertiesWidth = width(properties, ".super-csv-editor-properties-popup");
	const propertySearch = properties.querySelector('input[aria-label="Find a column"]');
	const propertiesSearchFocused = document.activeElement === propertySearch;
	key(propertySearch, "ArrowDown");
	const propertiesKeyboardFocus = document.activeElement === properties.querySelector('.super-csv-editor-properties-list input[type="checkbox"]');
	searchFor(properties, "EXCALIDRAW");
	const propertiesSearchWorks = Array.from(properties.querySelectorAll(".super-csv-editor-properties-row:not([hidden]) button[title]"), button => button.textContent).join() === longColumn;
	const propertiesStableWidth = width(properties, ".super-csv-editor-properties-popup") === longPropertiesWidth;
	wide.contentEl.style.width = "250px";
	wide.onResize();
	const propertiesRefit = width(properties, ".super-csv-editor-properties-popup") === 234;
	const longRow = properties.querySelector(`button[title="${longColumn}"]`).closest(".super-csv-editor-properties-row");
	const visibility = longRow.querySelector('input[type="checkbox"]');
	await trigger(longRow.querySelector("button[title] span"));
	await settle();
	const hidesByName = !visibility.checked && !wide.contentEl.querySelector('th[data-col="1"]') && properties.open;
	await trigger(longRow.querySelector("button[title]"));
	await settle();
	const showsByName = visibility.checked && !!wide.contentEl.querySelector('th[data-col="1"]') && properties.open;
	await trigger(longRow.querySelector(".super-csv-editor-property-edit"));
	const rename = properties.querySelector(".super-csv-editor-property-rename");
	const name = rename.querySelector("input");
	const inlineRename = name.value === longColumn && document.activeElement === name && propertySearch.closest("[hidden]") !== null && visibility.checked;
	name.value = "Discarded";
	key(name, "Escape");
	await settle();
	const restoredEdit = properties.querySelector('[aria-label="Edit column 2: ' + longColumn + '"]');
	const cancelRename = !rename.isConnected && document.activeElement === restoredEdit && parseCsv(stored, ",").headers[1] === longColumn;
	await trigger(restoredEdit);
	const nameField = properties.querySelector(".super-csv-editor-property-rename input");
	const noRenameButton = !properties.querySelector('.super-csv-editor-property-rename button[type="submit"]');
	nameField.value = "Project";
	nameField.dispatchEvent(new Event("change", { bubbles: true }));
	await settle();
	const renamed = parseCsv(stored, ",");
	const savedWhileOpen = properties.open && nameField.isConnected;
	await trigger(properties.querySelector('[aria-label="Back to properties"]'));
	await settle();
	const renameSaved = noRenameButton && renamed.headers[1] === "Project" &&
		renamed.savedViews[0].group === "Project" && savedWhileOpen && !!properties.querySelector('button[title="Project"]');
	await wide.onClose();
	const narrowPropertiesView = await open();
	narrowPropertiesView.contentEl.style.width = "196px";
	const narrowProperties = await openMenu(narrowPropertiesView.contentEl.querySelector(".super-csv-editor-properties-menu"));
	const narrowPropertiesList = narrowProperties.querySelector(".super-csv-editor-properties-list");
	const widthBehavior = {
		sortGrows: longSortWidth > shortSortWidth && longSortWidth <= 352,
		alignedRows,
		shrankAfterRemoval,
		groupGrows: longGroupWidth > shortGroupWidth && longGroupWidth <= 352,
		propertiesGrow: longPropertiesWidth > 208 && longPropertiesWidth <= 352,
		propertiesKeyboardFocus,
		propertiesSearchFocused,
		propertiesSearchWorks,
		propertiesStableWidth,
		propertiesRefit,
		hidesByName,
		showsByName,
		inlineRename,
		cancelRename,
		renameSaved,
		propertiesFit: width(narrowProperties, ".super-csv-editor-properties-popup") === 180 && narrowPropertiesList.scrollWidth === narrowPropertiesList.clientWidth,
	};
	await narrowPropertiesView.onClose();
	stored = "Task\n2026-05-02\n";
	plugin.requestSave = () => {};
	const editView = await open();
	const glyph = () => editView.contentEl.querySelector("th[data-col] .super-csv-editor-column-heading-icon").getAttribute("data-icon");
	const initialGlyph = glyph();
	window.__click(editView.contentEl.querySelector("td[data-col]"));
	editView.editFocusedCell();
	const editor = window.__editor(editView.contentEl);
	editor.value = "A task";
	window.__key(editor, { key: "Enter" });
	const headerGlyphs = [initialGlyph, glyph()];
	await editView.onClose();
	const persistence = { unchangedWhilePicking, activeAfterSaving, activeAfterReopen, reopenedRows, cleared, savedViews: saved.savedViews };
	const columnPicker = { noMatches, dismissRestoresFocus, filteredChoices, keyboardFocus, availableChoices };
	return { pendingSort, cancelledSort, sorted, dragFeedback, cancelledDrag, insertBefore, reordered, removedSort, ascending, descending, grouped, removedGroup, filePreserved, persistence, narrowLayout, placeholderColors, columnPicker, groupPicker, dateRule, widthBehavior, headerGlyphs };
}, { loadStyles: true }).then(result => {
	assert.deepEqual(result, {
		pendingSort: { column: "Property", focused: true, rules: 0, tasks: ["B", "D", "A", "C"] },
		columnPicker: { noMatches: true, dismissRestoresFocus: true, filteredChoices: ["Rank"], keyboardFocus: true, availableChoices: ["Task", "State"] },
		groupPicker: { focused: true, matches: ["State"], selected: "State", currentResult: "State" },
		dateRule: { labels: ["Old to new", "New to old"], selected: "New to old", selectedHasCheck: true, hasIcon: true, filtered: ["Old to new"], changed: "Old to new" },
		widthBehavior: { sortGrows: true, alignedRows: true, shrankAfterRemoval: true, groupGrows: true, propertiesGrow: true, propertiesKeyboardFocus: true, propertiesSearchFocused: true, propertiesSearchWorks: true, propertiesStableWidth: true, propertiesRefit: true, hidesByName: true, showsByName: true, inlineRename: true, cancelRename: true, renameSaved: true, propertiesFit: true },
		headerGlyphs: ["clock", "align-left"],
		cancelledSort: { rows: 0, rules: 0 },
		sorted: ["C", "D", "B", "A"],
		dragFeedback: { fullRowPreview: true, sourceDimmed: true, insertAfter: "after" },
		cancelledDrag: true,
		insertBefore: "before",
		reordered: ["D", "C", "B", "A"],
		removedSort: ["C", "B", "D", "A"],
		ascending: ["Done", "Open"],
		descending: ["Open", "Done"],
		grouped: ["C", "B", "A", "D"],
		removedGroup: [],
		filePreserved: true,
		narrowLayout: { fitsWithoutHorizontalScroll: true, removeFits: true },
		placeholderColors: {
			emptyGroup: "rgb(115, 115, 115)",
			emptySort: "rgb(115, 115, 115)",
			availableColumn: "rgb(220, 220, 220)",
			selectedSort: "rgb(220, 220, 220)",
			selectedGroup: "rgb(220, 220, 220)",
			clearedGroup: "rgb(115, 115, 115)",
		},
		persistence: {
			unchangedWhilePicking: true,
			activeAfterSaving: true,
			activeAfterReopen: true,
			reopenedRows: ["A", "B", "C", "D"],
			cleared: true,
			savedViews: [{ name: "View", default: true, sort: { column: "Task", direction: "asc" } }],
		},
	});
	console.log("Sort and Group controls apply, reorder, and remove rules without changing CSV order.");
}).catch(error => { console.error(error); process.exitCode = 1; });
