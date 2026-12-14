import { Menu, Notice, setIcon } from "obsidian";
import type { CsvTable } from "../parser/csv.ts";
import { viewColumn, type ViewOrderRule } from "../parser/savedViews.ts";
import { columnLabel, columnPresentation } from "./columnPresentation.ts";

export type OrderingKind = "sort" | "group";

const directionLabels = {
	date: { asc: "Old to new", desc: "New to old" },
	number: { asc: "0 → 9", desc: "9 → 0" },
	text: { asc: "A → Z", desc: "Z → A" },
};
export type PickerOption = { value: string; label: string; icon?: string };
type PickerKind = "column" | "direction" | "property" | "operator" | "match mode" | "action";

export function mountOrderingPicker(controls: HTMLElement, scrollFrame?: HTMLElement): {
	open: (trigger: HTMLButtonElement, options: PickerOption[], selected: string | undefined, choose: (value: string) => void, kind?: PickerKind) => void;
	close: (restoreFocus?: boolean) => void;
} {
	const panel = controls.createDiv({ cls: "super-csv-editor-order-column-picker" });
	panel.hidden = true;
	const searchBox = panel.createDiv({ cls: "super-csv-editor-view-search" });
	setIcon(searchBox.createSpan({ attr: { "aria-hidden": "true" } }), "search");
	const search = searchBox.createEl("input", { attr: { type: "search", "aria-label": "Find a column", placeholder: "Find a column…" } });
	const results = panel.createDiv({ cls: "super-csv-editor-order-column-results" });
	let trigger: HTMLButtonElement | undefined;
	let options: PickerOption[] = [];
	let selected: string | undefined;
	let choose: (value: string) => void;
	let kind: PickerKind = "column";
	let buttons: HTMLButtonElement[] = [];
	const close = (restoreFocus = false) => {
		const previous = trigger;
		trigger = undefined;
		panel.hidden = true;
		scrollFrame?.removeEventListener("scroll", closeOnScroll);
		previous?.setAttribute("aria-expanded", "false");
		if (restoreFocus) previous?.focus({ preventScroll: true });
	};
	const closeOnScroll = () => close();
	const render = () => {
		const query = search.value.trim().toLowerCase();
		results.empty();
		buttons = [];
		for (const { value, label, icon } of options) {
			if (!label.toLowerCase().includes(query)) continue;
			const button = results.createEl("button", { cls: "clickable-icon", attr: { type: "button", title: label } });
			if (value === selected) button.setAttribute("aria-current", "true");
			if (icon) setIcon(button, icon);
			button.createSpan({ text: label });
			if (kind !== "column" && value === selected) {
				setIcon(button.createSpan({ cls: "super-csv-editor-order-choice-check", attr: { "aria-hidden": "true" } }), "check");
			}
			button.addEventListener("click", () => {
				close(true);
				if (value !== selected) choose(value);
			});
			buttons.push(button);
		}
		if (!buttons.length) results.createDiv({ cls: "super-csv-editor-order-column-empty", text: `No matching ${kind === "property" ? "columns" : `${kind}s`}` });
	};
	search.addEventListener("input", render);
	search.addEventListener("change", event => event.stopPropagation());
	controls.addEventListener("pointerdown", event => {
		const path = event.composedPath();
		if (trigger && !path.includes(panel) && !path.includes(trigger)) close();
	});
	panel.addEventListener("focusout", event => {
		const next = event.relatedTarget as Node | null;
		if (next && next !== trigger && !panel.contains(next)) close();
	});
	controls.addEventListener("keydown", event => {
		if (!trigger || event.key !== "Escape") return;
		event.preventDefault();
		event.stopPropagation();
		close(true);
	});
	panel.addEventListener("keydown", event => {
		if (event.isComposing) return;
		if (event.key === "Enter" && event.target === search) {
			event.preventDefault();
			buttons[0]?.click();
		}
		if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
		event.preventDefault();
		const active = buttons.indexOf(event.target as HTMLButtonElement);
		const next = event.key === "ArrowDown" ? buttons[active + 1] : buttons[active < 0 ? buttons.length - 1 : active - 1];
		(next ?? search).focus();
	});
	return {
		open: (button, choices, current, onChoose, pickerKind = "column") => {
			const wasOpen = trigger === button;
			close();
			if (wasOpen) return;
			trigger = button;
			options = choices;
			selected = current;
			choose = onChoose;
			kind = pickerKind;
			panel.toggleClass("is-direction-picker", kind === "direction" || kind === "operator");
			const searchLabel = kind === "property" ? "Find a column" : `Find a${kind === "operator" || kind === "action" ? "n" : ""} ${kind}`;
			search.setAttribute("aria-label", searchLabel);
			search.placeholder = `${searchLabel}…`;
			button.setAttribute("aria-expanded", "true");
			search.value = "";
			render();
			const bounds = button.getBoundingClientRect();
			const frame = controls.getBoundingClientRect();
			if (kind === "property" || kind === "operator" || kind === "match mode" || kind === "action") {
				const width = Math.min(frame.width, kind === "operator" ? 188 : 235);
				const left = Math.max(0, Math.min(frame.width - width, bounds.left - frame.left));
				panel.setCssProps({ width: `${width}px`, left: `${left}px`, right: "auto" });
			}
			const viewport = controls.ownerDocument.defaultView?.visualViewport;
			const viewportTop = viewport?.offsetTop ?? 0;
			const viewportHeight = viewport?.height ?? controls.ownerDocument.documentElement.clientHeight;
			const scrollBounds = scrollFrame?.getBoundingClientRect();
			const availableTop = Math.max(viewportTop, scrollBounds?.top ?? viewportTop);
			const availableBottom = Math.min(viewportTop + viewportHeight, scrollBounds?.bottom ?? Infinity);
			const below = availableBottom - bounds.bottom;
			const aboveRoom = bounds.top - availableTop;
			const above = below < 200 && aboveRoom > below;
			panel.style.top = above ? "auto" : `${bounds.bottom - frame.top + 4}px`;
			panel.style.bottom = above ? `${frame.bottom - bounds.top + 4}px` : "auto";
			panel.style.setProperty("--super-csv-column-picker-room", `${Math.max(0, (above ? aboveRoom : below) - 8)}px`);
			panel.hidden = false;
			scrollFrame?.addEventListener("scroll", closeOnScroll);
			search.focus({ preventScroll: true });
		},
		close,
	};
}

