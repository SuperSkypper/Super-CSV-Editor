"use strict";
// On mobile there is no Ctrl/Cmd to hold, so a tap on a wikilink inside a cell
// must open it (the way a tap on a link opens a note in reading view). Desktop
// keeps plain click for cell selection and Ctrl/Cmd for links. The cell menu
// also offers "Open link" for right-click and long-press.
//
//   node test/harness/check-mobile-wikilinks.cjs
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const csv = "Title,Link\nA,[[Note]]\nB,[[Other|alias]]\n";
	const opened = [];
	window.__APP__.workspace.openLinkText = (linktext, sourcePath, newLeaf, options) => {
		opened.push({ linktext, sourcePath, newLeaf, type: options?.eState?.type });
	};
	const { grid, el } = window.__mk(csv);
	const link = el.querySelector("a.super-csv-editor-wikilink");
	const clickLink = (init = {}) =>
		link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0, ...init }));

	// Desktop: a plain click selects the cell and must NOT open the note.
	clickLink();
	const desktopPlain = opened.length;
	// Desktop: Ctrl/Cmd+click still opens.
	clickLink({ ctrlKey: true });
	const desktopCtrl = opened.at(-1)?.linktext;

	// Mobile: a plain tap opens it, with the explicit markdown view type.
	window.__MOBILE__ = true;
	link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
	const mobileTap = opened.at(-1);
	// A cell without a link still just selects on tap.
	const beforePlain = opened.length;
	const plain = el.querySelectorAll("tr[data-row] td[data-col='0']")[0];
	plain.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
	const mobilePlainTapsOpen = opened.length - beforePlain;

	// Long-press / right-click on a link offers "Open link" before "Copy link".
	window.__MOBILE__ = false;
	const before = opened.length;
	link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
	const items = window.__MENUS__.at(-1).items.map(item => item.title);
	const openItem = window.__MENUS__.at(-1).items.find(item => item.title === "Open link");
	openItem?.action?.();
	const openedFromMenu = opened.length > before ? opened.at(-1)?.linktext : undefined;
	grid.dispose();
	return { desktopPlain, desktopCtrl, mobileTap, mobilePlainTapsOpen, items: items.slice(0, 2), openedFromMenu };
}).then(result => {
	const assert = require("node:assert/strict");
	assert.equal(result.desktopPlain, 0, "plain click on desktop must select, not open");
	assert.equal(result.desktopCtrl, "Note");
	assert.deepEqual(result.mobileTap, { linktext: "Note", sourcePath: "grid.csv", newLeaf: false, type: "markdown" });
	assert.equal(result.mobilePlainTapsOpen, 0, "a tap off the link must not open it");
	assert.deepEqual(result.items, ["Open link", "Copy link"]);
	assert.equal(result.openedFromMenu, "Note");
	console.log("ok   mobile tap opens wikilinks; desktop still selects on plain click");
}).catch(error => {
	console.error("FAIL", error.message);
	process.exit(1);
});
