"use strict";
const assert = require("node:assert/strict");
const path = require("node:path");
const { DOM_SHIM, PAGE_HELPERS, buildBundle, PLAYWRIGHT, CHROME, BUNDLE } = require("./browser.cjs");

(async () => {
	buildBundle();
	const { chromium } = require(PLAYWRIGHT);
	const browser = await chromium.launch({ executablePath: CHROME });
	try {
		const page = await browser.newPage({ viewport: { width: 320, height: 560 }, isMobile: true, hasTouch: true });
		page.setDefaultTimeout(3000);
		await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1">');
		await page.addStyleTag({ path: path.resolve(__dirname, "../../styles.css") });
		await page.addStyleTag({ content: `
			:root { --font-ui-small: 13px; --font-ui-smaller: 12px; --icon-size: 16px; --icon-l: 18px; --touch-size-m: 44px; }
			body { margin: 0; }
		` });
		await page.addScriptTag({ path: BUNDLE });
		await page.addScriptTag({ content: DOM_SHIM + PAGE_HELPERS });
		await page.evaluate(async () => {
			const app = window.__APP__;
			let csv = "Name,Status,Start,A deliberately long heading that needs additional space in the properties menu\nB,Done,2026-05-02,X\nA,Open,2026-05-01,Y\n";
			app.vault.read = async () => csv;
			app.vault.modify = async (_, text) => { csv = text; };
			const view = new window.__GRID__.CsvView({ app }, {
				settings: { delimiter: "," },
				requestSave: source => { csv = source.getViewData(); },
			});
			view.registerDomEvent = (target, type, listener) => target.addEventListener(type, listener);
			view.file = { path: "demo.csv", name: "demo.csv" };
			await view.onLoadFile(view.file);
		});

		const sort = page.locator('summary[aria-label="Sort"]');
		const count = page.locator(".super-csv-editor-view-count");
		const toolbar = page.locator(".super-csv-editor-toolbar");
		const pane = page.locator(".super-csv-editor-window");
		const controls = toolbar.locator(".super-csv-editor-view-actions > button, .super-csv-editor-view-actions > details > summary");
		const labels = controls.locator(".super-csv-editor-search-button-label");
		const visibleLabels = () => labels.evaluateAll(elements => elements.filter(element => getComputedStyle(element).display !== "none").length);
		await page.setViewportSize({ width: 900, height: 560 });
		assert.equal(await visibleLabels(), 6);
		await pane.evaluate(el => { el.style.width = "473px"; });
		assert.equal(await visibleLabels(), 0);
		assert.equal(await toolbar.evaluate(el => el.scrollWidth === el.clientWidth), true);
		const compactControls = await controls.evaluateAll(elements => elements.map(element => ({ name: element.getAttribute("aria-label"), tooltip: element.getAttribute("title"), top: Math.round(element.getBoundingClientRect().top) })));
		assert.deepEqual(compactControls.map(control => control.name), ["Sort", "Group", "Filter", "Properties", "Search this sheet", "New"]);
		assert.ok(compactControls.every(control => control.tooltip === control.name));
		assert.equal(new Set(compactControls.map(control => control.top)).size, 1);
		const pickerBounds = await page.getByLabel("Choose a view").boundingBox();
		const countBounds = await count.boundingBox();
		const sortBounds = await sort.boundingBox();
		assert.ok(pickerBounds.x < countBounds.x && countBounds.x + countBounds.width < sortBounds.x);
		const centerY = bounds => bounds.y + bounds.height / 2;
		assert.ok(Math.abs(centerY(countBounds) - centerY(sortBounds)) < 5);
		assert.equal(await count.textContent(), "2 rows");

		await pane.evaluate(el => { el.style.width = "178px"; el.style.height = "190px"; });
		const allControls = toolbar.locator(".super-csv-editor-view-context > details > summary, .super-csv-editor-view-actions > button, .super-csv-editor-view-actions > details > summary");
		const narrowBounds = await allControls.evaluateAll(elements => elements.map(element => {
			const { left, right, top, height } = element.getBoundingClientRect();
			return { left, right, center: top + height / 2 };
		}));
		assert.equal(narrowBounds.length, 8);
		assert.ok(narrowBounds.every((bounds, index) => bounds.left >= 0 && bounds.right <= 178 &&
			Math.abs(bounds.center - narrowBounds[0].center) <= 1 && (!index || narrowBounds[index - 1].right <= bounds.left + 0.1)));
		assert.equal(await pane.locator(".super-csv-editor-window-main .super-csv-editor-status").isVisible(), false);
		assert.equal(await pane.locator(".super-csv-editor-links").isVisible(), false);
		const gridScroll = pane.locator(".super-csv-editor-scroll");
		assert.ok((await gridScroll.boundingBox()).height >= 140);
		assert.ok(await gridScroll.evaluate(el => { el.scrollLeft = 50; const moved = el.scrollLeft > 0; el.scrollLeft = 0; return moved; }));
		await count.click();
		const countPopup = pane.locator(".super-csv-editor-row-count-popup");
		await countPopup.getByText("2 rows", { exact: true }).waitFor();
		const countPopupBounds = await countPopup.boundingBox();
		assert.ok(countPopupBounds.x >= 0 && countPopupBounds.x + countPopupBounds.width <= 178);
		await count.press("Escape");
		await page.getByLabel("Choose a view").click();
		await page.getByRole("searchbox", { name: "Find a view" }).waitFor();
		await page.getByRole("searchbox", { name: "Find a view" }).press("Escape");
		await toolbar.getByRole("button", { name: "Search this sheet" }).click();
		await pane.getByRole("textbox", { name: "Find rows" }).fill("B");
		const findBounds = await pane.getByRole("textbox", { name: "Find rows" }).boundingBox();
		assert.ok(findBounds.x >= 0 && findBounds.width >= 100 && findBounds.x + findBounds.width <= 178);
		await pane.getByRole("textbox", { name: "Find rows" }).press("Escape");
		await pane.evaluate(el => { el.style.removeProperty("height"); });
		await pane.evaluate(el => { el.style.removeProperty("width"); });
		assert.equal(await visibleLabels(), 6);
		const hostTheme = await page.addStyleTag({ content: `
			:root { --background-primary: rgb(28, 28, 28); --background-secondary: rgb(38, 38, 38); }
			.workspace-leaf-content > .view-content {
				box-sizing: border-box;
				padding: 12px;
				background-color: var(--background-primary);
			}
			.workspace-leaf-content.is-sidebar > .view-content { background-color: var(--background-secondary); }
			.cg-note-toolbar-bar-container { padding-inline: 32px; }
		` });
		await pane.evaluate(el => {
			const leaf = document.createElement("div");
			leaf.className = "workspace-leaf-content is-sidebar";
			leaf.dataset.type = "super-csv-editor-view";
			leaf.style.width = "200px";
			el.before(leaf);
			el.classList.add("view-content");
			leaf.appendChild(el);
		});
		const paneGeometry = () => pane.evaluate(el => ({ padding: getComputedStyle(el).padding, grid: el.querySelector(".super-csv-editor-scroll").clientWidth }));
		assert.deepEqual(await paneGeometry(), { padding: "0px", grid: 200 });
		const gridPalette = () => pane.evaluate(el => ({
			pane: getComputedStyle(el).backgroundColor,
			header: getComputedStyle(el.querySelector("th.is-header-cell")).backgroundColor,
			rows: getComputedStyle(el.querySelector(".super-csv-editor-grid")).backgroundColor,
		}));
		const palette = { header: "rgb(38, 38, 38)", rows: "rgb(28, 28, 28)" };
		assert.deepEqual(await gridPalette(), { ...palette, pane: palette.header });
		const toolbarPadding = await pane.evaluate(el => {
			const leaf = el.parentElement;
			const addNoteToolbar = (parent, position, mode) => {
				const bar = document.createElement("div");
				bar.className = "cg-note-toolbar-bar-container";
				bar.dataset.tbarPosition = position;
				bar.dataset.ntbMeta = mode;
				parent.prepend(bar);
				return getComputedStyle(bar).paddingInline;
			};
			const otherLeaf = document.createElement("div");
			otherLeaf.className = "workspace-leaf-content";
			otherLeaf.dataset.type = "markdown";
			leaf.after(otherLeaf);
			const result = [addNoteToolbar(leaf, "top", "center-even-wide-nowrap"), addNoteToolbar(leaf, "top", "center-even"), addNoteToolbar(leaf, "bottom", "wide"), addNoteToolbar(otherLeaf, "top", "wide")];
			otherLeaf.remove();
			return result;
		});
		assert.deepEqual(toolbarPadding, ["0px", "32px", "32px", "32px"]);
		await pane.evaluate(el => {
			el.parentElement.style.width = "620px";
			el.parentElement.classList.remove("is-sidebar");
		});
		assert.deepEqual(await paneGeometry(), { padding: "0px", grid: 620 });
		assert.deepEqual(await gridPalette(), { ...palette, pane: palette.rows });
		await pane.evaluate(el => {
			const leaf = el.parentElement;
			leaf.before(el);
			el.classList.remove("view-content");
			leaf.remove();
		});
		await hostTheme.evaluate(el => el.remove());
		await page.setViewportSize({ width: 320, height: 560 });
		const metrics = locator => locator.evaluate(el => ({
			font: getComputedStyle(el).fontSize,
			icon: getComputedStyle(el).getPropertyValue("--icon-size").trim(),
		}));
		assert.deepEqual(await metrics(sort), { font: "13px", icon: "16px" });
		assert.equal((await metrics(count)).font, "12px");

		await page.evaluate(() => document.body.classList.add("is-mobile"));
		assert.deepEqual(await metrics(sort), { font: "13px", icon: "18px" });
		assert.equal(await visibleLabels(), 0);
		assert.equal(await toolbar.evaluate(el => el.scrollWidth === el.clientWidth), true);
		const countLabel = count.locator(".super-csv-editor-view-count-label");
		const viewLabel = page.getByLabel("Choose a view").locator("span:nth-child(2)").first();
		const savedCount = await countLabel.textContent();
		await countLabel.evaluate(el => { el.textContent = "28073 rows"; });
		const pickerLabel = await viewLabel.textContent();
		await viewLabel.evaluate(el => { el.textContent = "Logs"; });
		for (const width of [430, 393, 360, 320, 300, 280, 240]) {
			await page.setViewportSize({ width, height: 560 });
			const buttons = await allControls.evaluateAll(elements => elements.map(el => {
				const { left, right, top, height } = el.getBoundingClientRect();
				return { left, right, center: top + height / 2, height };
			}));
			assert.equal(buttons.length, 8);
			assert.ok(buttons.every((bounds, i) => bounds.left >= 0 && bounds.right <= width &&
				Math.abs(bounds.center - buttons[0].center) <= 1 && bounds.height >= 44 &&
				(!i || buttons[i - 1].right <= bounds.left + 0.1)), JSON.stringify({ width, buttons }));
			assert.equal(await toolbar.evaluate(el => el.scrollWidth === el.clientWidth), true);
			assert.equal(await countLabel.isVisible(), width >= 320);
			if (width >= 320) assert.equal(await viewLabel.evaluate(el => el.scrollWidth <= el.clientWidth), true);
		}
		await countLabel.evaluate((el, value) => { el.textContent = value; }, savedCount);
		await viewLabel.evaluate((el, value) => { el.textContent = value; }, pickerLabel);
		await count.tap();
		await pane.locator(".super-csv-editor-row-count-popup").getByText("2 rows", { exact: true }).waitFor();
		await count.press("Escape");
		await page.setViewportSize({ width: 320, height: 560 });
		await sort.tap();
		await page.getByRole("button", { name: "Add sort" }).tap();
		const search = page.getByRole("searchbox", { name: "Find a column" });
		assert.ok((await search.boundingBox()).height >= 44);
		assert.equal((await metrics(search)).font, "16px");
		await search.fill("Start");
		await page.getByRole("button", { name: "Start", exact: true }).tap();
		await page.waitForFunction(() => document.querySelector('[aria-label="Sort column 1"]')?.textContent === "Start");
		const dateDirection = page.getByLabel("Sort direction 1");
		assert.equal(await dateDirection.textContent(), "Old to new");
		await dateDirection.tap();
		await page.getByRole("searchbox", { name: "Find a direction" }).fill("New to");
		await page.getByRole("button", { name: "New to old", exact: true }).tap();
		await page.waitForFunction(() => document.querySelector('[aria-label="Sort direction 1"]')?.textContent === "New to old");
		const removeSort = await page.getByRole("button", { name: "Remove sort rule 1" }).boundingBox();
		assert.ok(removeSort.width >= 44 && removeSort.x + removeSort.width <= 320);
		const group = page.locator('summary[aria-label="Group"]');
		await group.tap();
		await page.getByRole("button", { name: "Group column" }).tap();
		await search.fill("Status");
		await page.getByRole("button", { name: "Status", exact: true }).tap();
		await page.waitForFunction(() => document.querySelector('[aria-label="Group column"]')?.textContent === "Status");
		const remove = await page.getByRole("button", { name: "Remove grouping" }).boundingBox();
		assert.ok(remove.width >= 44 && remove.height >= 44 && remove.x + remove.width <= 320);
		const filter = page.locator('summary[aria-label="Filter"]');
		await filter.tap();
		const filterPopup = page.locator(".super-csv-editor-filter-popup");
		await filterPopup.getByText("All views", { exact: true }).waitFor();
		assert.ok((await filterPopup.boundingBox()).width <= 304);
		const shared = filterPopup.locator(".super-csv-editor-filter-section").first();
		await shared.getByRole("button", { name: "Add filter", exact: true }).tap();
		await shared.getByRole("button", { name: "Filter property" }).tap();
		await filterPopup.getByRole("searchbox", { name: "Find a column" }).fill("Name");
		await filterPopup.getByRole("button", { name: "Name", exact: true }).tap();
		await shared.getByRole("button", { name: "Filter operator" }).tap();
		await filterPopup.getByRole("searchbox", { name: "Find an operator" }).fill("not empty");
		await filterPopup.getByRole("button", { name: "Is not empty", exact: true }).tap();
		await page.waitForFunction(() => document.querySelector(".super-csv-editor-filter-menu")?.classList.contains("has-filter"));
		assert.equal(await filterPopup.locator(".super-csv-editor-filter-scroll").evaluate(el => el.scrollWidth === el.clientWidth), true);
		const properties = page.locator('summary[aria-label="Properties"]');
		await properties.tap();
		const popup = page.locator(".super-csv-editor-properties-popup");
		assert.ok((await popup.boundingBox()).width <= 304);
		assert.equal(await popup.locator(".super-csv-editor-properties-list").evaluate(el => el.scrollWidth === el.clientWidth), true);
		const headerIcon = page.locator('th[data-col="2"] .super-csv-editor-column-heading-icon');
		assert.equal(await headerIcon.getAttribute("data-icon"), "clock");
		assert.equal(await popup.getByRole("button", { name: "Move column 3: Start" }).getAttribute("data-icon"), await headerIcon.getAttribute("data-icon"));
		await popup.getByRole("searchbox", { name: "Find a column" }).fill("status");
		assert.equal(await popup.getByRole("checkbox").count(), 1);
		const editStatus = popup.getByRole("button", { name: "Edit column 2: Status" });
		const editBounds = await editStatus.boundingBox();
		assert.ok(editBounds.width >= 44 && editBounds.height >= 44 && editBounds.x + editBounds.width <= 320);
		await editStatus.tap();
		assert.equal(await popup.getByRole("textbox", { name: "Column name" }).inputValue(), "Status");
		await popup.getByRole("button", { name: "Back to properties" }).tap();
		await popup.getByRole("button", { name: "Status", exact: true }).tap();
		await page.waitForFunction(() => !document.querySelector('thead th[data-col="1"]'));
		await popup.getByRole("searchbox", { name: "Find a column" }).fill("");
		await popup.getByRole("button", { name: "Move column 1: Name" }).tap();
		await page.evaluate(() => window.__MENUS__.at(-1).items.find(action => action.title === "Move down").action());
		await page.waitForFunction(() => document.querySelector(".super-csv-editor-property-handle")?.getAttribute("aria-label") === "Move column 2: Status");
		await popup.getByRole("button", { name: "Add button" }).tap();
		const buttonDialog = page.locator("dialog.super-csv-editor-button-dialog");
		assert.equal(await buttonDialog.isVisible(), true);
		await page.touchscreen.tap(4, 4);
		await buttonDialog.waitFor({ state: "hidden" });
		assert.equal(await popup.isVisible(), false);
		const viewPicker = page.getByLabel("Choose a view");
		await viewPicker.tap();
		await page.getByRole("button", { name: "Configure view: View" }).tap();
		const maxWidth = page.getByRole("textbox", { name: "Max width (px)" });
		assert.equal(await maxWidth.getAttribute("inputmode"), "numeric");
		const widthBounds = await maxWidth.boundingBox();
		assert.ok(widthBounds.height >= 44 && widthBounds.x + widthBounds.width <= 320);
		await maxWidth.fill("90");
		await maxWidth.press("Enter");
		await page.waitForFunction(() => document.querySelector('col[data-col="3"]')?.dataset.minWidth === "90");
		await page.getByRole("button", { name: "Back to views" }).tap();
		await page.getByRole("button", { name: "Original", exact: true }).tap();
		assert.match(await viewPicker.textContent(), /Original/);
		assert.equal(await sort.isVisible(), true);
		assert.equal(await properties.isVisible(), false);
		assert.equal(await page.locator('thead th[data-col="1"]').count(), 1);
		assert.equal(await count.textContent(), "2 rows");
		await sort.tap();
		await page.getByRole("button", { name: "Add sort" }).tap();
		await page.getByRole("button", { name: "Name", exact: true }).tap();
		const sortFile = page.getByRole("button", { name: "Sort CSV file" });
		const fileSortBounds = await sortFile.boundingBox();
		assert.ok(fileSortBounds.height >= 44 && fileSortBounds.x >= 0 && fileSortBounds.x + fileSortBounds.width <= 320);
		await sortFile.tap();
		assert.deepEqual(await pane.locator('tr[data-row] td[data-col="0"]').allTextContents(), ["A", "B"]);
		await viewPicker.tap();
		await page.getByRole("button", { name: "Add view", exact: true }).tap();
		await page.getByRole("button", { name: "Back to views" }).tap();
		const moveView = page.getByRole("button", { name: "Move view: View 2" });
		const moveViewBounds = await moveView.boundingBox();
		assert.ok(moveViewBounds.width >= 44 && moveViewBounds.height >= 44);
		await moveView.tap();
		await page.evaluate(() => window.__MENUS__.at(-1).items.find(action => action.title === "Move up").action());
		await page.waitForFunction(() => document.querySelector(".super-csv-editor-view-select")?.textContent === "View 2");
		console.log("Toolbar theme metrics and touch flows passed at 320 px.");
	} finally {
		await browser.close();
	}
})().catch(error => { console.error(error); process.exitCode = 1; });