export function mountOrderingControls(
	container: HTMLElement,
	table: Pick<CsvTable, "headers" | "rows">,
	kind: OrderingKind,
	initial: ViewOrderRule[],
	onChange: (rules: ViewOrderRule[]) => void | Promise<void>,
	onLayout?: () => void,
	presentation?: (col: number) => ReturnType<typeof columnPresentation>,
	columnOptions?: { value: string; label: string; index: number }[],
): void {
	let rules = initial;
	let dragged: { index: number; row: HTMLElement } | undefined;
	let dropMarker: HTMLElement | undefined;
	let sortRows: HTMLElement[] = [];
	let saving = false;
	let addingSort = false;
	const { headers, rows } = table;
	const describe = presentation ?? ((col: number) => columnPresentation(rows, col));
	const choices = columnOptions ?? headers.flatMap((value, index) =>
		viewColumn(headers, value) === index ? [{ value, label: columnLabel(value, index), index }] : []);
	const columns = choices.map(choice => ({ ...choice, icon: describe(choice.index).icon }));
	const columnsByValue = new Map(columns.map(column => [column.value, column]));
	const controls = container.createEl("fieldset", { cls: "super-csv-editor-order-controls" });
	controls.createEl("legend", { text: kind === "sort" ? "Sort by" : "Group by" });
	const list = controls.createDiv({ cls: "super-csv-editor-order-list" });
	const picker = mountOrderingPicker(controls);

	const change = async (next: ViewOrderRule[], focus?: string): Promise<void> => {
		if (saving) return;
		saving = true;
		controls.disabled = true;
		try {
			await onChange(next);
			if (next.length > rules.length) addingSort = false;
			rules = next;
		} catch (error) {
			new Notice(error instanceof Error ? error.message : String(error));
		} finally {
			saving = false;
			controls.disabled = false;
			render();
			if (focus) controls.querySelector<HTMLElement>(`[data-order-focus="${focus}"]`)?.focus();
		}
	};

	const move = (from: number, to: number): void => {
		if (to < 0 || to >= rules.length || from === to) return;
		const next = [...rules];
		next.splice(to, 0, next.splice(from, 1)[0]!);
		void change(next, `move-${to}`);
	};

	const clearDropMarker = (): void => {
		dropMarker?.removeAttribute("data-sort-drop");
		dropMarker = undefined;
	};
	const finishDrag = (): void => {
		clearDropMarker();
		dragged?.row.removeClass("is-dragging");
		dragged = undefined;
	};
	const insertionSlot = (y: number): number => {
		const index = sortRows.findIndex(row => {
			const bounds = row.getBoundingClientRect();
			return y < bounds.top + bounds.height / 2;
		});
		return index < 0 ? sortRows.length : index;
	};
	const sortIndex = (from: number, slot: number): number => slot > from ? slot - 1 : slot;
	list.addEventListener("dragover", event => {
		if (!dragged) return;
		event.preventDefault();
		if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
		dragged.row.addClass("is-dragging");
		const slot = insertionSlot(event.clientY);
		clearDropMarker();
		if (sortIndex(dragged.index, slot) === dragged.index) return;
		const atEnd = slot === sortRows.length;
		dropMarker = sortRows[atEnd ? slot - 1 : slot];
		dropMarker?.setAttribute("data-sort-drop", atEnd ? "after" : "before");
	});
	list.addEventListener("dragleave", event => {
		if (!list.contains(event.relatedTarget as Node | null)) clearDropMarker();
	});
	list.addEventListener("drop", event => {
		if (!dragged) return;
		event.preventDefault();
		const from = dragged.index;
		const to = sortIndex(from, insertionSlot(event.clientY));
		finishDrag();
		move(from, to);
	});

	const render = (): void => {
		picker.close();
		finishDrag();
		sortRows = [];
		list.empty();
		const displayedRules = addingSort || (kind === "group" && rules.length === 0) ? [...rules, undefined] : rules;
		displayedRules.forEach((rule, index) => {
			const row = list.createDiv({ cls: "super-csv-editor-order-row" });
			const update = (next: ViewOrderRule, focus: string) => {
				const copy = [...rules];
				copy[index] = next;
				void change(copy, focus);
			};
			if (kind === "sort") {
				if (rule) sortRows.push(row);
				const handle = row.createEl("button", { cls: "clickable-icon super-csv-editor-order-handle", attr: {
					type: "button", "aria-label": `Move sort rule ${index + 1}`, "data-order-focus": `move-${index}`,
				} });
				setIcon(handle, "grip-vertical");
				handle.disabled = !rule;
				handle.draggable = !!rule && rules.length > 1;
				handle.addEventListener("dragstart", event => {
					if (!handle.draggable || !event.dataTransfer) return;
					dragged = { index, row };
					const bounds = row.getBoundingClientRect();
					event.dataTransfer.effectAllowed = "move";
					event.dataTransfer.setData("application/x-super-csv-sort-rule", String(index));
					event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top);
				});
				handle.addEventListener("dragend", finishDrag);
				handle.addEventListener("keydown", event => {
					if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
					event.preventDefault();
					move(index, index + (event.key === "ArrowUp" ? -1 : 1));
				});
				handle.addEventListener("click", event => {
					const menu = Menu.forEvent(event);
					menu.addItem(item => item.setTitle("Move up").setIcon("arrow-up").setDisabled(index === 0).onClick(() => move(index, index - 1)));
					menu.addItem(item => item.setTitle("Move down").setIcon("arrow-down").setDisabled(index === rules.length - 1).onClick(() => move(index, index + 1)));
					menu.showAtMouseEvent(event);
				});
			}
			const selects = row.createDiv({ cls: "super-csv-editor-order-selects" });
			const column = rule ? columnsByValue.get(rule.column) : undefined;
			const type = kind === "sort" && column ? describe(column.index).type : "text";
			const available = columns.filter(candidate => candidate.value === rule?.column || !rules.some(other => other.column === candidate.value));
			const placeholder = rule ? `Unavailable: ${rule.column}` : "Property";
			const button = selects.createEl("button", { cls: "super-csv-editor-order-column", attr: {
				type: "button", "aria-label": kind === "sort" ? `Sort column ${index + 1}` : "Group column", "aria-expanded": "false", "data-order-focus": `column-${index}`,
			} });
			button.toggleClass("is-placeholder", !rule);
			if (column) {
				setIcon(button.createSpan({ cls: "super-csv-editor-order-column-icon", attr: { "aria-hidden": "true" } }), column.icon);
			}
			button.createSpan({ cls: "super-csv-editor-order-column-label", text: column?.label ?? placeholder });
			setIcon(button.createSpan({ cls: "super-csv-editor-view-picker-chevron", attr: { "aria-hidden": "true" } }), "chevrons-up-down");
			button.addEventListener("click", () => picker.open(button, available, rule?.column, column => {
				update({ column, direction: rule?.direction ?? "asc" }, `column-${index}`);
			}));
			const currentDirection = rule?.direction ?? "asc";
			const directions = Object.entries(directionLabels[type]).map(([value, label]) => ({ value, label }));
			const changeDirection = (value: string) => {
				if (rule) update({ ...rule, direction: value === "desc" ? "desc" : "asc" }, `direction-${index}`);
			};
			if (kind === "sort") {
				const directionButton = selects.createEl("button", { cls: "super-csv-editor-order-direction", attr: {
					type: "button", "aria-label": `Sort direction ${index + 1}`, "aria-expanded": "false", "data-order-focus": `direction-${index}`,
				} });
				directionButton.disabled = !rule;
				directionButton.createSpan({ cls: "super-csv-editor-order-column-label", text: directionLabels[type][currentDirection] });
				setIcon(directionButton.createSpan({ cls: "super-csv-editor-view-picker-chevron", attr: { "aria-hidden": "true" } }), "chevrons-up-down");
				directionButton.addEventListener("click", () => picker.open(directionButton, directions, currentDirection, changeDirection, "direction"));
			} else {
				const direction = selects.createEl("select", { cls: "dropdown", attr: { "aria-label": "Group direction", "data-order-focus": `direction-${index}` } });
				for (const { value, label } of directions) direction.createEl("option", { text: label, value });
				direction.value = currentDirection;
				direction.disabled = !rule;
				direction.addEventListener("change", () => changeDirection(direction.value));
			}
			const remove = row.createEl("button", { cls: "clickable-icon", attr: {
				type: "button", "aria-label": kind === "sort" ? `Remove sort rule ${index + 1}` : "Remove grouping",
			} });
			setIcon(remove, "trash-2");
			remove.disabled = !rule && !addingSort;
			remove.addEventListener("click", () => {
				if (!rule) {
					addingSort = false;
					render();
					list.querySelector<HTMLButtonElement>("[data-order-focus=add]")?.focus();
					return;
				}
				const next = rules.filter((_, i) => i !== index);
				const focus = kind === "sort" && !next.length && !addingSort ? "add" : `column-${Math.max(0, Math.min(index, next.length - 1))}`;
				void change(next, focus);
			});
		});
		if (kind === "sort") {
			const hasAvailableColumn = columns.some(candidate => !rules.some(rule => rule.column === candidate.value));
			const add = list.createEl("button", { cls: "clickable-icon super-csv-editor-order-add", attr: { type: "button", "data-order-focus": "add" } });
			setIcon(add, "plus");
			add.createSpan({ text: "Add sort" });
			add.disabled = addingSort || !hasAvailableColumn;
			add.addEventListener("click", () => {
				addingSort = true;
				render();
				const field = list.querySelector<HTMLButtonElement>(`[data-order-focus="column-${rules.length}"]`);
				field?.scrollIntoView({ block: "nearest" });
				field?.click();
			});
		}
		onLayout?.();
	};
	render();
}
