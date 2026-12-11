export const buttonComparisons = {
	is: "Is", "is-not": "Is not", contains: "Contains", "not-contains": "Does not contain",
	"starts-with": "Starts with", "ends-with": "Ends with", empty: "Is empty", "not-empty": "Is not empty",
	greater: "Is greater than", less: "Is less than", "date-started": "Is a date at or before now",
} as const;
export type ButtonComparison = keyof typeof buttonComparisons;
export type ButtonCondition = { operator: ButtonComparison; column: string; value?: string } |
	{ operator: "formula"; expression: string };

export const buttonStepLabels = {
	text: "Set value", clear: "Clear value", copy: "Copy from column", now: "Set current date and time", duration: "Calculate duration",
} as const;
export type ButtonStep = { column: string } & (
	{ kind: "text"; value: string } | { kind: "clear" } |
	{ kind: "copy"; source: string } |
	{ kind: "now"; format?: string } |
	{ kind: "duration"; start: string; end?: string } |
	{ kind: "formula"; expression: string }
);

export interface ButtonRules {
	editorMode?: "visual" | "formula";
	mode: "all" | "any";
	conditions: ButtonCondition[];
	then: ButtonStep[];
	otherwise?: ButtonStep[];
}

export function takesButtonValue(operator: ButtonComparison): boolean {
	return operator !== "empty" && operator !== "not-empty" && operator !== "date-started";
}

export function isButtonComparison(value: string): value is ButtonComparison {
	return Object.hasOwn(buttonComparisons, value);
}

function isFormula(value: unknown): boolean {
	return typeof value === "string" && value.trim() !== "" && value.length <= 2048;
}

function isCondition(value: unknown): boolean {
	if (!value || typeof value !== "object" || !("operator" in value) || typeof value.operator !== "string") return false;
	if (value.operator === "formula") return "expression" in value && isFormula(value.expression);
	return isButtonComparison(value.operator) && "column" in value && typeof value.column === "string" &&
		(!takesButtonValue(value.operator) || ("value" in value && typeof value.value === "string"));
}

function isStep(value: unknown): boolean {
	if (!value || typeof value !== "object" || !("column" in value) || typeof value.column !== "string" || !("kind" in value)) return false;
	const optionalColumn = (column: unknown) => column === undefined || typeof column === "string";
	switch (value.kind) {
		case "text": return "value" in value && typeof value.value === "string";
		case "clear": return true;
		case "copy": return "source" in value && typeof value.source === "string";
		case "now": return !("format" in value) || value.format === undefined || typeof value.format === "string";
		case "duration": return "start" in value && typeof value.start === "string" && (!("end" in value) || optionalColumn(value.end));
		case "formula": return "expression" in value && isFormula(value.expression);
		default: return false;
	}
}

export function isButtonRules(value: unknown): value is ButtonRules {
	return !!value && typeof value === "object" &&
		"mode" in value && (value.mode === "all" || value.mode === "any") &&
		(!("editorMode" in value) || value.editorMode === undefined || value.editorMode === "visual" || value.editorMode === "formula") &&
		"conditions" in value && Array.isArray(value.conditions) && value.conditions.every(isCondition) &&
		"then" in value && Array.isArray(value.then) && value.then.length > 0 && value.then.every(isStep) &&
		(!("otherwise" in value) || value.otherwise === undefined || (Array.isArray(value.otherwise) && value.otherwise.every(isStep)));
}

export function renameButtonRules(rules: ButtonRules, rename: (column: string) => string): ButtonRules {
	const renameOptional = (column?: string) => column === undefined ? undefined : rename(column);
	const renameStep = (step: ButtonStep): ButtonStep => {
		const column = rename(step.column);
		switch (step.kind) {
			case "copy": return { ...step, column, source: rename(step.source) };
			case "duration": return { ...step, column, start: rename(step.start), end: renameOptional(step.end) };
			default: return { ...step, column };
		}
	};
	return {
		...rules,
		conditions: rules.conditions.map(condition => condition.operator === "formula" ? condition : { ...condition, column: rename(condition.column) }),
		then: rules.then.map(renameStep),
		otherwise: rules.otherwise?.map(renameStep),
	};
}
