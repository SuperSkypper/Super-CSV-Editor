import { splitWikilinks } from "./wikilinks.ts";
import { csvDataText, parseCsv } from "../parser/csv.ts";
import { VIEW_MARKER } from "../parser/savedViews.ts";

const withoutMd = (path: string): string => path.replace(/\.md$/i, "");
const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
const folder = (path: string): string => path.slice(0, path.lastIndexOf("/") + 1);

function absoluteRelative(target: string, source: string): string {
	const parts: string[] = [];
	for (const part of (folder(source) + target).split("/")) {
		if (part === "..") parts.pop();
		else if (part && part !== ".") parts.push(part);
	}
	return parts.join("/");
}

/** Snapshot paths at the event, before a second rename can change the file object. */
export function linkRename(oldFile: string, newFile: string, otherNotes: string[]) {
	const old = withoutMd(oldFile).toLowerCase();
	const next = withoutMd(newFile);
	const others = otherNotes.map(path => withoutMd(path).toLowerCase());
	const competing = others.filter(path => basename(path) === basename(old));
	const uniqueNewName = !others.some(path => basename(path) === basename(next.toLowerCase()));

	return (value: string, source: string): string => {
		if (!value.includes("[[")) return value;
		return splitWikilinks(value).map(segment => {
			if (segment.kind !== "link") return segment.value;
			const target = withoutMd(segment.target).toLowerCase();
			if (basename(target) !== basename(old)) return segment.value;
			const relative = target.startsWith("./") || target.startsWith("../");
			const path = target.replace(/^\//, "");
			const local = folder(source.toLowerCase()) + path;
			let matches: boolean;
			if (relative) matches = absoluteRelative(target, source.toLowerCase()) === old;
			else if (target.startsWith("/")) matches = path === old;
			else if (competing.includes(path)) matches = false;
			else matches = old === path || local === old ||
				(old.endsWith("/" + path) && !competing.some(p => p.endsWith("/" + path)));
			if (!matches) return segment.value;
			const replacement = target.includes("/") || !uniqueNewName ? next : basename(next);
			const ext = /\.md$/i.test(segment.target) ? ".md" : "";
			const prefix = target.startsWith("/") ? "/" : "";
			return "[[" + prefix + replacement + ext + segment.value.slice(2 + segment.target.length);
		}).join("");
	};
}

/** Rewrite individual CSV fields, retaining the original bytes of every other field. */
export function rewriteCsvLinks(text: string, delimiter: string, rewrite: (value: string) => string): string {
	if (!text.includes("[[")) return text;
	const data = text.includes(VIEW_MARKER) ? csvDataText(text, parseCsv(text, delimiter)) : text;
	let copied = 0;
	let output = "";
	for (let start = 0; start < data.length;) {
		const quoted = data[start] === '"';
		let end = start;
		if (quoted) {
			end++;
			while (end < data.length) {
				if (data[end++] !== '"') continue;
				if (data[end] !== '"') break;
				end++;
			}
		}
		while (end < data.length && data[end] !== delimiter && data[end] !== "\r" && data[end] !== "\n") end++;
		const raw = data.slice(start, end);
		if (raw.includes("[[")) {
			const value = quoted ? raw.slice(1, -1).replace(/""/g, '"') : raw;
			const updated = rewrite(value);
			if (updated !== value) {
				const encoded = quoted || updated.includes(delimiter) || /["\r\n]/.test(updated)
					? '"' + updated.replace(/"/g, '""') + '"' : updated;
				output += data.slice(copied, start) + encoded;
				copied = end;
			}
		}
		start = end + 1;
	}
	return copied ? output + text.slice(copied) : text;
}

/** Retry a transient failure opening a vault file. Each attempt reads the current contents. */
export async function retryRenameAccess(
	attempt: () => Promise<void>,
	wait: (ms: number) => Promise<void>,
): Promise<void> {
	const delays = [300, 1000, 2500];
	for (let i = 0; ; i++) {
		try {
			await attempt();
			return;
		} catch (error) {
			const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
			const temporary = /^(?:EBUSY|EAGAIN|ETIMEDOUT|UNKNOWN)$/i.test(code) ||
				/\b(?:EBUSY|EAGAIN|ETIMEDOUT|UNKNOWN):/i.test(String(error));
			const delay = delays[i];
			if (!temporary || delay === undefined) throw error;
			await wait(delay);
		}
	}
}
