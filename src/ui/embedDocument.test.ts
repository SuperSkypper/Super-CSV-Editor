import { it } from "node:test";
import assert from "node:assert/strict";
import { acquireEmbedFile, invalidateEmbedFile, releaseEmbedFile } from "./embedDocument.ts";
import { setCell } from "../parser/table.ts";

it("shares reads, parsing and sorting while isolating cell edits and releasing the last reference", async () => {
	const file = { path: "log.csv" };
	const first = acquireEmbedFile(file);
	const second = acquireEmbedFile(file);
	let reads = 0;
	const read = () => {
		reads++;
		return Promise.resolve("id,name\n2,b\n1,a");
	};
	const [a, b] = await Promise.all([first.document("auto", read), second.document("auto", read)]);
	assert.equal(reads, 1);
	assert.equal(a, b);
	const sort = { column: "id", direction: "asc" } as const;
	const table = a.tableFor(sort);
	assert.equal(table, b.tableFor(sort));
	assert.deepEqual(setCell(table, 0, 1, "new").rows[0], ["1", "new"]);
	assert.deepEqual(b.tableFor(sort).rows[0], ["1", "a"]);
	assert.deepEqual(a.tableFor().rows[0], ["2", "b"]);
	releaseEmbedFile(file);
	assert.equal(await second.document("auto", read), a);
	releaseEmbedFile(file);
	assert.notEqual(await acquireEmbedFile(file).document("auto", read), a);
	assert.equal(reads, 2);
	releaseEmbedFile(file);
});

it("discards a read superseded by a vault modification", async () => {
	const file = { path: "log.csv" };
	const entry = acquireEmbedFile(file);
	let finish!: (value: string) => void;
	const pending = entry.document(",", () => new Promise(resolve => { finish = resolve; }));
	invalidateEmbedFile(file);
	const latest = await entry.document(",", () => Promise.resolve("x\nnew"));
	finish("x\nold");
	assert.equal(await pending, latest);
	releaseEmbedFile(file);
});
