/** Keep the scrollbar continuous while mounting only nearby groups of rows.
 * Each unloaded group retains its measured height, including multiline cells.
 */
const GROUP_SIZE = 48;

export class VirtualRows {
	private readonly blocks = new Map<Element, { rows: number[]; mounted: boolean }>();
	private readonly bodyForRow = new Map<number, HTMLElement>();
	private readonly observer: IntersectionObserver;

	constructor(
		table: HTMLElement,
		scroll: HTMLElement,
		rows: number[],
		wire: (body: HTMLElement) => void,
		private draw: (body: HTMLElement, row: number) => void,
		private forget: (row: number) => void,
		private editing: () => number | undefined,
		private repaint: () => void,
	) {
		this.observer = new IntersectionObserver((entries) => {
			let changed = false;
			for (const entry of entries) {
				const body = entry.target as HTMLElement;
				const block = this.blocks.get(body);
				if (!block || block.mounted === entry.isIntersecting) continue;
				if (entry.isIntersecting) {
					this.mount(body);
				} else {
					const editorRow = this.editing();
					if (editorRow !== undefined && block.rows.includes(editorRow)) continue;
					const height = body.getBoundingClientRect().height;
					if (height <= 0) continue;
					for (const row of block.rows) this.forget(row);
					body.empty();
					body.createEl("tr").style.height = `${height}px`;
					block.mounted = false;
				}
				changed = true;
			}
			if (changed) this.repaint();
		}, { root: scroll, rootMargin: "600px 0px" });

		let rowHeight = 30;
		for (let start = 0; start < rows.length; start += GROUP_SIZE) {
			const body = table.createEl("tbody");
			const group = rows.slice(start, start + GROUP_SIZE);
			this.blocks.set(body, { rows: group, mounted: false });
			for (const row of group) this.bodyForRow.set(row, body);
			wire(body);
			if (start === 0) {
				this.mount(body);
				rowHeight = body.getBoundingClientRect().height / group.length || rowHeight;
			} else {
				body.createEl("tr").style.height = `${group.length * rowHeight}px`;
			}
			this.observer.observe(body);
		}
	}

	private mount(body: HTMLElement): void {
		const block = this.blocks.get(body);
		if (!block || block.mounted) return;
		body.empty();
		for (const row of block.rows) this.draw(body, row);
		block.mounted = true;
	}

	reveal(row: number): void {
		const body = this.bodyForRow.get(row);
		if (body) this.mount(body);
	}

	dispose(): void {
		this.observer.disconnect();
		this.blocks.clear();
		this.bodyForRow.clear();
	}
}
