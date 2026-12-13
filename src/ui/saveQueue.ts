import type { TFile } from "obsidian";
import { processCsv, type CsvWriteVault } from "./processCsv.ts";
import { csvDataText, parseCsv, preserveCsvViews } from "../parser/csv.ts";
import { isCsvPath } from "./guard.ts";

export interface CsvSource {
	readonly file: TFile | null;
	getDelimiter(): string;
	getViewData(): string;
	getSavedDiskText(): string;
	isDirty(): boolean;
	setSaving(saving: boolean): void;
	markSaved(savedText: string, submittedText: string): void;
}

export class CsvSaveQueue {
	private readonly saves = new WeakMap<TFile, Promise<boolean>>();

	constructor(
		private readonly vault: CsvWriteVault,
		private readonly reportError: (message: string) => void,
	) {}

	save(source: CsvSource): Promise<boolean> {
		const file = source.file;
		if (!file || !isCsvPath(file.path)) return Promise.resolve(false);
		const write = () => this.write(source, file);
		const previous = this.saves.get(file);
		const pending = previous ? previous.then(write, write) : write();
		this.saves.set(file, pending);
		const clear = () => {
			if (this.saves.get(file) === pending) this.saves.delete(file);
		};
		void pending.then(clear, clear);
		return pending;
	}

	private async write(source: CsvSource, file: TFile): Promise<boolean> {
		if (source.file !== file || !isCsvPath(file.path) || !source.isDirty()) return false;
		const data = source.getViewData();
		const baseline = source.getSavedDiskText();
		const delimiter = source.getDelimiter();
		let saved: string;
		source.setSaving(true);
		try {
			saved = await processCsv(this.vault, file, current => {
				if (current !== baseline &&
					csvDataText(current, parseCsv(current, delimiter)) !== csvDataText(baseline, parseCsv(baseline, delimiter))) {
					throw new Error("The CSV data changed in another view or on disk. Your edit is still in this view.");
				}
				return preserveCsvViews(current, data, delimiter);
			});
		} catch (error) {
			const reason = error instanceof Error ? error.message : String(error);
			this.reportError("Could not save " + file.name + ": " + reason);
			return false;
		} finally {
			if (source.file === file) source.setSaving(false);
		}
		if (source.file === file) source.markSaved(saved, data);
		return true;
	}
}
