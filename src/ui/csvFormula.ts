import type { ViewColumnType } from "../parser/savedViews.ts";
import { logEndTimestamp } from "./logEndTimestamp.ts";
import { regexLiteralAt } from "../parser/formulaTokens.ts";

interface FormulaDuration { milliseconds: number; months?: number }
interface FormulaObject { properties: Record<string, Value> }
interface FormulaLink { link: string; display?: string }
type Value = string | number | boolean | Date | RegExp | Value[] | FormulaDuration | FormulaObject | FormulaLink | null;
interface FormulaDateMethods {
	format(date: Date, pattern: string): string;
	relative(date: Date, now: number): string;
}
type Context = { row: string[]; now: number; running: boolean; steps: number; formulas?: Map<string, Value>; variables?: { value: Value; index: number; acc: Value } };
type Expression = (context: Context) => Value;

const elapsedSeconds = 'if(note["End"].isEmpty(), now() - note["Start"], note["End"] - note["Start"]).seconds';
export const DEFAULT_NOW_FORMULA = `if(note["Start"].isEmpty(), "00h 00m",
  (${elapsedSeconds} / 3600).floor().toString().padStart(2, "0") + "h " +
  ((${elapsedSeconds} % 3600) / 60).floor().toString().padStart(2, "0") + "m"
)`;

const datePattern = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;
const parseDate = (value: string) => {
	const normalized = value.trim().replace(/\//g, "-");
	return new Date(normalized.length === 10 ? `${normalized}T00:00:00` : normalized.replace(" ", "T"));
};

function jsonValue(value: unknown): Value {
	if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
	if (Array.isArray(value)) return value.map(jsonValue);
	if (typeof value === "object") return { properties: Object.fromEntries(Object.entries(value).map(([key, item]) => [key, jsonValue(item)])) };
	return null;
}

function isObject(value: Value): value is FormulaObject {
	return !!value && typeof value === "object" && "properties" in value;
}

function isLink(value: Value): value is FormulaLink {
	return !!value && typeof value === "object" && "link" in value;
}

function asLink(value: string, display?: string): FormulaLink {
	const text = value.trim();
	const match = /^\[\[([^|\]]+)(?:\|([^\]]*))?\]\]$/.exec(text);
	return { link: match?.[1] ?? text, display: display ?? match?.[2] };
}

function detectComplex(value: string): Value | undefined {
	if (/^\[\[[^\]]+\]\]$/.test(value)) return asLink(value);
	if (value[0] !== "{" && value[0] !== "[") return;
	try {
		return jsonValue(JSON.parse(value));
	} catch {
		// A cell beginning with a bracket can still be ordinary text.
	}
	return undefined;
}

