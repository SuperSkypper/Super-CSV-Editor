import { regexLiteralAt } from "./formulaTokens.ts";
import type { ButtonRules, ButtonStep } from "./buttonRules.ts";

function splitArguments(source: string): string[] {
	const parts: string[] = [];
	const stack: string[] = [];
	let start = 0;
	let quote = "";
	let previous = "";
	for (let i = 0; i < source.length; i++) {
		const char = source[i];
		if (quote) {
			if (char === "\\") i++;
			else if (char === quote) quote = "";
		} else if (char === "/" && (!previous || /[([,=!<>+*%&|-]/.test(previous))) {
			const literal = regexLiteralAt(source, i);
			if (literal) i += literal[0].length - 1;
		} else if (char === '"' || char === "'") {
			quote = char;
		} else if (char === "(" || char === "[") {
			stack.push(char === "(" ? ")" : "]");
		} else if (char === ")" || char === "]") {
			if (stack.pop() !== char) throw new Error("Check the brackets in the button formula.");
		} else if (char === "," && !stack.length) {
			parts.push(source.slice(start, i).trim());
			start = i + 1;
		}
		if (!quote && char && !/\s/.test(char)) previous = char;
	}
	if (quote || stack.length) throw new Error("The button formula is incomplete.");
	const last = source.slice(start).trim();
	if (last) parts.push(last);
	return parts;
}

function listItems(source: string): string[] {
	const list = source.trim();
	if (!list.startsWith("[") || !list.endsWith("]")) throw new Error("Use a list of column updates for each branch.");
	return splitArguments(list.slice(1, -1));
}

function readBranch(source: string): ButtonStep[] {
	return listItems(source).map(update => {
		const [target, expression, ...extra] = listItems(update);
		let column: unknown;
		try {
			if (target) column = JSON.parse(target) as unknown;
		} catch {
			throw new Error("Put the destination column in double quotes.");
		}
		if (typeof column !== "string" || !column.trim() || !expression || extra.length) {
			throw new Error('Write each update as ["Column", value].');
		}
		return { column, kind: "formula", expression };
	});
}

export function readButtonFormula(source: string): ButtonRules {
	const text = source.trim();
	const opening = /^if\s*\(/.exec(text);
	if (!opening) return { editorMode: "formula", mode: "all", conditions: [], then: readBranch(text) };
	if (!text.endsWith(")")) throw new Error("The button formula is incomplete.");
	const [condition, then, otherwise, ...extra] = splitArguments(text.slice(opening[0].length, -1));
	if (!condition || !then || extra.length) throw new Error("Write the condition and the list of updates in if().");
	return {
		editorMode: "formula", mode: "all",
		conditions: [{ operator: "formula", expression: condition }],
		then: readBranch(then),
		otherwise: otherwise === undefined ? undefined : readBranch(otherwise),
	};
}

export function formatButtonFormula(formula: ButtonRules): string {
	if (!formula.then.length && !formula.otherwise?.length) return "";
	const formatBranch = (steps: ButtonStep[], indent: string) => {
		if (!steps.length) return "[]";
		const lines = steps.flatMap(step => step.kind === "formula" ? [
			`${indent}  [${JSON.stringify(step.column)}, ${step.expression}]`,
		] : []);
		return `[\n${lines.join(",\n")}\n${indent}]`;
	};
	const conditions = formula.conditions.flatMap(condition => condition.operator === "formula" ? [condition.expression] : []);
	if (!conditions.length) return formatBranch(formula.then, "");
	const condition = conditions.length === 1 ? conditions[0] : conditions.map(part => `(${part})`).join(formula.mode === "all" ? " && " : " || ");
	return `if(\n  ${condition},\n  ${formatBranch(formula.then, "  ")},\n  ${formatBranch(formula.otherwise ?? [], "  ")}\n)`;
}

export function renameButtonFormulaTargets(source: string, rename: (column: string) => string): string {
	try {
		const rules = readButtonFormula(source);
		let changed = false;
		const renameStep = (step: ButtonStep) => {
			const column = rename(step.column);
			changed ||= column !== step.column;
			return { ...step, column };
		};
		const then = rules.then.map(renameStep);
		const otherwise = rules.otherwise?.map(renameStep);
		return changed ? formatButtonFormula({ ...rules, then, otherwise }) : source;
	} catch {
		return source;
	}
}
