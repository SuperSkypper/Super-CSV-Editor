import { moment } from "obsidian";
import { compileCsvFormula } from "./csvFormula.ts";

export function compileObsidianFormula(
	source: string,
	headers: string[],
	types?: Parameters<typeof compileCsvFormula>[2],
	options?: Parameters<typeof compileCsvFormula>[3],
): ReturnType<typeof compileCsvFormula> {
	return compileCsvFormula(source, headers, types, {
		...options,
		dates: {
			format: (date, pattern) => moment(date).format(pattern),
			relative: (date, now) => moment(date).from(moment(now)),
		},
	});
}
