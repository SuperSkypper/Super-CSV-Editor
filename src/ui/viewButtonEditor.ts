import { setIcon } from "obsidian";
import { buttonComparisons, buttonStepLabels, isButtonComparison, takesButtonValue, type ButtonCondition, type ButtonRules, type ButtonStep } from "../parser/buttonRules.ts";
import { isButtonEmoji, viewColumn, type ButtonOptions } from "../parser/savedViews.ts";
import type { FormulaDefinition } from "./csvFormula.ts";
import { createFormulaInput } from "./formulaInput.ts";
import { mountPropertyAutosave } from "./propertyAutosave.ts";
import { buttonFormulaText, compileRowButton, editableButtonRules, finishLogRules, formatButtonTimestamp } from "./rowButton.ts";
import { readButtonFormula } from "../parser/buttonFormula.ts";
import { mountOrderingPicker } from "./viewOrdering.ts";

function mountRuleList<T>(
	panel: HTMLElement,
	addLabel: string,
	render: (row: HTMLElement, value?: T) => () => T,
	onAdd: () => void,
	onRemove: () => void,
) {
	const list = panel.createDiv({ cls: "super-csv-editor-button-rule-list" });
	const readers: (() => T)[] = [];
	const addRow = (value?: T) => {
		const row = list.createDiv({ cls: "super-csv-editor-button-rule" });
		const body = row.createDiv({ cls: "super-csv-editor-button-rule-fields" });
		const read = render(body, value);
		readers.push(read);
		const remove = row.createEl("button", { cls: "clickable-icon", attr: { type: "button", "aria-label": addLabel === "Add condition" ? "Remove condition" : "Remove action" } });
		setIcon(remove, "x");
		remove.addEventListener("click", () => {
			readers.splice(readers.indexOf(read), 1);
			row.remove();
			onRemove();
		});
		return body;
	};
	const add = panel.createEl("button", { cls: "super-csv-editor-button-add-rule", text: addLabel, attr: { type: "button" } });
	add.addEventListener("click", () => {
		addRow().querySelector<HTMLElement>(".super-csv-editor-button-picker, textarea")?.focus();
		onAdd();
	});
	return { addRow, read: () => readers.map(read => read()), isEmpty: () => readers.length === 0 };
}

