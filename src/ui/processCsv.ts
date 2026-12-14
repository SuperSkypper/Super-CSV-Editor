import type { DataAdapter, TFile, Vault } from "obsidian";

type DesktopAdapter = DataAdapter & {
	getFullPath(path: string): string;
	queue<T>(write: () => Promise<T>): Promise<T>;
	reconcileInternalFile(path: string): Promise<void>;
};

type DesktopBytes = Uint8Array & {
	toString(encoding: "utf8"): string;
	equals(other: Uint8Array): boolean;
};

type DesktopFileSystem = {
	promises: {
		realpath(path: string): Promise<string>;
		readFile(path: string): Promise<DesktopBytes>;
		open(path: string, flags: "wx"): Promise<{
			writeFile(bytes: Uint8Array): Promise<void>;
			sync(): Promise<void>;
			close(): Promise<void>;
		}>;
		rm(path: string, options: { force: boolean }): Promise<void>;
	};
	realpathSync(path: string): string;
	readFileSync(path: string): DesktopBytes;
	renameSync(source: string, destination: string): void;
};

type DesktopPath = {
	dirname(path: string): string;
	join(directory: string, name: string): string;
};

export type CsvWriteVault = Pick<Vault, "process"> & Partial<Pick<Vault, "adapter">>;

function supportsAtomicReplace(adapter: DataAdapter | undefined): adapter is DesktopAdapter {
	const desktop = adapter as Partial<DesktopAdapter> | undefined;
	return typeof desktop?.getFullPath === "function" &&
		typeof desktop.queue === "function" &&
		typeof desktop.reconcileInternalFile === "function";
}

export async function processCsv(
	vault: CsvWriteVault,
	file: TFile,
	update: (current: string) => string,
): Promise<string> {
	const { adapter } = vault;
	const desktopWindow = typeof window === "undefined" ? undefined : window as Window & { require?: (module: string) => unknown };
	const load = desktopWindow?.require;
	if (!load || !supportsAtomicReplace(adapter)) return vault.process(file, update);

	const fs = load("original-fs") as DesktopFileSystem;
	const path = load("path") as DesktopPath;
	const { Buffer } = load("buffer") as { Buffer: { from(value: string, encoding: "utf8"): DesktopBytes } };
	const { randomUUID } = load("crypto") as { randomUUID: () => string };

	// Share the desktop adapter's write queue and refresh its file state after the replacement.
	return adapter.queue(async () => {
		const vaultPath = file.path;
		const destination = await fs.promises.realpath(adapter.getFullPath(vaultPath));
		const original = await fs.promises.readFile(destination);
		const current = original.toString("utf8");
		if (!Buffer.from(current, "utf8").equals(original)) throw new Error("The CSV is not valid UTF-8.");
		const updated = update(current);
		if (updated === current) return current;

		const staged = path.join(path.dirname(destination), ".super-csv-" + randomUUID() + ".tmp");
		const bytes = Buffer.from(updated, "utf8");
		const handle = await fs.promises.open(staged, "wx");
		try {
			try {
				await handle.writeFile(bytes);
				await handle.sync();
			} finally {
				await handle.close();
			}
			if (!(await fs.promises.readFile(staged)).equals(bytes)) {
				throw new Error("The CSV write was incomplete. The original file was preserved.");
			}
			// Compare and replace without yielding to another Obsidian operation.
			if (file.path !== vaultPath || fs.realpathSync(adapter.getFullPath(vaultPath)) !== destination ||
				!fs.readFileSync(destination).equals(original)) {
				throw new Error("The CSV changed on disk while saving. Try again.");
			}
			fs.renameSync(staged, destination);
		} finally {
			await fs.promises.rm(staged, { force: true });
		}
		await adapter.reconcileInternalFile(vaultPath);
		return updated;
	});
}
