
"use strict";
const assert = require("node:assert/strict");
const { withGrid } = require("./browser.cjs");

withGrid(async () => {
	const { CsvSaveQueue, GridController } = window.__GRID__;
	const before = "TITLE\nOriginal\n";
	const file = { path: "Logs.csv", name: "Logs.csv" };
	let stored = before;
	let release;
	const firstWrite = new Promise(resolve => { release = resolve; });
	const writes = [];
	const errors = [];
	let grid;
	let reloadWhileWriting;
	const saves = new CsvSaveQueue({
		async process(_, update) {
			writes.push(update(stored));
			if (writes.length === 1) {
				await firstWrite;
				stored = writes[0];
				reloadWhileWriting = grid.reload(stored);
			} else stored = writes.at(-1);
			return stored;
		},
	}, message => errors.push(message));
	const open = () => {
		const host = document.body.createDiv();
		const controller = new GridController(host, window.__APP__, {
			onChange: () => { void saves.save(controller); },
			getSourcePath: () => file.path,
		});
		controller.file = file;
		controller.mount();
		controller.loadText(stored, ",");
		return { controller, host };
	};
	const edit = (host, value) => {
		const cell = window.__cell(host, 0, 0);
		window.__click(cell);
		cell.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
		const editor = window.__editor(host);
		editor.value = value;
		editor.dispatchEvent(new Event("input", { bubbles: true }));
		const countWhileTyping = writes.length;
		window.__key(editor, { key: "Enter" });
		return countWhileTyping;
	};
	const active = open();
	grid = active.controller;
	const whileTyping = edit(active.host, "Changed");
	const afterCommit = writes.slice();
	grid.undo();
	release();
	await saves.save(grid);
	const undo = { stored, writes: writes.slice(), dirty: grid.isDirty(), reloadWhileWriting };

	stored = "TITLE\nExternal change\n";
	edit(active.host, "My edit");
	await saves.save(grid);
	const conflict = { stored, cell: grid.getTable().rows[0][0], dirty: grid.isDirty(), notified: errors.some(message => message.includes("CSV data changed")) };
	grid.dispose();
	// Embedded grids are disposed synchronously while the vault may still be writing.
	let resume;
	const delayed = new Promise(resolve => { resume = resolve; });
	const pending = new CsvSaveQueue({
		async process(_, update) {
			await delayed;
			stored = update(stored);
			return stored;
		},
	}, message => errors.push(message));
	const host = document.body.createDiv();
	const closing = new GridController(host, window.__APP__, {
		onChange: () => { void pending.save(closing); }, getSourcePath: () => file.path,
	});
	closing.file = file;
	closing.mount();
	closing.loadText(stored, ",");
	edit(host, "First");
	edit(host, "Last");
	const flushed = pending.save(closing);
	closing.dispose();
	resume();
	await flushed;
	return { whileTyping, afterCommit, undo, conflict, closed: stored };
}).then(result => {
	assert.equal(result.closed, "TITLE\nLast\n");
	assert.equal(result.whileTyping, 0);
	assert.deepEqual(result.afterCommit, ["TITLE\nChanged\n"]);
	assert.deepEqual(result.undo, {
		stored: "TITLE\nOriginal\n",
		writes: ["TITLE\nChanged\n", "TITLE\nOriginal\n"],
		dirty: false,
		reloadWhileWriting: false,
	});
	assert.deepEqual(result.conflict, {
		stored: "TITLE\nExternal change\n",
		cell: "My edit",
		dirty: true,
		notified: true,
	});
	console.log("A confirmed edit writes immediately, undo survives an in-flight write, and external changes stay on disk.");
}).catch(error => { console.error(error); process.exitCode = 1; });
