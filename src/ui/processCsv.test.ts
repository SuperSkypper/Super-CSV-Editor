import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { TFile } from "obsidian";
import { parseCsv, preserveCsvViews, writeCsvViews } from "../parser/csv.ts";
import { processCsv, type CsvWriteVault } from "./processCsv.ts";

function csvFile(): TFile {
	// The Node harness has no Obsidian TFile constructor.
	// eslint-disable-next-line obsidianmd/no-tfile-tfolder-cast
	return { name: "logs.csv", path: "logs.csv" } as TFile;
}

void test("desktop CSV saves keep rows and Views through failed and concurrent writes", async () => {
	const folder = await fs.promises.mkdtemp(join(tmpdir(), "super-csv-save-"));
	const destination = join(folder, "logs.csv");
	const file = csvFile();
	const views = [{ name: "Logs" }, { name: "Games" }];
	const data = "Title,Type\n" + "Game session,Games\n".repeat(180_000);
	const original = writeCsvViews(data, parseCsv(data, ","), ",", views);
	const update = (text: string) => preserveCsvViews(text, data + "New entry,Games\n", ",");
	const require = createRequire(import.meta.url);
	let failure: "partial" | "replace" | undefined;
	let reconciliations = 0;
	const desktopFs = {
		...fs,
		promises: {
			...fs.promises,
			async open(path: string, flags: string) {
				const handle = await fs.promises.open(path, flags);
				if (failure !== "partial") return handle;
				return {
					async writeFile(bytes: Buffer) {
						await handle.writeFile(bytes.subarray(0, 1_572_864));
						throw new Error("interrupted write");
					},
					close: () => handle.close(),
				};
			},
		},
		renameSync(from: string, to: string) {
			if (failure === "replace") throw new Error("replacement failed");
			fs.renameSync(from, to);
		},
	};
	const vault = {
		adapter: {
			getFullPath: () => destination,
			queue: <T>(write: () => Promise<T>) => write(),
			reconcileInternalFile: () => { reconciliations++; return Promise.resolve(); },
		} as unknown as CsvWriteVault["adapter"],
		process: () => { throw new Error("Unexpected in-place write"); },
	};
	const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
	Object.defineProperty(globalThis, "window", {
		configurable: true,
		value: { require: (id: string): unknown => id === "original-fs" ? desktopFs : require(id) },
	});
	try {
		await fs.promises.writeFile(destination, original);
		for (const injected of ["partial", "replace"] as const) {
			failure = injected;
			await assert.rejects(processCsv(vault, file, update), /interrupted write|replacement failed/);
			assert.equal(await fs.promises.readFile(destination, "utf8"), original);
			assert.deepEqual(await fs.promises.readdir(folder), [file.name]);
		}
		failure = undefined;
		const external = update(original);
		await assert.rejects(processCsv(vault, file, (text) => {
			fs.writeFileSync(destination, external);
			return text + "\n";
		}), /changed on disk/);
		assert.equal(await fs.promises.readFile(destination, "utf8"), external);
		assert.equal(reconciliations, 0);

		await fs.promises.writeFile(destination, original);
		const saved = await processCsv(vault, file, update);
		assert.equal(saved, external);
		assert.equal(await fs.promises.readFile(destination, "utf8"), saved);
		const parsed = parseCsv(saved, ",");
		assert.deepEqual(parsed.savedViews, views);
		assert.equal(parsed.rows.length, 180_001);
		assert.equal(reconciliations, 1);
	} finally {
		if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
		else Reflect.deleteProperty(globalThis, "window");
		await fs.promises.unlink(destination);
		await fs.promises.rmdir(folder);
	}
});

void test("other adapters use the native Obsidian process operation", async () => {
	const file = csvFile();
	const update = (current: string) => current + "B\n";
	const result = await processCsv({
		process(target, transform) {
			assert.equal(target, file);
			assert.equal(transform, update);
			return Promise.resolve(transform("Title\nA\n"));
		},
	}, file, update);
	assert.equal(result, "Title\nA\nB\n");
});
