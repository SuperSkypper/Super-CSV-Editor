import { moment } from "obsidian";
import { isButtonComparison, type ButtonCondition, type ButtonRules, type ButtonStep } from "../parser/buttonRules.ts";
import { viewColumn, type ButtonOptions, type ViewColumnType } from "../parser/savedViews.ts";
import { formatButtonFormula, readButtonFormula } from "../parser/buttonFormula.ts";
import type { CsvFormulaFunctions, FormulaDefinition } from "./csvFormula.ts";
import { compileObsidianFormula } from "./obsidianFormula.ts";
import { compileRowFilter } from "./filter.ts";
import { finishLogColumns } from "./logDuration.ts";
import { logDateTime, timestampInReferenceZone } from "./logEndTimestamp.ts";

type CellUpdate = { col: number; value: string };
type RowPredicate = (row: string[], now: number) => boolean;
type RowValue = (row: string[], now: number) => string;
const wholeSecond = (now: number) => Math.floor(now / 1000) * 1000;

export function formatButtonTimestamp(now: number, format?: string): string {
	return format ? moment(now).format(format) : timestampInReferenceZone(now);
}

export function finishLogRules(headers: string[]): ButtonRules | undefined {
	const cols = finishLogColumns(headers);
	if (!cols) return;
	const start = headers[cols.start]!;
	const end = headers[cols.end]!;
	return {
		mode: "all",
		conditions: [{ operator: "empty", column: end }, { operator: "date-started", column: start }],
		then: [
			{ kind: "now", column: end },
			{ kind: "duration", column: headers[cols.time]!, start },
		],
		otherwise: [{ kind: "duration", column: headers[cols.time]!, start, end }],
	};
}

function isOriginalLogFormula(button: Extract<ButtonOptions, { action: "set-columns" }>, headers: string[]): boolean {
	const cols = finishLogColumns(headers);
	if (!cols || button.updates.length !== 2) return false;
	const start = `raw(${JSON.stringify(headers[cols.start])})`;
	const end = `logEnd(${start}, raw(${JSON.stringify(headers[cols.end])}))`;
	const elapsed = `(now() - duration(now().millisecond + "ms") - date(${start}.trim().replace("/", "-"))).seconds`;
	const duration = `(${elapsed} / 3600).floor().toString().padStart(2, "0") + "h " +\n((${elapsed} % 3600) / 60).floor().toString().padStart(2, "0") + "m"`;
	return button.condition === `!${end}.isEmpty()` && button.updates.some(update => update.column === headers[cols.end] && update.expression === end) &&
		button.updates.some(update => update.column === headers[cols.time] && update.expression === duration);
}

export function editableButtonRules(button: ButtonOptions, headers: string[]): ButtonRules | undefined {
	switch (button.action) {
		case "formula": return readButtonFormula(button.expression);
		case "rules": {
			const rules = button.rules;
			const template = finishLogRules(headers);
			if (template && !rules.otherwise?.length && rules.editorMode === undefined && rules.mode === "all" &&
				rules.conditions.length === 2 && template.conditions.every(expected => "column" in expected &&
					rules.conditions.some(condition => "column" in condition && condition.operator === expected.operator && condition.column === expected.column)) &&
				rules.then.length === 2 && rules.then[0]?.kind === "now" && rules.then[0].column === template.then[0]?.column &&
				rules.then[1]?.kind === "duration" && !rules.then[1].end && rules.then[1].column === template.then[1]?.column &&
				template.then[1]?.kind === "duration" && rules.then[1].start === template.then[1].start) {
				return { ...rules, otherwise: template.otherwise };
			}
			return rules;
		}
		case "finish-log": return finishLogRules(headers);
		case "set-columns":
			if (isOriginalLogFormula(button, headers)) return finishLogRules(headers);
			return {
				editorMode: "formula",
				mode: "all",
				conditions: button.condition ? [{ operator: "formula", expression: button.condition }] : [],
				then: button.updates.map(update => ({ ...update, kind: "formula" })),
			};
	}
}

const rawColumn = (column: string) => `raw(${JSON.stringify(column)})`;

function dateFormats(rules: ButtonRules): Map<string, string> {
	const formats = new Map<string, string>();
	for (const step of [...rules.then, ...(rules.otherwise ?? [])]) {
		if (step.kind === "now" && step.format) formats.set(step.column, step.format);
	}
	return formats;
}

function toFormulaRules(rules: ButtonRules): ButtonRules {
	const formats = dateFormats(rules);
	const dateArg = (column: string) => {
		const format = formats.get(column);
		return format ? `parseButtonDate(${rawColumn(column)}, ${JSON.stringify(format)})` : rawColumn(column);
	};
	const actionFormula = (step: ButtonStep): ButtonStep => {
		let expression: string;
		switch (step.kind) {
			case "formula": return step;
			case "text": expression = JSON.stringify(step.value); break;
			case "clear": expression = '""'; break;
			case "copy": expression = rawColumn(step.source); break;
			case "now": expression = `now().format(${JSON.stringify(step.format ?? "YYYY-MM-DD[T]HH:mm:ss")})`; break;
			case "duration": expression = `elapsed(${dateArg(step.start)}${step.end ? `, ${dateArg(step.end)}` : ""})`; break;
		}
		return { column: step.column, kind: "formula", expression };
	};
	return {
		...rules,
		editorMode: "formula",
		conditions: rules.conditions.map(condition => condition.operator === "formula" ? condition : {
			operator: "formula",
			expression: condition.operator === "date-started" ? `dateStarted(${dateArg(condition.column)})` :
				`matches(${rawColumn(condition.column)}, ${JSON.stringify(condition.operator)}${condition.value === undefined ? "" : `, ${JSON.stringify(condition.value)}`})`,
		}),
		then: rules.then.map(actionFormula),
		otherwise: rules.otherwise?.map(actionFormula),
	};
}

