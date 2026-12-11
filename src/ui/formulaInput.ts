import { regexLiteralAt } from "../parser/formulaTokens.ts";

function highlightFormula(source: string, target: HTMLElement): void {
	const tokens = /("(?:[^"\\\r\n]|\\.)*"?|'(?:[^'\\\r\n]|\\.)*'?)|((?:\d*\.\d+|\d+)(?:e[+-]?\d+)?\b)|([\p{L}_][\p{L}\p{N}_]*)|(==|!=|<=|>=|&&|\|\||[+*/%<>!-])/giu;
	target.empty();
	let cursor = 0;
	for (let match = tokens.exec(source); match; match = tokens.exec(source)) {
		const index = match.index;
		const [, string, value,, operator] = match;
		const previous = operator === "/" ? source.slice(0, index).trimEnd().at(-1) : undefined;
		const regex = operator === "/" && (!previous || /[([,=!<>+*%&|/-]/.test(previous)) ? regexLiteralAt(source, index) : null;
		const text = regex?.[0] ?? match[0];
		if (index > cursor) target.appendText(source.slice(cursor, index));
		cursor = index + text.length;
		tokens.lastIndex = cursor;
		const kind = string || regex ? "string"
			: value || /^(?:true|false|null)$/.test(text) ? "value"
			: operator ? "operator"
			: text === "column" || text === "note" || text === "formula" ? "keyword"
			: /^\s*\(/.test(source.slice(cursor)) ? "function" : undefined;
		if (kind) target.createSpan({ cls: `super-csv-editor-formula-${kind}`, text });
		else target.appendText(text);
	}
	target.appendText(source.slice(cursor) + "\u200b");
}

export function createFormulaInput(parent: HTMLElement, initial = "", label = "Formula", rows = 3, maxLength: number | null = 2048): HTMLTextAreaElement {
	const field = parent.createEl("label", { cls: "super-csv-editor-formula-field", text: label });
	const editor = field.createSpan({ cls: "super-csv-editor-formula-input" });
	editor.setCssProps({ "--super-csv-formula-min-lines": String(rows) });
	const highlight = editor.createSpan({ cls: "super-csv-editor-formula-highlight", attr: { "aria-hidden": "true" } });
	const input = editor.createEl("textarea", {
		cls: "super-csv-editor-formula-source",
		attr: { rows: String(rows), ...(maxLength !== null && { maxlength: String(maxLength) }), spellcheck: "false", autocapitalize: "off", placeholder: "Enter a formula" },
	});
	input.value = initial;
	const update = () => highlightFormula(input.value, highlight);
	input.addEventListener("input", update);
	input.addEventListener("change", update);
	update();
	return input;
}
