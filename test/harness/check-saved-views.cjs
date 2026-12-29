"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "Task,Status,Priority\nC,Pending,3\nD,Done,2\nA,Pending,1\nB,Done,5\n";
	const view = {
		name: "Pending",
		filter: { column: "Status", value: "Pending" },
		sort: { column: "Priority", direction: "asc" },
		group: "Status",
	};
	const { CsvView, parseCsv, stringifyCsv } = window.__GRID__;
	const withFooter = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [view] }, ",");
	const { grid, el } = window.__mk(withFooter);
	const shown = () => Array.from(el.querySelectorAll("tr[data-row]:not(.is-filtered-out) td[data-col='0']"), cell => cell.textContent);
	const storedRows = () => parseCsv(grid.getViewData(), ",").rows;
	const initial = shown();
	grid.setSavedView(view);
	const filtered = shown();
	const group = el.querySelector(".super-csv-editor-group")?.textContent;
	grid.setFilter("C");
	const searched = shown();
	grid.setFilter("");
	const clean = !grid.isDirty() && grid.getViewData() === withFooter;

	let clipboard = "";
	Object.defineProperty(navigator, "clipboard", {
		value: { readText: async () => "First\nSecond\nThird", writeText: async text => { clipboard = text; } },
	});
	window.__click(el.querySelector("tr[data-row]:not(.is-filtered-out) td[data-col='0']"));
	await grid.pasteIntoSelection();
	const pasted = storedRows();
	grid.undo();
	const restored = grid.getViewData() === withFooter;
	grid.addRowAtEnd();
	const appended = storedRows().at(-1);
	const persisted = parseCsv(grid.getViewData(), ",").savedViews;
	grid.undo();
	grid.addRowAtStart();
	const prepended = storedRows();
	grid.undo();
	grid.setSavedView(undefined);
	const all = shown();
	grid.dispose();

	const app = window.__APP__;
	const file = { path: "tasks.csv", basename: "tasks", name: "tasks.csv" };
	const plugin = { settings: { delimiter: ",", autoFitColumns: false }, saveView: async () => true };
	let stored = csv;
	app.vault.read = async () => stored;
	app.vault.modify = async (_, text) => { stored = text; };
	const open = async () => {
		const csvView = new CsvView({ app }, plugin);
		csvView.file = file;
		await csvView.onLoadFile(file);
		return csvView;
	};
	const title = csvView => csvView.contentEl.querySelector(".super-csv-editor-view-picker summary span:nth-child(2)").textContent;
	const openPicker = async csvView => {
		const picker = csvView.contentEl.querySelector(".super-csv-editor-view-picker");
		const toggled = new Promise(resolve => picker.addEventListener("toggle", resolve, { once: true }));
		picker.open = true;
		await toggled;
		return picker;
	};
	const button = (picker, label) => picker.querySelector(`button[aria-label="${label}"]`);
	const menuItems = picker => {
		button(picker, "View actions").click();
		return window.__MENUS__.at(-1).items;
	};
	const action = (picker, label) => menuItems(picker).find(item => item.title === label).action();
	const views = () => parseCsv(stored, ",").savedViews;
	const settle = () => new Promise(resolve => setTimeout(resolve, 0));
	const initialView = await open();
	const freshTitle = title(initialView);
	initialView.contentEl.style.width = "210px";
	initialView.contentEl.style.setProperty("--background-modifier-hover", "rgb(35, 40, 45)");
	initialView.contentEl.style.setProperty("--interactive-accent", "rgb(70, 100, 230)");
	const summary = initialView.contentEl.querySelector(".super-csv-editor-view-picker summary");
	const fileTab = {
		title: initialView.getDisplayText(),
		icon: initialView.getIcon(),
		inlineTitle: !!initialView.contentEl.querySelector(".inline-title"),
		closed: getComputedStyle(summary).backgroundColor,
	};
	const picker = await openPicker(initialView);
	fileTab.open = getComputedStyle(summary).backgroundColor;
	const popup = picker.querySelector(".super-csv-editor-view-options");
	const search = picker.querySelector('input[type="search"]');
	const selectedRow = picker.querySelector(".super-csv-editor-view-option.is-current");
	const pickerLayout = {
		width: popup.getBoundingClientRect().width,
		searchFocused: document.activeElement === search,
		searchHasIcon: !!search.parentElement.querySelector('span[aria-hidden="true"]'),
		selectedBackground: getComputedStyle(selectedRow).backgroundColor,
		selectedBorder: getComputedStyle(selectedRow).borderInlineStartColor,
		configureBackground: getComputedStyle(button(picker, "Configure view: View")).backgroundColor,
	};
	search.value = "Missing";
	search.dispatchEvent(new Event("input"));
	pickerLayout.canFilter = !picker.querySelector(".super-csv-editor-view-option");
	search.value = "";
	search.dispatchEvent(new Event("input"));
	button(picker, "Configure view: View").click();
	const firstIsDefault = menuItems(picker).find(item => item.title === "Default view").checked;
	const input = picker.querySelector('[aria-label="View name"]');
	input.value = "Overview";
	input.dispatchEvent(new Event("change"));
	const numbers = picker.querySelector('input[type="checkbox"]');
	numbers.click();
	await settle();
	const renamed = title(initialView);
	const withoutNumbers = !initialView.contentEl.querySelector(".is-gutter-cell") &&
		initialView.contentEl.querySelector("colgroup col").dataset.col === "0";
	button(picker, "Back to views").click();
	Array.from(picker.querySelectorAll("button")).find(item => item.textContent === "Add view").click();
	await settle();
	const added = title(initialView);
	const separateNumbers = !!initialView.contentEl.querySelector(".is-gutter-cell");
	button(picker, "Back to views").click();
	button(picker, "Configure view: Overview").click();
	action(picker, "Duplicate view");
	await settle();
	const duplicate = views().find(item => item.name === "Overview copy");
	action(picker, "Default view");
	await settle();
	const defaults = views().filter(item => item.default).map(item => item.name);
	await initialView.onClose();
	const reopenedView = await open();
	const reopenedTitle = title(reopenedView);
	const hiddenOnReopen = !reopenedView.contentEl.querySelector(".is-gutter-cell");
	const reopenedPicker = await openPicker(reopenedView);
	button(reopenedPicker, "Configure view: Overview copy").click();
	action(reopenedPicker, "Delete view");
	await settle();
	const afterDelete = views().map(item => [item.name, !!item.default]);
	const rawUnchanged = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(csv, ",").rows);
	await reopenedView.onClose();

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ name: "All rows", sort: view.sort }, view] }, ",");
	const legacyView = await open();
	const oldTitle = title(legacyView);
	const oldPicker = await openPicker(legacyView);
	button(oldPicker, "Configure view: Pending").click();
	action(oldPicker, "Duplicate view");
	await settle();
	const copiedSettings = views().find(item => item.name === "Pending copy");
	const legacySort = views().find(item => item.default)?.sort;
	await legacyView.onClose();

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ ...view, default: true }, { name: "Unfiltered" }] }, ",");
	const limitedView = await open();
	const count = csvView => csvView.contentEl.querySelector(".super-csv-editor-view-count").textContent;
	const openCountMenu = async csvView => {
		const menu = csvView.contentEl.querySelector(".super-csv-editor-row-count-menu");
		const toggled = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.querySelector("summary").click();
		await toggled;
		return menu;
	};
	const menuButton = (menu, text) => Array.from(menu.querySelectorAll("button")).find(item => item.textContent === text);
	const beforeLimit = count(limitedView);
	const countMenu = await openCountMenu(limitedView);
	const showAllInitiallyDisabled = menuButton(countMenu, "Show all").disabled;
	const limitInput = countMenu.querySelector("input");
	limitInput.value = "0";
	limitInput.dispatchEvent(new Event("change"));
	const invalidLimitIgnored = limitInput.value === "" && views()[0].limit === undefined;
	limitInput.value = "1";
	limitInput.dispatchEvent(new Event("change"));
	menuButton(countMenu, "Copy to clipboard").click();
	await settle();
	const limitedCount = count(limitedView);
	const copiedResults = clipboard;
	const bodyPreserved = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(csv, ",").rows);
	const savedLimit = views()[0].limit;
	const otherViewLimit = views()[1].limit;
	await limitedView.onClose();
	const beforeClearView = await open();
	const reopenedCount = count(beforeClearView);
	const clearMenu = await openCountMenu(beforeClearView);
	menuButton(clearMenu, "Show all").click();
	await settle();
	const clearedCount = count(beforeClearView);
	const limitCleared = views()[0].limit === undefined;
	await beforeClearView.onClose();

	const transformedView = { ...view, default: true, limit: 1, hideRowNumbers: true };
	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [transformedView] }, ",");
	plugin.requestSave = activeView => { stored = activeView.getViewData(); };
	const rawView = await open();
	const visibleTasks = () => Array.from(rawView.contentEl.querySelectorAll("tr[data-row]:not(.is-filtered-out) td[data-col='0']"), cell => cell.textContent);
	rawView.openSearch();
	const rawSearch = rawView.contentEl.querySelector('input[aria-label="Find rows"]');
	rawSearch.value = "C";
	rawSearch.dispatchEvent(new Event("input"));
	const filteredBeforeOriginal = visibleTasks();
	const originalPicker = await openPicker(rawView);
	const footerButtons = Array.from(originalPicker.querySelectorAll(".super-csv-editor-view-footer button"), item => item.textContent);
	menuButton(originalPicker, "Original").click();
	const originalTitle = title(rawView);
	const originalRows = visibleTasks();
	const transformsHidden = Array.from(rawView.contentEl.querySelectorAll(".super-csv-editor-view-actions .super-csv-editor-view-transform"))
		.every(action => getComputedStyle(action).display === "none");
	const rowNumbersVisible = !!rawView.contentEl.querySelector(".is-gutter-cell");
	rawView.openSearch();
	const searchStaysClosed = rawView.contentEl.querySelector(".super-csv-editor-search").classList.contains("is-hidden");
	const rawCountMenu = await openCountMenu(rawView);
	const countLabelHidden = getComputedStyle(rawCountMenu.querySelector("label")).display === "none";
	menuButton(rawCountMenu, "Copy to clipboard").click();
	window.__click(rawView.contentEl.querySelector("tr[data-row='1'] td[data-col='0']"));
	rawView.editFocusedCell();
	const edit = window.__editor(rawView.contentEl);
	edit.value = "Edited D";
	window.__key(edit, { key: "Enter" });
	const bodyAfterEdit = parseCsv(stored, ",").rows;
	const savedViewsAfterEdit = views();
	await openPicker(rawView);
	const originalIsSelected = menuButton(originalPicker, "Original").getAttribute("aria-pressed") === "true";
	menuButton(originalPicker, "Pending").click();
	const returnedToSaved = visibleTasks();
	await rawView.onClose();
	const original = { filteredBeforeOriginal, footerButtons, originalTitle, originalRows, transformsHidden, rowNumbersVisible, searchStaysClosed, countLabelHidden, bodyAfterEdit, savedViewsAfterEdit, originalIsSelected, returnedToSaved };
	const repeatedColumns = "Name,Value,Value\nA,one,two\n";
	stored = stringifyCsv({ ...parseCsv(repeatedColumns, ","), savedViews: [{ name: "View", default: true }, { name: "Other" }] }, ",");
	const visibleColumns = csvView => Array.from(csvView.contentEl.querySelectorAll("thead th[data-col]"), cell => cell.dataset.col);
	const openProperties = async csvView => {
		const properties = csvView.contentEl.querySelector(".super-csv-editor-properties-menu");
		const opened = new Promise(resolve => properties.addEventListener("toggle", resolve, { once: true }));
		properties.open = true;
		await opened;
		return properties;
	};
	const formattedView = await open();
	const properties = await openProperties(formattedView);
	const checkboxes = Array.from(properties.querySelectorAll('input[type="checkbox"]'));
	const initiallyVisible = checkboxes.every(checkbox => checkbox.checked);
	checkboxes[2].click();
	checkboxes[0].click();
	await settle();
	const viewColumnsAfterHide = visibleColumns(formattedView);
	const persistedVisibilities = views()[0].hiddenColumns;
	const otherViewIgnoresVisibility = views()[1].hiddenColumns === undefined;
	await formattedView.onClose();
	const reopenedVisibility = await open();
	const viewColumnsOnReopen = visibleColumns(reopenedVisibility);
	const reopenedProperties = await openProperties(reopenedVisibility);
	const firstCheckbox = reopenedProperties.querySelector('input[type="checkbox"]');
	const checkboxRestored = !firstCheckbox.checked;
	firstCheckbox.click();
	await settle();
	const shownAgain = visibleColumns(reopenedVisibility);
	const moving = reopenedProperties.querySelector('[aria-label="Move column 2: Value"]');
	const target = firstCheckbox.closest(".super-csv-editor-properties-row");
	const destinationY = target.getBoundingClientRect().top + 1;
	moving.dispatchEvent(new DragEvent("dragstart", { dataTransfer: new DataTransfer() }));
	target.dispatchEvent(new DragEvent("dragover", { cancelable: true, clientY: destinationY }));
	const dropMarker = target.getAttribute("data-property-drop");
	target.dispatchEvent(new DragEvent("drop", { cancelable: true, clientY: destinationY }));
	await settle();
	const reorderedColumns = visibleColumns(reopenedVisibility);
	const savedOrder = views()[0].columnOrder;
	const firstPropertyAfterDrop = reopenedProperties.querySelector(".super-csv-editor-property-handle").getAttribute("aria-label");
	const reopenOrder = await open();
	const restoredColumnOrder = visibleColumns(reopenOrder);
	await reopenOrder.onClose();
	const originalMenu = await openPicker(reopenedVisibility);
	menuButton(originalMenu, "Original").click();
	const originalShowsAll = visibleColumns(reopenedVisibility);
	const originalHidesProperties = getComputedStyle(reopenedProperties).display === "none";
	const columnDataPreserved = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(repeatedColumns, ",").rows);
	await reopenedVisibility.onClose();
	const visibility = { initiallyVisible, viewColumnsAfterHide, persistedVisibilities, otherViewIgnoresVisibility, viewColumnsOnReopen, checkboxRestored, shownAgain, dropMarker, reorderedColumns, savedOrder, firstPropertyAfterDrop, restoredColumnOrder, originalShowsAll, originalHidesProperties, columnDataPreserved };

	const widthCsv = `A,B\nx,${"Wide cell ".repeat(12).trim()}\n`;
	stored = widthCsv;
	Object.assign(plugin.settings, { autoFitColumns: true, minColumnWidth: 64, maxColumnWidth: 220 });
	const widthView = await open();
	const widths = view => [...view.contentEl.querySelectorAll("col[data-col]")].map(col => Number.parseFloat(col.dataset.minWidth ?? col.style.width));
	const defaultsBeforeWidth = widths(widthView);
	const widthPicker = await openPicker(widthView);
	button(widthPicker, "Configure view: View").click();
	const fields = picker => [...picker.querySelectorAll(".super-csv-editor-view-widths input")];
	const setWidth = async (input, value) => {
		input.value = value;
		input.dispatchEvent(new Event("change"));
		await settle();
	};
	const [min, max] = fields(widthPicker);
	await setWidth(min, "110");
	await setWidth(max, "130");
	const custom = widths(widthView);
	await setWidth(max, "-1");
	const invalidWidthRejected = max.value === "130" && views()[0].maxColumnWidth === 130;
	await setWidth(max, "80");
	const maximumTakesPrecedence = widths(widthView);
	await setWidth(max, "0");
	const unlimited = widths(widthView)[1] > 220 && views()[0].maxColumnWidth === 0;
	await setWidth(max, "130");
	button(widthPicker, "Back to views").click();
	menuButton(widthPicker, "Original").click();
	const originalWidths = widths(widthView);
	await widthView.onClose();
	const reopenedWidths = await open();
	const reopenedCustom = widths(reopenedWidths);
	const reopenedWidthPicker = await openPicker(reopenedWidths);
	button(reopenedWidthPicker, "Configure view: View").click();
	const reopenedFields = fields(reopenedWidthPicker);
	const restoredFields = reopenedFields.map(field => field.value);
	for (const field of reopenedFields) await setWidth(field, "");
	const restoredDefaults = widths(reopenedWidths);
	const plainCsvRestored = stored === widthCsv;
	await reopenedWidths.onClose();
	const widthLimits = { defaultsBeforeWidth, custom, invalidWidthRejected, maximumTakesPrecedence, unlimited, originalWidths, reopenedCustom, restoredFields, restoredDefaults, plainCsvRestored };

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ ...view, default: true }, { name: "Other" }] }, ",");
	const filteredView = await open();
	const filteredRows = view => [...view.contentEl.querySelectorAll('tr[data-row]:not(.is-filtered-out) td[data-col="0"]')].map(cell => cell.textContent);
	const openFilter = async view => {
		const menu = view.contentEl.querySelector(".super-csv-editor-filter-menu");
		const toggled = new Promise(resolve => menu.addEventListener("toggle", resolve, { once: true }));
		menu.open = true;
		await toggled;
		return menu;
	};
	const pick = (menu, control, option) => {
		control.click();
		const query = menu.querySelector('.super-csv-editor-order-column-picker input[type="search"]');
		query.value = option;
		query.dispatchEvent(new Event("input"));
		menuButton(menu.querySelector(".super-csv-editor-order-column-results"), option).click();
	};
	const filterMenu = await openFilter(filteredView);
	const [allFilters, localFilters] = filterMenu.querySelectorAll(".super-csv-editor-filter-section");
	const legacyInMenu = button(localFilters, "Filter property").textContent === "Status" && localFilters.querySelector('input[aria-label="Filter value"]').value === "Pending";
	const addFilter = async (scope, column, operator, value) => {
		button(scope, "Add filter").click();
		const rule = [...scope.querySelectorAll(".super-csv-editor-filter-rule")].at(-1);
		pick(filterMenu, button(rule, "Filter property"), column);
		if (operator !== "Is") pick(filterMenu, button(rule, "Filter operator"), operator);
		const input = rule.querySelector('input[aria-label="Filter value"]');
		input.value = value;
		input.dispatchEvent(new Event("change"));
		await settle();
	};
	await addFilter(allFilters, "Priority", "Is less than", "3");
	const sharedAndLocal = filteredRows(filteredView);
	button(localFilters, "Add filter group").click();
	const nested = localFilters.querySelector(".super-csv-editor-filter-line > .super-csv-editor-filter-group");
	pick(filterMenu, button(nested, "Match mode"), "Any of the following are true");
	await addFilter(nested, "Task", "Is", "A");
	await addFilter(nested, "Task", "Is", "C");
	const localGroupSaved = views()[0].filters.items[1].mode === "any";
	const sharedGroup = views()[0].allViewFilters;
	const otherPicker = await openPicker(filteredView);
	menuButton(otherPicker, "Other").click();
	const sharedOnly = filteredRows(filteredView);
	const filterOriginal = await openPicker(filteredView);
	menuButton(filterOriginal, "Original").click();
	const originalUnfiltered = filteredRows(filteredView);
	await filteredView.onClose();
	const reopenedFilters = await open();
	const persistedFiltering = filteredRows(reopenedFilters);
	const reopenedMenu = await openFilter(reopenedFilters);
	button(reopenedMenu.querySelector(".super-csv-editor-filter-section"), "Remove filter").click();
	await settle();
	const removedShared = filteredRows(reopenedFilters);
	const filterBodyPreserved = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(csv, ",").rows);
	await reopenedFilters.onClose();
	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ ...view, default: true, allViewFilters: sharedGroup }] }, ",");
	const lastFilteredView = await open();
	const lastPicker = await openPicker(lastFilteredView);
	button(lastPicker, "Configure view: Pending").click();
	action(lastPicker, "Delete view");
	await settle();
	const sharedSurvivedDeletingView = title(lastFilteredView) === "View" && !!views()[0].allViewFilters && !views()[0].filter;
	await lastFilteredView.onClose();
	const savedFilters = { legacyInMenu, sharedAndLocal, localGroupSaved, sharedOnly, originalUnfiltered, persistedFiltering, removedShared, filterBodyPreserved, sharedSurvivedDeletingView };

	stored = "Task,Status\nA,Open\n";
	const tableView = await open();
	const { contentEl } = tableView;
	const addStripsAbsent = !contentEl.querySelector(".super-csv-editor-add-row, .super-csv-editor-add-col, .is-ghost-col");
	button(contentEl, "New").click();
	const newRow = parseCsv(stored, ",").rows[0];
	const columnMenu = contentEl.querySelector(".super-csv-editor-properties-menu");
	const openedProperties = new Promise(resolve => columnMenu.addEventListener("toggle", resolve, { once: true }));
	columnMenu.open = true;
	await openedProperties;
	button(columnMenu, "Add column").click();
	const headersAfterAdd = parseCsv(stored, ",").headers;
	await tableView.onClose();
	const addActions = { addStripsAbsent, newRow, headersAfterAdd };

	stored = `Task\n${"Wide value ".repeat(25).trim()}\n`;
	const singleView = await open();
	singleView.contentEl.style.width = "620px";
	const dimensions = (view, col) => {
		const scroll = view.contentEl.querySelector(".super-csv-editor-scroll");
		const header = view.contentEl.querySelector(`th[data-col="${col}"]`).getBoundingClientRect();
		const cell = view.contentEl.querySelector(`td[data-col="${col}"]`).getBoundingClientRect();
		const gutter = view.contentEl.querySelector("th.is-gutter-cell")?.getBoundingClientRect().width ?? 0;
		const edge = scroll.getBoundingClientRect().left + scroll.clientWidth;
		return { fills: Math.abs(header.right - edge) < 1 && Math.abs(cell.right - edge) < 1, gutter, width: header.width, scrolls: scroll.scrollWidth > scroll.clientWidth };
	};
	const singleWide = dimensions(singleView, 0);
	singleView.contentEl.style.width = "180px";
	const singleNarrow = dimensions(singleView, 0);
	await singleView.onClose();
	stored = stringifyCsv({ ...parseCsv("Task,Status\nA,Open\n", ","), savedViews: [{ name: "View", default: true, hideRowNumbers: true, hiddenColumns: [{ header: "Task", occurrence: 1 }] }] }, ",");
	const hiddenColumnView = await open();
	hiddenColumnView.contentEl.style.width = "620px";
	const oneVisible = dimensions(hiddenColumnView, 1);
	hiddenColumnView.contentEl.style.width = "320px";
	const oneVisibleMobileWidth = dimensions(hiddenColumnView, 1);
	const visibilityPicker = await openProperties(hiddenColumnView);
	visibilityPicker.querySelector('input[aria-label="Show column 1: Task"]').click();
	await settle();
	const twoVisible = dimensions(hiddenColumnView, 1);
	const firstColumn = dimensions(hiddenColumnView, 0);
	const expectedFirst = Number.parseFloat(hiddenColumnView.contentEl.querySelector('col[data-col="0"]').style.width);
	await hiddenColumnView.onClose();
	const singleColumn = { singleWide, singleNarrow, oneVisible, oneVisibleMobileWidth, lastColumnFills: twoVisible.fills && !twoVisible.scrolls && firstColumn.width === expectedFirst };

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ name: "Overview", default: true }, view, { name: "Original" }] }, ",");
	const beforeSelection = stored;
	const otherFile = { ...file, path: "other.csv", name: "other.csv" };
	app.vault.getAbstractFileByPath = path => [file, otherFile].find(candidate => candidate.path === path);
	let saveRequests = 0;
	app.workspace.requestSaveLayout = () => { saveRequests++; };
	const namedTab = await open();
	const originalTab = await open();
	menuButton(await openPicker(namedTab), "Pending").click();
	menuButton(await openPicker(originalTab), "Original").click();
	const roundTripState = tab => JSON.parse(JSON.stringify(tab.getState()));
	const states = [roundTripState(namedTab), roundTripState(originalTab)];
	await namedTab.onClose();
	await originalTab.onClose();
	const restoredNamed = new CsvView({ app }, plugin);
	const restoredOriginal = new CsvView({ app }, plugin);
	const applyState = (tab, state) => tab.setState(state, { history: false });
	await applyState(restoredNamed, states[0]);
	await applyState(restoredOriginal, states[1]);
	const restoredTabs = [title(restoredNamed), title(restoredOriginal)];
	const restoredRows = [filteredRows(restoredNamed), filteredRows(restoredOriginal)];
	await applyState(restoredNamed, { file: file.path, csvView: "Original" });
	const legacyOriginal = title(restoredNamed);
	await applyState(restoredNamed, { file: file.path, csvView: "Missing view" });
	const deletedFallback = title(restoredNamed);
	await applyState(restoredOriginal, { file: otherFile.path });
	const otherFileDefault = title(restoredOriginal);
	const layoutLeaves = { states, restoredTabs, restoredRows, legacyOriginal, deletedFallback, otherFileDefault, saveRequests, fileUnchanged: stored === beforeSelection };
	await restoredNamed.onClose();
	await restoredOriginal.onClose();

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ name: "Overview", default: true, sort: view.sort }, { name: "Other" }] }, ",");
	const contextView = await open();
	const headerItems = (tab, col) => {
		tab.contentEl.querySelector(`th[data-col="${col}"]`).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 }));
		return window.__MENUS__.at(-1).items;
	};
	const headerAction = (tab, col, name) => headerItems(tab, col).find(item => item.title === name).action();
	headerAction(contextView, 0, "Sort descending");
	await settle();
	const newSortOnTop = views()[0].sorts.map(rule => [rule.column, rule.direction]);
	headerAction(contextView, 2, "Sort descending");
	await settle();
	const existingSortPromoted = views()[0].sorts.map(rule => [rule.column, rule.direction]);
	const sortedByHeader = filteredRows(contextView);
	const toolbarSort = contextView.contentEl.querySelector('summary[aria-label="Sort"]').parentElement;
	const sortOpened = new Promise(resolve => toolbarSort.addEventListener("toggle", resolve, { once: true }));
	toolbarSort.open = true;
	await sortOpened;
	const toolbarSortColumns = [1, 2].map(index => button(toolbarSort, `Sort column ${index}`).textContent);
	toolbarSort.open = false;
	headerAction(contextView, 2, "Hide column");
	await settle();
	const contextHidden = visibleColumns(contextView);
	const contextProperties = await openProperties(contextView);
	const propertyUnchecked = !contextProperties.querySelector('input[aria-label="Show column 3: Priority"]').checked;
	menuButton(await openPicker(contextView), "Other").click();
	const otherStillOriginal = filteredRows(contextView).join() === "C,D,A,B" && visibleColumns(contextView).length === 3;
	menuButton(await openPicker(contextView), "Original").click();
	const originalHeaderMenu = headerItems(contextView, 0).map(item => item.title);
	const originalMenuIsRaw = !originalHeaderMenu.includes("Hide column") && originalHeaderMenu.includes("Sort file ascending") && originalHeaderMenu.includes("Sort file descending");
	const headerDataIntact = JSON.stringify(parseCsv(stored, ",").rows) === JSON.stringify(parseCsv(csv, ",").rows);
	await contextView.onClose();
	const headerMenus = { newSortOnTop, existingSortPromoted, sortedByHeader, toolbarSortColumns, contextHidden, propertyUnchecked, otherStillOriginal, originalMenuIsRaw, headerDataIntact };

	const rawSortCsv = "Task,Value,Value\r\nC,A,9\r\n\r\nD,B\r\nA,A,2\r\nB,A,8,extra";
	const rowsInFile = text => text.split("\r\n").slice(0, 6);
	const rawSortViews = [{ name: "Other", default: true, sort: { column: "Task", direction: "desc" } }];
	stored = stringifyCsv({ ...parseCsv(rawSortCsv, ","), savedViews: rawSortViews }, ",");
	const beforeRawSort = stored;
	const rawSortView = await open();
	menuButton(await openPicker(rawSortView), "Original").click();
	const fileSortMenu = rawSortView.contentEl.querySelector('summary[aria-label="Sort"]').parentElement;
	const fileSortOpened = new Promise(resolve => fileSortMenu.addEventListener("toggle", resolve, { once: true }));
	fileSortMenu.querySelector("summary").click();
	await fileSortOpened;
	const openFileSort = menuButton(fileSortMenu, "Sort CSV file");
	const applyInitiallyDisabled = openFileSort.disabled;
	for (const name of ["Value (2)", "Value (3)"]) {
		menuButton(fileSortMenu, "Add sort").click();
		menuButton(fileSortMenu, name).click();
		await settle();
	}
	button(fileSortMenu, "Sort direction 2").click();
	menuButton(fileSortMenu, "9 → 0").click();
	await settle();
	const draftUnchanged = stored === beforeRawSort;
	openFileSort.click();
	const toolbarReordered = rowsInFile(stored);
	const preservedView = views();
	const noFinalNewline = !stored.endsWith("\n");
	rawSortView.undo();
	const undoRestored = stored === beforeRawSort;
	rawSortView.redo();
	const redoReordered = rowsInFile(stored);
	headerAction(rawSortView, 2, "Sort file ascending");
	const headerReordered = rowsInFile(stored);
	await rawSortView.onClose();
	const reopenedRawSort = await open();
	menuButton(await openPicker(reopenedRawSort), "Original").click();
	const reopenedOrder = filteredRows(reopenedRawSort);
	await reopenedRawSort.onClose();
	const originalSort = { applyInitiallyDisabled, draftUnchanged, toolbarReordered, preservedView, noFinalNewline, undoRestored, redoReordered, headerReordered, reopenedOrder };

	stored = stringifyCsv({ ...parseCsv(csv, ","), savedViews: [{ name: "View", default: true, allViewFilters: sharedGroup }, { name: "Games" }, { name: "Media" }] }, ",");
	const viewOrderTab = await open();
	const orderPicker = await openPicker(viewOrderTab);
	const getOrder = picker => [...picker.querySelectorAll(".super-csv-editor-view-select")].map(row => row.textContent);
	const handle = button(orderPicker, "Move view: Media");
	const firstRow = button(orderPicker, "Move view: View").closest(".super-csv-editor-view-option");
	const dataTransfer = new DataTransfer();
	const drag = (node, kind) => node.dispatchEvent(new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer, clientY: firstRow.getBoundingClientRect().top + 1 }));
	drag(handle, "dragstart");
	drag(firstRow, "dragover");
	const marker = firstRow.getAttribute("data-property-drop");
	drag(firstRow, "drop");
	await settle();
	const draggedOrder = getOrder(orderPicker);
	const remainedDefault = title(viewOrderTab) === "View" && views().find(item => item.default).name === "View";
	const preservedSharedFilters = JSON.stringify(views()[0].allViewFilters) === JSON.stringify(sharedGroup) && views().slice(1).every(item => !item.allViewFilters);
	button(orderPicker, "Move view: Media").click();
	window.__MENUS__.at(-1).items.find(item => item.title === "Move down").action();
	await settle();
	const menuOrder = getOrder(orderPicker);
	const originalStaysBelow = [...orderPicker.querySelectorAll(".super-csv-editor-view-footer button")].map(item => item.textContent);
	await viewOrderTab.onClose();
	const reopenedViewOrder = await open();
	const reopenedOrderPicker = await openPicker(reopenedViewOrder);
	const reopenedViewNames = getOrder(reopenedOrderPicker);
	await reopenedViewOrder.onClose();
	const viewOrder = { marker, draggedOrder, remainedDefault, preservedSharedFilters, menuOrder, originalStaysBelow, reopenedViewNames };

	const resultsMenu = { beforeLimit, showAllInitiallyDisabled, invalidLimitIgnored, limitedCount, copiedResults, bodyPreserved, savedLimit, otherViewLimit, reopenedCount, clearedCount, limitCleared };
	const management = { freshTitle, firstIsDefault, renamed, withoutNumbers, added, separateNumbers, duplicate, defaults, reopenedTitle, hiddenOnReopen, afterDelete, rawUnchanged, oldTitle, copiedSettings, legacySort };
	return { initial, filtered, group, searched, clean, pasted, restored, appended, persisted, prepended, all, management, fileTab, resultsMenu, pickerLayout, original, visibility, widthLimits, savedFilters, addActions, singleColumn, layoutLeaves, headerMenus, originalSort, viewOrder };
}, { loadStyles: true }).then(result => {
	assert.deepEqual(result, {
		initial: ["C", "D", "A", "B"],
		filtered: ["A", "C"],
		group: "Pending",
		searched: ["C"],
		clean: true,
		pasted: [["Second", "Pending", "3"], ["D", "Done", "2"], ["First", "Pending", "1"], ["B", "Done", "5"], ["Third", "", ""]],
		restored: true,
		appended: ["", "Pending", ""],
		prepended: [["", "Pending", ""], ["C", "Pending", "3"], ["D", "Done", "2"], ["A", "Pending", "1"], ["B", "Done", "5"]],
		persisted: [{ name: "Pending", filter: { column: "Status", value: "Pending" }, sort: { column: "Priority", direction: "asc" }, group: "Status" }],
		all: ["C", "D", "A", "B"],
		viewOrder: { marker: "before", draggedOrder: ["Media", "View", "Games"], remainedDefault: true, preservedSharedFilters: true, menuOrder: ["View", "Media", "Games"], originalStaysBelow: ["Add view", "Original"], reopenedViewNames: ["View", "Media", "Games"] },
		headerMenus: {
			newSortOnTop: [["Task", "desc"], ["Priority", "asc"]],
			existingSortPromoted: [["Priority", "desc"], ["Task", "desc"]],
			sortedByHeader: ["B", "C", "D", "A"],
			toolbarSortColumns: ["Priority", "Task"],
			contextHidden: ["0", "1"],
			propertyUnchecked: true,
			otherStillOriginal: true,
			originalMenuIsRaw: true,
			headerDataIntact: true,
		},
		originalSort: {
			applyInitiallyDisabled: true,
			draftUnchanged: true,
			toolbarReordered: ["Task,Value,Value", "C,A,9", "", "B,A,8,extra", "A,A,2", "D,B"],
			preservedView: [{ name: "Other", default: true, sort: { column: "Task", direction: "desc" } }],
			noFinalNewline: true,
			undoRestored: true,
			redoReordered: ["Task,Value,Value", "C,A,9", "", "B,A,8,extra", "A,A,2", "D,B"],
			headerReordered: ["Task,Value,Value", "A,A,2", "", "B,A,8,extra", "C,A,9", "D,B"],
			reopenedOrder: ["A", "", "B", "C", "D"],
		},
		layoutLeaves: {
			states: [{ file: "tasks.csv", csvView: "Pending" }, { file: "tasks.csv", csvView: null }],
			restoredTabs: ["Pending", "Original"],
			restoredRows: [["A", "C"], ["C", "D", "A", "B"]],
			legacyOriginal: "Original (saved view)",
			deletedFallback: "Overview",
			otherFileDefault: "Overview",
			saveRequests: 2,
			fileUnchanged: true,
		},
		addActions: { addStripsAbsent: true, newRow: ["", ""], headersAfterAdd: ["Task", "Status", "New column"] },
		singleColumn: {
			singleWide: { fills: true, gutter: 46, width: 574, scrolls: false },
			singleNarrow: { fills: false, gutter: 46, width: 220, scrolls: true },
			oneVisible: { fills: true, gutter: 0, width: 620, scrolls: false },
			oneVisibleMobileWidth: { fills: true, gutter: 0, width: 320, scrolls: false },
			lastColumnFills: true,
		},
		savedFilters: { legacyInMenu: true, sharedAndLocal: ["A"], localGroupSaved: true, sharedOnly: ["D", "A"], originalUnfiltered: ["C", "D", "A", "B"], persistedFiltering: ["A"], removedShared: ["A", "C"], filterBodyPreserved: true, sharedSurvivedDeletingView: true },
		widthLimits: { defaultsBeforeWidth: [64, 220], custom: [110, 130], invalidWidthRejected: true, maximumTakesPrecedence: [80, 80], unlimited: true, originalWidths: [64, 220], reopenedCustom: [110, 130], restoredFields: ["110", "130"], restoredDefaults: [64, 220], plainCsvRestored: true },
		visibility: {
			initiallyVisible: true,
			viewColumnsAfterHide: ["1"],
			persistedVisibilities: [{ header: "Value", occurrence: 2 }, { header: "Name", occurrence: 1 }],
			otherViewIgnoresVisibility: true,
			viewColumnsOnReopen: ["1"],
			checkboxRestored: true,
			shownAgain: ["0", "1"],
			dropMarker: "before",
			reorderedColumns: ["1", "0"],
			savedOrder: [{ header: "Value", occurrence: 1 }, { header: "Name", occurrence: 1 }, { header: "Value", occurrence: 2 }],
			firstPropertyAfterDrop: "Move column 2: Value",
			restoredColumnOrder: ["1", "0"],
			originalShowsAll: ["0", "1", "2"],
			originalHidesProperties: true,
			columnDataPreserved: true,
		},
		original: {
			filteredBeforeOriginal: ["C"],
			footerButtons: ["Add view", "Original"],
			originalTitle: "Original",
			originalRows: ["C", "D", "A", "B"],
			transformsHidden: true,
			rowNumbersVisible: true,
			searchStaysClosed: true,
			countLabelHidden: true,
			bodyAfterEdit: [["C", "Pending", "3"], ["Edited D", "Done", "2"], ["A", "Pending", "1"], ["B", "Done", "5"]],
			savedViewsAfterEdit: [{ name: "Pending", filter: { column: "Status", value: "Pending" }, sort: { column: "Priority", direction: "asc" }, group: "Status", default: true, limit: 1, hideRowNumbers: true }],
			originalIsSelected: true,
			returnedToSaved: ["A"],
		},
		fileTab: { title: "tasks.csv", icon: "table", inlineTitle: false, closed: "rgba(0, 0, 0, 0)", open: "rgb(35, 40, 45)" },
		pickerLayout: {
			width: 194,
			searchFocused: true,
			searchHasIcon: true,
			selectedBackground: "rgb(35, 40, 45)",
			selectedBorder: "rgb(70, 100, 230)",
			configureBackground: "rgba(0, 0, 0, 0)",
			canFilter: true,
		},
		resultsMenu: {
			beforeLimit: "2 rows",
			showAllInitiallyDisabled: true,
			invalidLimitIgnored: true,
			limitedCount: "1 row",
			copiedResults: "| Task | Status | Priority |\n| --- | --- | --- |\n| A | Pending | 1 |",
			bodyPreserved: true,
			savedLimit: 1,
			otherViewLimit: undefined,
			reopenedCount: "1 row",
			clearedCount: "2 rows",
			limitCleared: true,
		},
		management: {
			freshTitle: "View",
			firstIsDefault: true,
			renamed: "Overview",
			withoutNumbers: true,
			added: "View",
			separateNumbers: true,
			duplicate: { name: "Overview copy", hideRowNumbers: true },
			defaults: ["Overview copy"],
			reopenedTitle: "Overview copy",
			hiddenOnReopen: true,
			afterDelete: [["Overview", true], ["View", false]],
			rawUnchanged: true,
			oldTitle: "View",
			copiedSettings: { name: "Pending copy", filter: { column: "Status", value: "Pending" }, sort: { column: "Priority", direction: "asc" }, group: "Status" },
			legacySort: { column: "Priority", direction: "asc" },
		},
	});
	console.log("Saved views kept filtered rows, paste, undo, new rows and file order consistent.");
}).catch(error => { console.error(error); process.exitCode = 1; });