export function buttonFormulaText(rules: ButtonRules): string {
	return formatButtonFormula(toFormulaRules(rules));
}

function parseButtonDate(value: string, format?: string): number | undefined {
	if (format) {
		const parsed = moment(value.trim(), format, true);
		if (parsed.isValid()) return parsed.valueOf();
	}
	return logDateTime(value);
}

function elapsed(start: number | undefined, end: number | undefined): string {
	if (start === undefined || end === undefined || end < start) throw new Error("Calculating duration requires valid start and end dates in order.");
	const minutes = Math.floor((end - start) / 60000);
	return Math.floor(minutes / 60).toString().padStart(2, "0") + "h " + (minutes % 60).toString().padStart(2, "0") + "m";
}

const buttonFunctions: CsvFormulaFunctions = {
	timestamp: ([format], now) => formatButtonTimestamp(now, format),
	dateStarted: ([value], now) => (logDateTime(value ?? "") ?? Infinity) <= wholeSecond(now),
	elapsed: ([start, end], now) => elapsed(logDateTime(start ?? ""), end === undefined ? wholeSecond(now) : logDateTime(end)),
	parseButtonDate: ([value, format]) => {
		const date = parseButtonDate(value ?? "", format);
		return date === undefined ? "" : new Date(date).toISOString();
	},
	matches: ([value, operator, needle]) => {
		if (!operator || !isButtonComparison(operator) || operator === "date-started") {
			throw new Error("Choose an operator for matches().");
		}
		return compileRowFilter(["value"], { mode: "all", items: [{ column: "value", operator, value: needle }] }, undefined, true)([value ?? ""]);
	},
};

export function compileRowButton(button: ButtonOptions, headers: string[], types?: ReadonlyMap<number, ViewColumnType>, formulas?: ReadonlyMap<string, FormulaDefinition>) {
	const rules = editableButtonRules(button, headers);
	if (!rules) throw new Error("Finish log requires unique START, END and TIME columns.");
	if (!rules.then.length) throw new Error("Add at least one action to Then.");
	const formats = dateFormats(rules);

	const columnIndex = (column: string) => {
		const col = viewColumn(headers, column);
		if (col < 0 || !column.trim()) throw new Error(`Missing or ambiguous column: ${column}`);
		return col;
	};
	const readColumn = (column: string): RowValue => {
		const col = columnIndex(column);
		return row => row[col] ?? "";
	};
	const compileCondition = (condition: ButtonCondition): RowPredicate => {
		if (condition.operator === "formula") {
			const evaluate = compileObsidianFormula(condition.expression, headers, types, { asCondition: true, functions: buttonFunctions, formulas });
			return (row, now) => evaluate(row, now).text === "true";
		}
		const read = readColumn(condition.column);
		if (condition.operator === "date-started") return (row, now) => (parseButtonDate(read(row, now), formats.get(condition.column)) ?? Infinity) <= wholeSecond(now);
		return compileRowFilter(headers, { mode: "all", items: [{ ...condition, operator: condition.operator }] }, undefined, true);
	};

	const compileValue = (step: ButtonStep): RowValue => {
		switch (step.kind) {
			case "text": return () => step.value;
			case "clear": return () => "";
			case "copy": return readColumn(step.source);
			case "now": return (_row, now) => formatButtonTimestamp(now, step.format);
			case "duration": {
				const readStart = readColumn(step.start);
				const readEnd = step.end && readColumn(step.end);
				return (row, now) => {
					const start = parseButtonDate(readStart(row, now), formats.get(step.start));
					const end = readEnd && step.end ? parseButtonDate(readEnd(row, now), formats.get(step.end)) : wholeSecond(now);
					return elapsed(start, end);
				};
			}
			case "formula": {
				const evaluate = compileObsidianFormula(step.expression, headers, types, { throwOnError: true, functions: buttonFunctions, formulas });
				return (row, now) => evaluate(row, now).text;
			}
		}
	};

	const compileBranch = (steps: ButtonStep[]) => {
		const targets = new Set<number>();
		return steps.map(step => {
			const col = columnIndex(step.column);
			if (targets.has(col)) throw new Error(`Choose a destination column only once per branch: ${step.column}`);
			targets.add(col);
			return { col, duration: step.kind === "duration" || (step.kind === "formula" && /^elapsed\(/.test(step.expression)), value: compileValue(step) };
		});
	};
	const conditions = rules.conditions.map(compileCondition);
	const then = compileBranch(rules.then);
	const otherwise = compileBranch(rules.otherwise ?? []);
	const branch = (row: string[], now: number) => {
		const passes = !conditions.length || (rules.mode === "all"
			? conditions.every(test => test(row, now)) : conditions.some(test => test(row, now)));
		return passes ? then : otherwise;
	};
	return {
		isEnabled: (row: string[], now: number) => {
			const steps = branch(row, now);
			const step = steps[0];
			if (!step) return false;
			if (steps.length !== 1 || !step.duration) return true;
			try {
				return step.value(row, now) !== (row[step.col] ?? "");
			} catch {
				return false;
			}
		},
		evaluate: (row: string[], now: number): CellUpdate[] => branch(row, now).map(({ col, value }) => ({ col, value: value(row, now) })),
	};
}
