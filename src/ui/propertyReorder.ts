import { Menu } from "obsidian";

interface PropertyRow {
	row: HTMLElement;
	handle: HTMLButtonElement;
}

export function wirePropertyReorder(
	list: HTMLElement,
	rows: PropertyRow[],
	move: (from: number, to: number) => void,
	menuParent: HTMLElement = list.parentElement ?? list,
): void {
	let dragged: PropertyRow | undefined;
	let marker: HTMLElement | undefined;
	const clearMarker = () => {
		marker?.removeAttribute("data-property-drop");
		marker = undefined;
	};
	const finish = () => {
		clearMarker();
		dragged?.row.removeClass("is-dragging");
		dragged = undefined;
	};
	const destination = (from: number, target: number, after: boolean): number => {
		const slot = target + Number(after);
		return slot > from ? slot - 1 : slot;
	};
	list.addEventListener("dragleave", event => {
		if (!list.contains(event.relatedTarget as Node | null)) clearMarker();
	});
	for (const item of rows) {
		const { row, handle } = item;
		handle.draggable = rows.length > 1;
		handle.disabled = !handle.draggable;
		handle.addEventListener("dragstart", event => {
			if (!event.dataTransfer || !handle.draggable) return;
			dragged = item;
			const bounds = row.getBoundingClientRect();
			event.dataTransfer.effectAllowed = "move";
			event.dataTransfer.setData("application/x-super-csv-property", String(rows.indexOf(item)));
			event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top);
		});
		handle.addEventListener("dragend", finish);
		const isAfter = (y: number) => {
			const bounds = row.getBoundingClientRect();
			return y >= bounds.top + bounds.height / 2;
		};
		row.addEventListener("dragover", event => {
			if (!dragged) return;
			event.preventDefault();
			dragged.row.addClass("is-dragging");
			clearMarker();
			const after = isAfter(event.clientY);
			const from = rows.indexOf(dragged);
			if (destination(from, rows.indexOf(item), after) === from) return;
			marker = row;
			row.setAttribute("data-property-drop", after ? "after" : "before");
		});
		row.addEventListener("drop", event => {
			if (!dragged) return;
			event.preventDefault();
			const from = rows.indexOf(dragged);
			const to = destination(from, rows.indexOf(item), isAfter(event.clientY));
			finish();
			move(from, to);
		});
		handle.addEventListener("keydown", event => {
			if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
			event.preventDefault();
			event.stopPropagation();
			const from = rows.indexOf(item);
			move(from, from + (event.key === "ArrowUp" ? -1 : 1));
		});
		handle.addEventListener("click", event => {
			const menu = Menu.forEvent(event).setParentElement(menuParent);
			menu.addItem(action => action.setTitle("Move up").setIcon("arrow-up").setDisabled(rows.indexOf(item) === 0).onClick(() => {
				const from = rows.indexOf(item);
				move(from, from - 1);
			}));
			menu.addItem(action => action.setTitle("Move down").setIcon("arrow-down").setDisabled(rows.indexOf(item) === rows.length - 1).onClick(() => {
				const from = rows.indexOf(item);
				move(from, from + 1);
			}));
			menu.showAtMouseEvent(event);
		});
	}
}