function cellValue(text: string, type?: ViewColumnType): Value {
	const value = text.trim();
	if (!value) return null;
	if ((!type || type === "date") && datePattern.test(value.replace(/\//g, "-"))) return parseDate(value);
	if ((!type || type === "number") && /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) return Number(value);
	if (!type && /^(true|false)$/i.test(value)) return value.toLowerCase() === "true";
	return type ? text : detectComplex(value) ?? text;
}

function isDuration(value: Value): value is FormulaDuration {
	return !!value && typeof value === "object" && "milliseconds" in value;
}

function duration(value: Value): FormulaDuration {
	if (isDuration(value)) return value;
	const match = typeof value === "string" && /^\s*([+-]?\d+(?:\.\d+)?)\s*(ms|s|m|h|d|w|y|seconds?|minutes?|hours?|days?|weeks?|years?|months?)\s*$/i.exec(value);
	if (!match) return { milliseconds: NaN };
	const quantity = Number(match[1]);
	const unit = match[2]!;
	if (unit === "M" || unit.toLowerCase().startsWith("month")) return { milliseconds: 0, months: quantity };
	if (unit.toLowerCase().startsWith("y")) return { milliseconds: 0, months: quantity * 12 };
	const scales: Record<string, number> = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
	const key = unit.toLowerCase();
	return { milliseconds: quantity * scales[key === "ms" ? "ms" : key[0]!]! };
}

const monthMilliseconds = 30 * 86400000;
const asNumber = (value: Value): number => isDuration(value) ? value.milliseconds + (value.months ?? 0) * monthMilliseconds : Number(value);
const scaleDuration = (value: FormulaDuration, scalar: number): FormulaDuration =>
	({ milliseconds: value.milliseconds * scalar, months: (value.months ?? 0) * scalar });

function dateOffset(date: Date, value: FormulaDuration): Date {
	const result = new Date(date);
	const months = value.months ?? 0;
	const wholeMonths = Math.trunc(months);
	if (wholeMonths) {
		const day = result.getDate();
		result.setDate(1);
		result.setMonth(result.getMonth() + wholeMonths + 1, 0);
		result.setDate(Math.min(day, result.getDate()));
	}
	return new Date(+result + value.milliseconds + (months - wholeMonths) * monthMilliseconds);
}

const asText = (value: Value): string => {
	if ((typeof value === "number" || value instanceof Date) && !Number.isFinite(+value)) throw new Error("Invalid formula value.");
	if (value instanceof Date) return value.toISOString();
	if (value instanceof RegExp) return value.toString();
	if (isLink(value)) {
		const display = value.display;
		if (/^https?:\/\//i.test(value.link)) return display ? `[${display}](${value.link})` : value.link;
		return value.link ? `[[${value.link}${display ? `|${display}` : ""}]]` : "";
	}
	if (isObject(value)) return JSON.stringify(value.properties).slice(0, 8192);
	if (isDuration(value)) {
		if (!Number.isFinite(asNumber(value))) throw new Error("Invalid formula duration.");
		return `${asNumber(value) / 1000}s`;
	}
	if (Array.isArray(value)) return joinText(value, ", ");
	return String(value ?? "").slice(0, 8192);
};
function joinText(values: Value[], separator: string): string {
	let result = "";
	for (let i = 0; i < values.length && result.length < 8192; i++) result += (i ? separator : "") + asText(values[i]!);
	return result.slice(0, 8192);
}
const empty = (value: Value) => value === null || value === "" || (Array.isArray(value) && !value.length) ||
	(isObject(value) && !Object.keys(value.properties).length);

const precedence: Record<string, number> = { "||": 1, "&&": 2, "==": 3, "!=": 3, "<": 4, ">": 4, "<=": 4, ">=": 4, "+": 5, "-": 5, "*": 6, "/": 6, "%": 6 };
function binary(op: string, left: Value, right: Value): Value {
	if (op === "==" || op === "!=") {
		const comparable = (v: Value) => v instanceof Date || isDuration(v) ? asNumber(v) : isLink(v) ? asLink(v.link).link : v;
		return (comparable(left) === comparable(right)) === (op === "==");
	}
	if (left instanceof Date && right instanceof Date && op === "-") return { milliseconds: +left - +right };
	if (left instanceof Date && (op === "+" || op === "-")) return dateOffset(left, scaleDuration(duration(right), op === "+" ? 1 : -1));
	if (op === "+" && (typeof left === "string" || typeof right === "string")) return asText(left) + asText(right);
	if (left === null || right === null) return null;
	const a = asNumber(left), b = asNumber(right);
	switch (op) {
		case "+": return a + b;
		case "-": return a - b;
		case "*": return isDuration(left) ? scaleDuration(left, b) : a * b;
		case "/": return isDuration(left) && !isDuration(right) ? scaleDuration(left, 1 / b) : a / b;
		case "%": return a % b;
		case "<": return a < b;
		case ">": return a > b;
		case "<=": return a <= b;
		case ">=": return a >= b;
		default: return null;
	}
}

function field(value: Value, name: string): Value {
	if (isObject(value)) return Object.hasOwn(value.properties, name) ? value.properties[name] ?? null : null;
	if (isDuration(value)) {
		const units: Record<string, number> = { milliseconds: 1, seconds: 1000, minutes: 60000, hours: 3600000, days: 86400000, weeks: 604800000 };
		return Object.hasOwn(units, name) ? asNumber(value) / units[name]! : null;
	}
	if (value instanceof Date) {
		if (!Number.isFinite(+value)) throw new Error("Invalid formula date.");
		const parts = { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate(), hour: value.getHours(), minute: value.getMinutes(), second: value.getSeconds(), millisecond: value.getMilliseconds() };
		return Object.hasOwn(parts, name) ? parts[name as keyof typeof parts] : null;
	}
	return name === "length" && (typeof value === "string" || Array.isArray(value)) ? value.length : null;
}

function method(value: Value, name: string, args: Value[], now: number, dates: FormulaDateMethods): Value {
	const text = isLink(value) ? value.link : asText(value), a = args[0] ?? null, b = args[1] ?? null;
	const digits = Math.min(12, Math.max(0, Math.trunc(asNumber(a)) || 0));
	const list = Array.isArray(value) ? value : undefined;
	switch (name) {
		case "isEmpty": return empty(value);
		case "isTruthy": return Boolean(value);
		case "isType": return (value instanceof Date ? "date" : isDuration(value) ? "duration" : list ? "list" : isLink(value) ? (/^https?:\/\//i.test(value.link) ? "url" : "link") : value instanceof RegExp ? "regexp" : value === null ? "null" : typeof value) === a;
		case "toString": return text;
		case "floor": return Math.floor(asNumber(value));
		case "ceil": return Math.ceil(asNumber(value));
		case "abs": return Math.abs(asNumber(value));
		case "round": return Number(asNumber(value).toFixed(digits));
		case "toFixed": return asNumber(value).toFixed(digits);
		case "padStart": return text.padStart(Math.min(8192, Math.max(0, Math.trunc(asNumber(a)) || 0)), b === null ? " " : asText(b));
		case "lower": return text.toLowerCase();
		case "upper": return text.toUpperCase();
		case "trim": return text.trim();
		case "title": return text.replace(/\S+/g, word => word[0]!.toUpperCase() + word.slice(1).toLowerCase());
		case "contains": return list ? list.includes(a) : text.includes(asText(a));
		case "containsAll": return args.every(arg => list ? list.includes(arg) : text.includes(asText(arg)));
		case "containsAny": return args.some(arg => list ? list.includes(arg) : text.includes(asText(arg)));
		case "startsWith": return text.startsWith(asText(a));
		case "endsWith": return text.endsWith(asText(a));
		case "replace": return a instanceof RegExp ? text.replace(a, asText(b)) : text.replaceAll(asText(a), asText(b));
		case "matches": return value instanceof RegExp && new RegExp(value.source, value.flags).test(asText(a));
		case "repeat": return text.repeat(Math.min(Math.floor(8192 / Math.max(1, text.length)), Math.max(0, Math.trunc(asNumber(a)) || 0)));
		case "slice": return (list ?? text).slice(asNumber(a), b === null ? undefined : asNumber(b));
		case "split": {
			const limit = b === null ? undefined : asNumber(b);
			return a instanceof RegExp ? text.split(a, limit) : text.split(asText(a), limit);
		}
		case "join": return list ? joinText(list, asText(a)) : text;
		case "reverse": return list ? [...list].reverse() : [...text].reverse().join("");
		case "sort": return list ? [...list].sort((x, y) => typeof x === "number" && typeof y === "number" ? x - y : asText(x).localeCompare(asText(y))) : null;
		case "unique": return list ? [...new Set(list)] : null;
		case "flat": return list?.flat() ?? null;
		case "date": return value instanceof Date ? new Date(value.getFullYear(), value.getMonth(), value.getDate()) : null;
		case "time": return value instanceof Date ? [value.getHours(), value.getMinutes(), value.getSeconds()].map(n => String(n).padStart(2, "0")).join(":") : null;
		case "format": return value instanceof Date ? dates.format(value, asText(a)) : null;
		case "relative": return value instanceof Date ? dates.relative(value, now) : null;
		case "keys": return isObject(value) ? Object.keys(value.properties) : null;
		case "values": return isObject(value) ? Object.values(value.properties) : null;
		default: throw new Error(`Unsupported formula method: ${name}`);
	}
}

const globals = new Set(["if", "now", "today", "date", "duration", "number", "min", "max", "list", "escapeHTML", "random", "logEnd", "link"]);
const methods = new Set("isEmpty isTruthy isType toString floor ceil abs round toFixed padStart lower upper trim title contains containsAll containsAny startsWith endsWith replace repeat slice split join reverse sort unique flat date time format relative matches keys values".split(" "));

function listExpression(name: string, expression: Expression, args: Expression[]): Expression {
	return ctx => {
		const list = expression(ctx);
		if (!Array.isArray(list) || !args[0]) return null;
		let acc = args[1]?.(ctx) ?? null;
		const result: Value[] = [];
		const outer = ctx.variables;
		try {
			for (const [index, value] of list.entries()) {
				if (--ctx.steps < 0) throw new Error("The formula requires too many operations.");
				ctx.variables = { value, index, acc };
				const next = args[0](ctx);
				if (name === "reduce") acc = next;
				else if (name === "map") result.push(next);
				else if (next) result.push(value);
			}
			return name === "reduce" ? acc : result;
		} finally {
			ctx.variables = outer;
		}
	};
}

const defaultDateMethods: FormulaDateMethods = {
	format: (date, pattern) => pattern.replace(/YYYY|MM|DD|HH|mm|ss/g, key => {
		const parts = { YYYY: date.getFullYear(), MM: date.getMonth() + 1, DD: date.getDate(), HH: date.getHours(), mm: date.getMinutes(), ss: date.getSeconds() };
		return String(parts[key as keyof typeof parts]).padStart(2, "0");
	}),
	relative: (date, now) => new Intl.RelativeTimeFormat().format(Math.round((+date - now) / 1000), "second"),
};

export type CsvFormulaFunctions = Readonly<Record<string, (args: string[], now: number) => string | boolean>>;

const regexPrefix = new Set(["(", "[", ",", "+", "-", "*", "/", "%", "==", "!=", ">", "<", ">=", "<=", "&&", "||", "!"]);

export interface FormulaDefinition {
	source: string;
	column?: number;
}

interface CsvFormulaOptions {
	throwOnError?: boolean;
	asCondition?: boolean;
	functions?: CsvFormulaFunctions;
	dates?: FormulaDateMethods;
	formulas?: ReadonlyMap<string, FormulaDefinition>;
}

function compileExpression(
	source: string,
	headers: string[],
	types: ReadonlyMap<number, ViewColumnType> | undefined,
	{ functions, dates = defaultDateMethods }: CsvFormulaOptions,
	resolveFormula: (name: string) => Expression,
): Expression {
	if (source.length > 2048) throw new Error("The formula is too long.");
	const tokens: string[] = [];
	const token = /\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|(?:\d*\.\d+|\d+)(?:e[+-]?\d+)?|[\p{L}_][\p{L}\p{N}_]*|==|!=|<=|>=|&&|\|\||[()[\],.+*/%<>!-])/iyu;
	const text = source.trim();
	while (token.lastIndex < text.length) {
		const offset = token.lastIndex;
		const previous = tokens.at(-1);
		const next = offset + /^\s*/.exec(text.slice(offset))![0].length;
		if (text[next] === "/" && (!previous || regexPrefix.has(previous))) {
			const literal = regexLiteralAt(text, next);
			if (literal) {
				tokens.push(literal[0]);
				token.lastIndex = next + literal[0].length;
				continue;
			}
		}
		const hit = token.exec(text);
		if (!hit) throw new Error(`Invalid formula syntax near character ${offset + 1}.`);
		tokens.push(hit[1]!);
	}
	let i = 0;
	const take = (value: string) => tokens[i] === value && !!++i;
	const expect = (value: string) => { if (!take(value)) throw new Error(`Expected ${value} in the formula.`); };
	const readString = (value: string) => value.slice(1, -1).replace(/\\(n|t|r|.|$)/g, (_, ch: string) => ({ n: "\n", t: "\t", r: "\r" })[ch as "n" | "t" | "r"] ?? ch);
	const column = (name: string, raw = false): Expression => {
		const normalized = name.trim().toLowerCase();
		const index = headers.findIndex(item => item.trim().toLowerCase() === normalized);
		if (index < 0) throw new Error(`Unknown column: ${name}`);
		return context => raw ? (context.row[index] ?? "") : cellValue(context.row[index] ?? "", types?.get(index));
	};
	const argumentsTo = (end: string): Expression[] => {
		if (take(end)) return [];
		const args = [expression()];
		while (take(",")) args.push(expression());
		expect(end);
		return args;
	};
	const random = Math.random();
	const call = (name: string, args: Expression[]): Expression => {
		const extension = functions && Object.hasOwn(functions, name) ? functions[name] : undefined;
		if (extension) return ctx => extension(args.map(arg => asText(arg(ctx))), ctx.now);
		if (!globals.has(name)) throw new Error(`Unsupported formula function: ${name}`);
		return ctx => {
			if (name === "if") return (args[0]?.(ctx) ? args[1] : args[2])?.(ctx) ?? null;
			if (name === "now" || name === "today") {
				ctx.running = true;
				const date = new Date(ctx.now);
				if (name === "today") date.setHours(0, 0, 0, 0);
				return date;
			}
			if (name === "random") return random;
			const values = args.map(arg => arg(ctx));
			const value = values[0] ?? null;
			switch (name) {
				case "date": return value instanceof Date ? value : parseDate(asText(value));
				case "duration": return duration(value);
				case "logEnd": return logEndTimestamp(asText(value), asText(values[1] ?? null), ctx.now) ?? null;
				case "number": return asNumber(value);
				case "min": return Math.min(...values.map(asNumber));
				case "max": return Math.max(...values.map(asNumber));
				case "list": return Array.isArray(value) ? value : [value];
				case "link": return asLink(asText(value), values[1] === undefined ? undefined : asText(values[1]));
				case "escapeHTML": return asText(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
				default: return null;
			}
		};
	};
	const primary = (): Expression => {
		if (take("(")) { const result = expression(); expect(")"); return result; }
		if (take("[")) { const items = argumentsTo("]"); return ctx => items.map(item => item(ctx)); }
		const value = tokens[i++];
		if (!value) throw new Error("The formula is incomplete.");
		if (value.startsWith('"') || value.startsWith("'")) return () => readString(value);
		if (value.startsWith("/") && value.length > 1) {
			const literal = regexLiteralAt(value, 0);
			if (!literal) throw new Error("Invalid regular expression.");
			const regex = new RegExp(literal[1]!, literal[2]);
			return () => regex;
		}
		if (/^\.?\d/.test(value)) return () => Number(value);
		if (value === "null" || value === "true" || value === "false") return () => value === "null" ? null : value === "true";
		if (take("(")) {
			if (value !== "raw") return call(value, argumentsTo(")"));
			const key = tokens[i++] ?? "";
			if (!/^["']/.test(key)) throw new Error("Put the column name in quotes.");
			expect(")");
			return column(readString(key), true);
		}
		if (value === "value" || value === "index" || value === "acc") {
			const hasColumn = headers.some(header => header.toLowerCase() === value);
			const readColumn = hasColumn ? column(value) : undefined;
			return ctx => ctx.variables ? ctx.variables[value] : readColumn?.(ctx) ?? null;
		}
		const isColumnAlias = value === "column" && tokens[i] === "[" && /^["']/.test(tokens[i + 1] ?? "");
		if (isColumnAlias || value === "note" || value === "formula") {
			const resolve = value === "formula" ? resolveFormula : column;
			if (take(".")) return resolve(tokens[i++] ?? "");
			if (take("[")) {
				const key = tokens[i++] ?? "";
				if (!/^["']/.test(key)) throw new Error("Put the property name in quotes.");
				expect("]");
				return resolve(readString(key));
			}
		}
		return column(value);
	};
	const unary = (): Expression => {
		if (take("!")) { const arg = unary(); return ctx => !arg(ctx); }
		if (take("-")) { const arg = unary(); return ctx => -asNumber(arg(ctx)); }
		let result = primary();
		while (take(".") || take("[")) {
			const ref = result;
			if (tokens[i - 1] === "[") {
				const key = expression();
				expect("]");
				result = ctx => { const value = ref(ctx); return Array.isArray(value) ? value[asNumber(key(ctx))] ?? null : field(value, asText(key(ctx))); };
				continue;
			}
			const name = tokens[i++];
			if (!name) throw new Error("Expected a field or method name.");
			if (take("(")) {
				const listMethod = name === "map" || name === "filter" || name === "reduce";
				if (!listMethod && !methods.has(name)) throw new Error(`Unsupported formula method: ${name}`);
				const args = argumentsTo(")");
				result = listMethod ? listExpression(name, ref, args) : ctx => {
					const value = ref(ctx);
					if (name === "relative" && value instanceof Date) ctx.running = true;
					return method(value, name, args.map(arg => arg(ctx)), ctx.now, dates);
				};
			} else result = ctx => field(ref(ctx), name);
		}
		return result;
	};
	function expression(minimum = 1): Expression {
		let left = unary();
		while (i < tokens.length) {
			const op = tokens[i]!;
			const rank = Object.hasOwn(precedence, op) ? precedence[op]! : 0;
			if (rank < minimum) break;
			i++;
			const right = expression(rank + 1), previous = left;
			left = ctx => op === "&&" ? previous(ctx) && right(ctx) : op === "||" ? previous(ctx) || right(ctx) : binary(op, previous(ctx), right(ctx));
		}
		return left;
	}
	const evaluate = expression();
	if (i !== tokens.length) throw new Error(`Unexpected token: ${tokens[i]}`);
	return evaluate;
}

export function compileCsvFormula(source: string, headers: string[], types?: ReadonlyMap<number, ViewColumnType>, options: CsvFormulaOptions = {}): (row: string[], now: number) => { text: string; running: boolean } {
	const dependencies = new Map<string, Expression>();
	const visiting = new Set<string>();
	const resolveFormula = (name: string): Expression => {
		const key = name.trim().toLowerCase();
		const existing = dependencies.get(key);
		if (existing) return existing;
		if (visiting.has(key)) throw new Error(`Circular formula reference: ${name}`);
		const definition = options.formulas?.get(key);
		if (!definition) throw new Error(`Unknown formula: ${name}`);
		visiting.add(key);
		const evaluate = compileExpression(definition.source, headers, types, options, resolveFormula);
		visiting.delete(key);
		const column = definition.column;
		const read = (context: Context): Value => {
			const cache = context.formulas ??= new Map<string, Value>();
			const cached = cache.get(key);
			if (cached !== undefined) return cached;
			const raw = column === undefined ? "" : context.row[column] ?? "";
			const value = raw.trim() && column !== undefined ? cellValue(raw, types?.get(column)) : evaluate(context);
			cache.set(key, value);
			return value;
		};
		dependencies.set(key, read);
		return read;
	};
	const evaluate = compileExpression(source, headers, types, options, resolveFormula);
	return (row, now) => {
		const context = { row, now, running: false, steps: 10000 };
		try {
			const value = evaluate(context);
			return { text: asText(options.asCondition ? Boolean(value) : value).slice(0, 2048), running: context.running };
		} catch (error) {
			if (options.throwOnError) throw error;
			return { text: "", running: false };
		}
	};
}
