import assert from "node:assert/strict";
import { it } from "node:test";
import { getReadProperty } from "./readingStatus.ts";

function resolveStatus(installed: boolean, data?: string) {
	return getReadProperty({
		configDir: "custom",
		adapter: {
			exists: async (path: string) => Promise.resolve(path === "custom/plugins/super-rss/manifest.json" ? installed : data !== undefined),
			read: async () => Promise.resolve(data ?? ""),
		},
	});
}

it("keeps cards usable without RSS and uses the configured property when present", async () => {
	assert.deepEqual(await resolveStatus(false), {});
	assert.equal((await resolveStatus(true)).property, "Read");
	assert.equal((await resolveStatus(true, "{}")).property, "Read");
	assert.equal((await resolveStatus(true, '{"markAsReadCheckboxProperty":" Done "}')).property, "Done");
});

it("reports invalid settings without writing to a guessed property", async () => {
	for (const data of ["{", "null", "[]", '{"markAsReadCheckboxProperty":12}']) {
		const result = await resolveStatus(true, data);
		assert.ok(result.error);
		assert.equal(result.property, undefined);
	}
});
