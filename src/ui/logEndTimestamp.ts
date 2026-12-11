import { sortDateValue } from "../parser/table.ts";

export function logDateTime(value: string): number | undefined {
	const trimmed = value.trim();
	if (sortDateValue(trimmed) === undefined) return;
	const normalized = trimmed.replace(/\//g, "-").replace(" ", "T");
	const timestamp = Date.parse(normalized.length === 10 ? normalized + "T00:00:00" : normalized);
	return Number.isFinite(timestamp) ? timestamp : undefined;
}

export function timestampInReferenceZone(now: number, reference = ""): string {
	const zone = /(?:Z|[+-]\d{2}:?\d{2})$/.exec(reference.trim())?.[0];
	const offset = zone === undefined
		? -new Date(now).getTimezoneOffset()
		: zone === "Z" ? 0 : Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2));
	const signedOffset = zone?.startsWith("-") ? -offset : offset;
	return new Date(now + signedOffset * 60000).toISOString().slice(0, 19) + (zone ?? "");
}

export function logEndTimestamp(startValue: string, endValue: string, now: number): string | undefined {
	const startTime = logDateTime(startValue);
	const endTime = Math.floor(now / 1000) * 1000;
	if (endValue.trim() || startTime === undefined || !Number.isFinite(endTime) || endTime < startTime) return;
	return timestampInReferenceZone(endTime, startValue);
}
