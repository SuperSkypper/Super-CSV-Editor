/**
 * Parsing the parameters of an `![[file.csv]]` embed.
 *
 * `|5` is NOT delivered as a parameter. Obsidian splits the linktext on the
 * first `|` and calls the rest an "alias" (verified in the app bundle:
 * `{|href: e, title: t, isAlias: i}`), which it then renders into the embed
 * container's `alt` attribute. The only thing the embed factory receives as a
 * real argument is Obsidian's own `#` subpath. So a row limit has to be read
 * from the alias, and anything that is not a plain positive integer is treated
 * as "no limit" — a note that embeds its CSV with a human-readable alias such
 * as `![[log.csv|Season 1]]` must still render every row.
 */

export interface EmbedSort {
	column: string;
	direction: "asc" | "desc";
}

/** Split options before expanding variables so a note title remains literal. */
export function parseEmbedFilter(subpath = ""): { filter: string; hiddenColumns: string[]; sort?: EmbedSort } {
	const fragment = subpath.replace(/^#/, "");
	const hiddenColumns: string[] = [];
	let filter = "";
	let sort: EmbedSort | undefined;
	let key = "search";
	let start = 0;
	const consume = (value: string): void => {
		if (key === "search") filter = value;
		else if (key === "columnhide" && value.trim()) hiddenColumns.push(value.trim());
	};
	const option = /(?:^|&)(search|columnhide|sort)=/gi;
	const list = /\s*(\{[^{}]*\}(?:\s*,\s*\{[^{}]*\})*)\s*(?=&(?:search|columnhide|sort)=|$)/iy;
	let match: RegExpExecArray | null;
	while ((match = option.exec(fragment)) !== null) {
		consume(fragment.slice(start, match.index));
		key = match[1]!.toLowerCase();
		start = option.lastIndex;
		if (key === "sort") {
			const order = /^\s*(AZ|ZA)\{([^{}]+)\}\s*(?=&(?:search|columnhide|sort)=|$)/i.exec(fragment.slice(start));
			if (order && order[2]?.trim()) {
				sort = { column: order[2].trim(), direction: order[1]!.toUpperCase() === "AZ" ? "asc" : "desc" };
				start = option.lastIndex += order[0].length;
			}
		} else if (key === "columnhide") {
			list.lastIndex = start;
			const group = list.exec(fragment);
			if (group) {
				for (const header of group[1]!.matchAll(/\{([^{}]*)\}/g)) {
					consume(header[1]!);
				}
				// Skip the entire list, including option-like text inside a header.
				start = option.lastIndex = list.lastIndex;
			}
		}
	}
	consume(fragment.slice(start));
	return sort ? { filter, hiddenColumns, sort } : { filter, hiddenColumns };
}

/** Expand the containing note's basename in a CSV embed search. */
export function embedQuery(subpath = "", sourcePath = ""): string {
	const query = subpath.replace(/^#/, "").trim();
	const name = sourcePath.split("/").pop()?.replace(/\.[^.]+$/, "");
	return name ? query.replace(/\{\{title\}\}/g, () => name) : query;
}

/** How many rows an embed shows, or null for all of them. */
export type RowLimit = number | null;

/**
 * The row limit from an embed alias, or null when the alias is absent or is
 * not a usable count.
 */
export function parseRowLimit(alias: string | null | undefined): RowLimit {
	if (alias === null || alias === undefined) return null;
	const trimmed = alias.trim();
	// Number() accepts "2.5" and "-3"; digits-only rejects both, and rejects
	// "5px"/"rows=5" that Number() would also reject but in a way that would
	// silently differ across engines.
	if (!/^\d+$/.test(trimmed)) return null;
	const value = Number.parseInt(trimmed, 10);
	return value > 0 ? value : null;
}