export function mountButtonEditor(
	form: HTMLFormElement,
	name: HTMLInputElement,
	initial: ButtonOptions | undefined,
	headers: string[],
	formulas: ReadonlyMap<string, FormulaDefinition>,
	save: (name: string, options: ButtonOptions) => Promise<void>,
	dismiss: () => void,
	remove?: () => Promise<void>,
): () => void {
	form.addClass("super-csv-editor-button-editor");
	const dialog = form.parentElement!.createEl("dialog", {
		cls: "super-csv-editor-button-dialog",
		attr: { "aria-label": initial ? "Edit button" : "Add button" },
	});
	dialog.append(form);
	dialog.addEventListener("cancel", event => {
		event.preventDefault();
		dismiss();
	});
	const isBackdrop = (event: MouseEvent) => {
		if (event.target !== dialog) return false;
		const bounds = dialog.getBoundingClientRect();
		return event.clientX < bounds.left || event.clientX >= bounds.right ||
			event.clientY < bounds.top || event.clientY >= bounds.bottom;
	};
	let pressedBackdrop = false;
	dialog.addEventListener("pointerdown", event => {
		pressedBackdrop = event.isPrimary && event.button === 0 && isBackdrop(event);
	});
	dialog.addEventListener("pointercancel", () => { pressedBackdrop = false; });
	dialog.addEventListener("click", event => {
		const dismissOnClick = pressedBackdrop && isBackdrop(event);
		pressedBackdrop = false;
		if (!dismissOnClick) return;
		event.preventDefault();
		event.stopPropagation();
		dismiss();
	});
	const selectField = (parent: HTMLElement, label: string, choices: [string, string][], value: string, kind: "property" | "operator" | "action" | "match mode") => {
		const options = choices.map(([value, label]) => ({ value, label }));
		if (!options.some(option => option.value === value)) options.push({ value, label: value });
		const trigger = parent.createEl("button", {
			cls: "super-csv-editor-button-picker",
			attr: { type: "button", "aria-label": label, "aria-expanded": "false" },
		});
		trigger.value = value;
		const text = trigger.createSpan();
		const refresh = () => {
			const selected = options.find(option => option.value === trigger.value)?.label ?? trigger.value;
			text.setText(selected);
			trigger.title = selected;
		};
		setIcon(trigger.createSpan({ cls: "super-csv-editor-view-picker-chevron", attr: { "aria-hidden": "true" } }), "chevrons-up-down");
		trigger.addEventListener("change", refresh);
		trigger.addEventListener("click", () => picker.open(trigger, options, trigger.value, next => {
			trigger.value = next;
			trigger.dispatchEvent(new Event("change", { bubbles: true }));
		}, kind));
		refresh();
		return trigger;
	};
	const saved = initial && (initial.action === "formula" ? initial.expression : editableButtonRules(initial, headers));
	const emojiField = form.createEl("label", { cls: "super-csv-editor-button-emoji-field", text: "Emoji" });
	const emoji = emojiField.createEl("input", { value: initial?.emoji ?? "", attr: { type: "text", maxlength: "40", "aria-label": "Button emoji" } });
	const available = headers.filter(header => header.trim() && viewColumn(headers, header) >= 0).map<[string, string]>(column => [column, column]);
	const columnField = (parent: HTMLElement, label: string, value = "", placeholder = "Choose a column") =>
		selectField(parent, label, [["", placeholder], ...available], value, "property");
	const textField = (parent: HTMLElement, label: string, value = "") =>
		parent.createEl("input", { value, attr: { type: "text", "aria-label": label, placeholder: label } });
	const requireColumn = (column: string) => {
		if (!column) throw new Error("Choose a column for each rule.");
		return column;
	};
	const requireFormula = (input: HTMLTextAreaElement) => {
		if (!input.value.trim()) throw new Error("Enter a formula for each formula rule.");
		return input.value.trim();
	};
	type EditorMode = NonNullable<ButtonRules["editorMode"]>;
	const modeChooser = form.createDiv({ cls: "super-csv-editor-button-modes", attr: { role: "group", "aria-label": "Editor mode" } });
	const modes = { visual: "If/Else", formula: "Formula" } as const;
	const modeButtons = new Map<EditorMode, HTMLButtonElement>();
	const panels = form.createDiv({ cls: "super-csv-editor-button-mode-content" });
	const picker = mountOrderingPicker(form, panels);
	dialog.addEventListener("scroll", () => picker.close());
	const modeScroll = new Map<EditorMode, number>();
	type EditorContent = ButtonRules | string;
	let working: EditorContent = saved ?? { mode: "all", conditions: [], then: [] };
	const mountMode = (editorMode: EditorMode, source: EditorContent): {
		container: HTMLElement; read: () => EditorContent; original: string | undefined; source: EditorContent;
	} => {
		const rules = editorMode === "visual" && typeof source === "string" ? readButtonFormula(source) : source;
		const container = panels.createDiv({ cls: "super-csv-editor-button-mode-panel" });
		if (editorMode === "formula") {
			const original = typeof source === "string" ? source.trim() : buttonFormulaText(source);
			const formula = createFormulaInput(container, original, "Formula", 8, null);
			container.createDiv({ cls: "super-csv-editor-view-width-hint", text: 'Use ["Column", value] for each update. Wrap the updates in a list.' });
			const preset = !initial && !original && finishLogRules(headers);
			if (preset) {
				const load = container.createEl("button", { text: "Load log template", attr: { type: "button" } });
				load.addEventListener("click", () => {
					formula.value = buttonFormulaText(preset);
					formula.dispatchEvent(new Event("input"));
					load.remove();
					commit();
				});
				formula.addEventListener("input", () => { load.hidden = !!formula.value.trim(); });
			}
			return { container, read: () => formula.value.trim(), original: JSON.stringify(original), source };
		}
		if (typeof rules === "string") throw new Error("Check the button formula.");
		const section = (title: string) => {
			const section = container.createDiv({ cls: "super-csv-editor-button-rule-section", attr: { role: "group", "aria-label": title } });
			section.createDiv({ cls: "super-csv-editor-button-rule-title", text: title });
			return section;
		};
		const ifSection = section("If");
		const mode = selectField(ifSection, "How to match conditions", [["all", "All conditions match"], ["any", "Any condition matches"]], rules.mode, "match mode");
		const renderCondition = (parent: HTMLElement, condition?: ButtonCondition): (() => ButtonCondition) => {
			const formula = condition?.operator === "formula";
			const fields = parent.createDiv({ cls: "super-csv-editor-button-rule-selects" });
			const column = columnField(fields, "Condition column", formula ? "" : condition?.column);
			const options: [string, string][] = Object.entries(buttonComparisons);
			if (formula) options.push(["formula", "Formula"]);
			const operator = selectField(fields, "Operator", options, condition?.operator ?? "is", "operator");
			const value = textField(parent, "Value", formula ? "" : condition?.value);
			const source = formula ? createFormulaInput(parent, condition.expression) : undefined;
			const reflect = () => {
				const custom = operator.value === "formula";
				column.hidden = custom;
				value.hidden = !isButtonComparison(operator.value) || !takesButtonValue(operator.value);
				const label = source?.closest("label");
				if (label) label.hidden = !custom;
			};
			operator.addEventListener("change", reflect);
			reflect();
			return () => {
				if (operator.value === "formula" && source) return { operator: "formula", expression: requireFormula(source) };
				if (!isButtonComparison(operator.value)) throw new Error("Choose an operator.");
				return {
					column: requireColumn(column.value), operator: operator.value,
					...(takesButtonValue(operator.value) && { value: value.value }),
				};
			};
		};
		const renderAction = (parent: HTMLElement, step?: ButtonStep): (() => ButtonStep) => {
			const fields = parent.createDiv({ cls: "super-csv-editor-button-rule-selects" });
			const destination = columnField(fields, "Column to update", step?.column);
			const choices: [string, string][] = [["", "Choose an action"], ...Object.entries(buttonStepLabels)];
			if (step?.kind === "formula") choices.push(["formula", "Formula"]);
			const action = selectField(fields, "Action type", choices, step?.kind === "text" && !step.value ? "clear" : step?.kind ?? "", "action");
			const details = parent.createDiv({ cls: "super-csv-editor-button-rule-fields" });
			const buildFields = () => {
				details.empty();
				switch (action.value) {
					case "copy": {
						const source = columnField(details, "Source column", step?.kind === "copy" ? step.source : undefined);
						return (column: string): ButtonStep => ({ column, kind: "copy", source: requireColumn(source.value) });
					}
					case "now": {
						const field = details.createEl("label", { text: "Date format" });
						const format = field.createEl("input", {
							value: step?.kind === "now" ? step.format ?? "" : "",
							// eslint-disable-next-line obsidianmd/ui/sentence-case -- Date-format tokens are case-sensitive.
							attr: { type: "text", placeholder: "YYYY-MM-DD[T]HH:mm:ss", spellcheck: "false", autocapitalize: "off" },
						});
						const preview = details.createDiv({ cls: "super-csv-editor-view-width-hint" });
						const showPreview = () => preview.setText(`Preview: ${formatButtonTimestamp(Date.now(), format.value.trim())}`);
						format.addEventListener("input", showPreview);
						format.addEventListener("change", showPreview);
						showPreview();
						return (column: string): ButtonStep => ({ column, kind: "now", format: format.value.trim() || undefined });
					}
					case "duration": {
						const startLabel = details.createEl("label", { text: "Start" });
						const start = columnField(startLabel, "Start column", step?.kind === "duration" ? step.start : undefined, "Choose start column");
						const endLabel = details.createEl("label", { text: "End" });
						const end = columnField(endLabel, "End column", step?.kind === "duration" ? step.end : undefined, "Current time");
						return (column: string): ButtonStep => ({ column, kind: "duration", start: requireColumn(start.value), end: end.value || undefined });
					}
					case "formula": {
						const source = createFormulaInput(details, step?.kind === "formula" ? step.expression : undefined);
						return (column: string): ButtonStep => ({ column, kind: "formula", expression: requireFormula(source) });
					}
					case "clear": return (column: string): ButtonStep => ({ column, kind: "clear" });
					case "text": {
						const value = textField(details, "Value", step?.kind === "text" ? step.value : undefined);
						return (column: string): ButtonStep => {
							if (!value.value) throw new Error("Enter a value or choose Clear value.");
							return { column, kind: "text", value: value.value };
						};
					}
					default: return (): ButtonStep => { throw new Error("Choose an action type."); };
				}
			};
			let read = buildFields();
			action.addEventListener("change", () => { read = buildFields(); });
			return () => read(requireColumn(destination.value));
		};
		let template: HTMLButtonElement | undefined;
		const updateTemplate = () => {
			if (template) template.hidden = !conditions.isEmpty() || !then.isEmpty() || !otherwise.isEmpty();
		};
		const applyRemoval = () => {
			updateTemplate();
			commit();
		};
		const conditions = mountRuleList(ifSection, "Add condition", renderCondition, updateTemplate, applyRemoval);
		const then = mountRuleList(section("Then"), "Add action", renderAction, updateTemplate, applyRemoval);
		const otherwise = mountRuleList(section("Else"), "Add action", renderAction, updateTemplate, applyRemoval);
		for (const value of rules.conditions) conditions.addRow(value);
		for (const step of rules.then) then.addRow(step);
		for (const step of rules.otherwise ?? []) otherwise.addRow(step);
		const preset = !initial && finishLogRules(headers);
		if (preset) {
			const load = container.createEl("button", { text: "Load log template", attr: { type: "button" } });
			template = load;
			load.addEventListener("click", () => {
				if (!conditions.isEmpty() || !then.isEmpty() || !otherwise.isEmpty()) return;
				for (const value of preset.conditions) conditions.addRow(value);
				for (const step of preset.then) then.addRow(step);
				for (const step of preset.otherwise ?? []) otherwise.addRow(step);
				load.remove();
				commit();
			});
		}
		const read = (): ButtonRules => {
			const fallback = otherwise.read();
			return {
				editorMode: "visual",
				mode: mode.value === "any" ? "any" : "all",
				conditions: conditions.read(), then: then.read(), otherwise: fallback.length ? fallback : undefined,
			};
		};
		let original: string | undefined;
		try {
			original = JSON.stringify(read());
		} catch {
			// Incomplete saved rules can still be opened and repaired.
		}
		return { container, read, original, source };
	};
	const modePanels = new Map<EditorMode, ReturnType<typeof mountMode>>();
	let activeMode: EditorMode = typeof working === "string" ? "formula" : working.editorMode ?? "visual";
	let active = mountMode(activeMode, working);
	modePanels.set(activeMode, active);
	for (const editorMode of ["visual", "formula"] as const) {
		const button = modeChooser.createEl("button", {
			text: modes[editorMode], attr: { type: "button", "aria-pressed": String(editorMode === activeMode) },
		});
		modeButtons.set(editorMode, button);
		button.addEventListener("click", () => {
			if (editorMode === activeMode) return;
			picker.close();
			commit();
			let next = modePanels.get(editorMode);
			if (!next || next.source !== working) {
				try {
					const previous = next;
					next = mountMode(editorMode, working);
					previous?.container.remove();
					modePanels.set(editorMode, next);
				} catch (error) {
					status.setText(error instanceof Error ? error.message : String(error));
					status.dataset.state = "error";
					return;
				}
			}
			modeScroll.set(activeMode, panels.scrollTop);
			active.container.hidden = true;
			active = next;
			activeMode = editorMode;
			active.container.hidden = false;
			panels.scrollTop = modeScroll.get(editorMode) ?? 0;
			for (const [mode, toggle] of modeButtons) toggle.setAttribute("aria-pressed", String(mode === activeMode));
		});
	}
	const status = form.createDiv({ cls: "super-csv-editor-formula-feedback", attr: { role: "status" } });
	const optionsFor = (content: EditorContent, symbol: string): ButtonOptions => typeof content === "string"
		? { emoji: symbol, action: "formula", expression: content }
		: { emoji: symbol, action: "rules", rules: content };
	const baseline = initial && saved ? { title: name.value.trim(), options: optionsFor(saved, initial.emoji) } : undefined;
	const commit = mountPropertyAutosave(form, status, () => {
		const title = name.value.trim();
		if (!title) {
			if (initial) throw new Error("Enter a column name.");
			return;
		}
		if (!isButtonEmoji(emoji.value.trim())) throw new Error("Enter a single emoji.");
		const draft = active.read();
		const rules = JSON.stringify(draft) === active.original ? active.source : draft;
		const options = optionsFor(rules, emoji.value.trim());
		compileRowButton(options, headers, undefined, formulas);
		if (JSON.stringify(rules) !== JSON.stringify(working)) working = rules;
		return { title, options };
	}, ({ title, options }) => save(title, options), baseline, "Button updated");
	if (remove) {
		const footer = form.createDiv({ cls: "super-csv-editor-button-editor-footer" });
		const button = footer.createEl("button", { text: "Remove button", cls: "super-csv-editor-button-remove", attr: { type: "button" } });
		button.addEventListener("click", () => {
			if (button.disabled) return;
			button.disabled = true;
			void remove().catch(error => {
				status.setText(error instanceof Error ? error.message : String(error));
				status.dataset.state = "error";
			}).finally(() => { button.disabled = false; });
		});
	}
	dialog.showModal();
	return () => {
		picker.close();
		commit();
		dialog.close();
	};
}
