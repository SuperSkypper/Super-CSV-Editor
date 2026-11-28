import type { TFile } from "obsidian";
import { parseCsv, stringifyCsv, type CsvTable } from "../parser/csv.ts";
import { detectDelimiter } from "../parser/detect.ts";
import { reorderRows, sortedRowIndexes } from "../parser/table.ts";
import type { EmbedSort } from "./embedParams.ts";
import { stripInvisible } from "./format.ts";

export class EmbedDocument {
	readonly delimiter: string;
	readonly baseline: string;
	private readonly table: CsvTable;
	private lastSort?: { column: number; direction: string; table: CsvTable };

	readonly text: string;

	constructor(text: string, delimiterSetting: string) {
		this.text = text;
		this.delimiter = delimiterSetting === "auto" ? detectDelimiter(text) : delimiterSetting;
		this.table = parseCsv(text, this.delimiter);
		const normalized = stringifyCsv(this.table, this.delimiter);
		this.baseline = normalized === text ? text : normalized;
	}

	tableFor(sort?: EmbedSort): CsvTable {
		if (!sort) return this.table;
		const key = sort.column.toLowerCase();
		const col = this.table.headers.findIndex(header => stripInvisible(header).trim().toLowerCase() === key);
		if (col < 0) return this.table;
		if (this.lastSort?.column === col && this.lastSort.direction === sort.direction) return this.lastSort.table;
		const fileRows = this.table.rows.map((_, index) => index);
		const order = sortedRowIndexes(this.table, col, sort.direction);
		const table = reorderRows({ ...this.table, fileRows }, order);
		this.lastSort = { column: col, direction: sort.direction, table };
		return table;
	}
}

class EmbedFile {
	users = 0;
	private versions = new Map<string, Promise<EmbedDocument>>();

	invalidate(): void { this.versions.clear(); }

	async document(setting: string, read: () => Promise<string>): Promise<EmbedDocument> {
		for (;;) {
			let pending = this.versions.get(setting);
			if (!pending) {
				pending = read().then(text => new EmbedDocument(text, setting));
				this.versions.set(setting, pending);
			}
			try {
				const result = await pending;
				if (this.versions.get(setting) === pending) return result;
			} catch (error) {
				if (this.versions.get(setting) === pending) this.versions.delete(setting);
				throw error;
			}
		}
	}
}

type FileIdentity = Pick<TFile, "path">;
const openFiles = new WeakMap<FileIdentity, EmbedFile>();

export function acquireEmbedFile(file: FileIdentity): EmbedFile {
	const entry = openFiles.get(file) ?? new EmbedFile();
	entry.users++;
	openFiles.set(file, entry);
	return entry;
}

export function releaseEmbedFile(file: FileIdentity): void {
	const entry = openFiles.get(file);
	if (entry && --entry.users === 0) openFiles.delete(file);
}

export function invalidateEmbedFile(file: FileIdentity): void {
	openFiles.get(file)?.invalidate();
}
