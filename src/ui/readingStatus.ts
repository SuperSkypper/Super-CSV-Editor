import type { Vault } from "obsidian";

type ReadingVault = Pick<Vault, "configDir"> & { adapter: Pick<Vault["adapter"], "exists" | "read"> };
interface ReadingStatus { property?: string; error?: string }

export async function getReadProperty({ adapter, configDir }: ReadingVault): Promise<ReadingStatus> {
	const directory = configDir + "/plugins/super-rss";
	try {
		const path = directory + "/data.json";
		if (!await adapter.exists(path)) {
			return await adapter.exists(directory + "/manifest.json") ? { property: "Read" } : {};
		}
		const settings: unknown = JSON.parse(await adapter.read(path));
		if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error("Invalid settings");
		const key = (settings as Record<string, unknown>).markAsReadCheckboxProperty;
		if (key !== undefined && typeof key !== "string") throw new Error("Invalid property");
		return { property: key?.trim() || "Read" };
	} catch {
		return { error: "Reading controls unavailable. Check the Super RSS settings and reopen this view." };
	}
}
