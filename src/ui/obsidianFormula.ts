import { moment } from "obsidian";
import { compileCsvFormula } from "./csvFormula.ts";

type FormulaMoment = {
	format(pattern: string): string;
	from(reference: FormulaMoment): string;
	isValid(): boolean;
	valueOf(): number;
};

type FormulaMomentFactory = {
	(value: Date | number): FormulaMoment;
	(value: string, pattern: string, strict: boolean): FormulaMoment;
};

// Obsidian provides Moment at runtime. Keep the API we use typed independently of its declarations.
export const formulaMoment = moment as FormulaMomentFactory;

export function compileObsidianFormula(
	source: string,
	headers: string[],
	types?: Parameters<typeof compileCsvFormula>[2],
	options?: Parameters<typeof compileCsvFormula>[3],
): ReturnType<typeof compileCsvFormula> {
	return compileCsvFormula(source, headers, types, {
		...options,
		dates: {
			format: (date, pattern) => formulaMoment(date).format(pattern),
			relative: (date, now) => formulaMoment(date).from(formulaMoment(now)),
		},
	});
}
