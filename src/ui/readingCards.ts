import { getReadProperty } from "./readingStatus.ts";
import {
	BasesView, Keymap, Menu, Notice, parseLinktext,
	type BasesEntry, type BasesPropertyId, type HoverPopover, type Plugin, type QueryController, type TFile,
} from "obsidian";

const VIEW_TYPE = "super-csv-reading-cards";
const DEFAULT_CARD_SIZE = 190;
const DEFAULT_IMAGE_RATIO = 0.85;
const DEFAULT_TITLE_LINES = 3;
const MAX_TITLE_LINES = 8;
const DEFAULT_READ_BUTTON_HEIGHT = 32;
const MIN_READ_BUTTON_HEIGHT = 24;
const MAX_READ_BUTTON_HEIGHT = 64;

function linkText(value: unknown): string {
	const item: unknown = Array.isArray(value) ? value[0] : value;
	if (typeof item !== "string") return "";
	return item.trim().replace(/^!?\[\[([^|\]]+)(?:\|[^\]]*)?\]\]$/, "$1");
}

function webUrl(value: string): string | undefined {
	if (!/^https?:\/\//i.test(value)) return;
	try {
		return new URL(value).href;
	} catch {
		return undefined;
	}
}

export function registerReadingCards(plugin: Plugin): void {
	// Bases was added in Obsidian 1.10. Keep CSV features available on earlier versions.
	if (typeof plugin.registerBasesView !== "function" || typeof BasesView !== "function") return;

	const undoByFile = new Map<TFile, () => void>();
	plugin.register(() => {
		for (const dismiss of undoByFile.values()) dismiss();
	});
	const views = new Set<ReadingCardsView>();

	class ReadingCardsView extends BasesView {
		readonly type = VIEW_TYPE;
		hoverPopover: HoverPopover | null = null;
		private readonly root: HTMLElement;
		private readonly pending = new Set<TFile>();
		private renderVersion = 0;

		constructor(controller: QueryController, parent: HTMLElement) {
			super(controller);
			this.root = parent.createDiv("super-csv-reading-cards");
			views.add(this);
			this.registerDomEvent(this.root.ownerDocument, "keydown", (event) => {
				if (event.defaultPrevented || event.key !== "Enter" || event.repeat || event.isComposing
					|| event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
				const container = this.app.workspace.getMostRecentLeaf()?.view.containerEl;
				if (!container) return;
				const doc = this.root.ownerDocument;
				if (doc.activeElement && doc.activeElement !== doc.body && !container.contains(doc.activeElement)) return;
				const button = this.firstVisibleUnread(container);
				if (!button) return;
				event.preventDefault();
				button.click();
			});
		}

		onunload(): void {
			views.delete(this);
			this.renderVersion++;
			this.root.remove();
		}

		firstVisibleUnread(container: HTMLElement): HTMLButtonElement | undefined {
			if (!container.contains(this.root) || !this.root.checkVisibility()) return;
			const doc = this.root.ownerDocument;
			const win = doc.defaultView;
			if (!win || doc.getSelection()?.isCollapsed === false) return;
			if (doc.activeElement?.closest("input, textarea, select, button, a, [contenteditable], [role='textbox'], [role='combobox']")) return;
			if (Array.from(doc.querySelectorAll<HTMLElement>(".modal-container, .menu, .suggestion-container"))
				.some((element) => element.checkVisibility())) return;

			let top = 0;
			let left = 0;
			let bottom = win.innerHeight;
			let right = win.innerWidth;
			for (let parent: HTMLElement | null = this.root; parent; parent = parent.parentElement) {
				const style = win.getComputedStyle(parent);
				const bounds = parent.getBoundingClientRect();
				if (style.overflowY !== "visible") {
					top = Math.max(top, bounds.top);
					bottom = Math.min(bottom, bounds.bottom);
				}
				if (style.overflowX !== "visible") {
					left = Math.max(left, bounds.left);
					right = Math.min(right, bounds.right);
				}
			}
			const buttons = Array.from(this.root.querySelectorAll<HTMLButtonElement>("button[data-unread]:not(:disabled)"));
			for (const button of buttons) {
				const bounds = button.parentElement?.getBoundingClientRect();
				if (bounds && bounds.bottom > top && bounds.top < bottom && bounds.right > left && bounds.left < right) return button;
			}
			return undefined;
		}

		onDataUpdated(): void {
			const version = ++this.renderVersion;
			void getReadProperty(this.app.vault).then((result) => {
				if (version !== this.renderVersion) return;
				this.render(result.property);
				if (result.error) {
					const warning = this.root.createDiv({ cls: "super-csv-reading-warning", text: result.error });
					warning.setAttribute("role", "status");
					this.root.prepend(warning);
				}
			});
		}

		private render(readProperty: string | undefined): void {
			this.root.empty();
			const size = this.config.get("cardSize");
			const cardSize = typeof size === "number" && Number.isFinite(size)
				? Math.max(120, Math.min(600, size)) : DEFAULT_CARD_SIZE;
			this.root.style.setProperty("--super-csv-card-size", cardSize + "px");
			const ratio = this.config.get("imageAspectRatio");
			const imageRatio = typeof ratio === "number" && Number.isFinite(ratio)
				? Math.max(0.2, Math.min(2.5, ratio)) : DEFAULT_IMAGE_RATIO;
			this.root.style.setProperty("--super-csv-card-image-ratio", String(imageRatio));
			this.root.classList.toggle("contain-images", this.config.get("imageFit") === "contain");
			const legacyHeight = this.config.get("imageSize");
			if (typeof ratio !== "number" && typeof legacyHeight === "number" && Number.isFinite(legacyHeight)) {
				this.root.style.setProperty("--super-csv-card-image-height", Math.max(80, Math.min(400, legacyHeight)) + "px");
			} else {
				this.root.style.removeProperty("--super-csv-card-image-height");
			}
			const height = this.config.get("readButtonHeight");
			const buttonHeight = typeof height === "number" && Number.isFinite(height)
				? Math.max(MIN_READ_BUTTON_HEIGHT, Math.min(MAX_READ_BUTTON_HEIGHT, height))
				: DEFAULT_READ_BUTTON_HEIGHT;
			this.root.style.setProperty("--super-csv-read-button-height", buttonHeight + "px");
			this.root.classList.toggle("wrap-titles", this.config.get("wrapTitle") === true);
			this.root.classList.toggle("read-button-top", this.config.get("readButtonAtTop") === true);
			const lines = this.config.get("titleLines");
			const titleLines = typeof lines === "number" && Number.isFinite(lines)
				? Math.max(1, Math.min(MAX_TITLE_LINES, Math.round(lines))) : DEFAULT_TITLE_LINES;
			this.root.style.setProperty("--super-csv-card-title-lines", String(titleLines));
			const imageProperty = this.config.getAsPropertyId("imageProperty");
			const linkProperty = this.config.getAsPropertyId("linkProperty");
			const dateProperty = this.config.getAsPropertyId("dateProperty");
			// Bases keeps its grouping configuration outside its custom view options.
			const { groupBy } = this.config as typeof this.config & { groupBy?: { property?: string } };
			const shortFolders = this.config.get("showFolderNameOnly") === true
				&& groupBy?.property === "file.folder";
			const properties = this.config.getOrder().map((id) => ({ id, label: this.config.getDisplayName(id) }));
			for (const group of this.data.groupedData) {
				if (group.hasKey()) {
					const path = group.key?.toString() ?? "";
					const text = shortFolders ? path.split("/").filter(Boolean).pop() || path : path;
					this.root.createEl("h4", { cls: "super-csv-reading-group-title", text, attr: { title: path } });
				}
				const grid = this.root.createDiv("super-csv-reading-grid");
				for (const entry of group.entries) this.renderCard(grid, entry, imageProperty, linkProperty, readProperty, properties, dateProperty);
			}
		}

		private renderCard(grid: HTMLElement, entry: BasesEntry, imageProperty: BasesPropertyId | null, linkProperty: BasesPropertyId | null, readProperty: string | undefined, properties: { id: BasesPropertyId; label: string }[], dateProperty: BasesPropertyId | null): void {
			const file = entry.file;
			const frontmatter = this.app.metadataCache.getFileCache(file)?.frontmatter;
			const card = grid.createEl("article", { cls: "super-csv-reading-card" });
			card.oncontextmenu = (event) => {
				event.preventDefault();
				event.stopPropagation();
				const menu = Menu.forEvent(event);
				menu.setParentElement(card);
				// The same file menu Bases' own cards open (including Rename and
				// Delete). handleLinkContextMenu is the link menu and Obsidian
				// deliberately leaves "Delete" out of it for that source.
				this.app.workspace.trigger("file-menu", menu, file, "bases-card");
			};
			const image = imageProperty ? linkText(frontmatter?.[imageProperty.slice(5)]) : "";
			const link = linkProperty ? linkText(frontmatter?.[linkProperty.slice(5)]) : "";
			const target = link && !/^[a-z][a-z\d+.-]*:/i.test(link) && !link.startsWith("//")
				? this.app.metadataCache.getFirstLinkpathDest(parseLinktext(link).path, file.path) : null;
			const openLink = this.config.get("openLink") === true;
			const propertyUrl = webUrl(link);
			const external = openLink ? propertyUrl : undefined;
			const href = external ?? (openLink && target ? link : file.path);
			const body = card.createEl("a", {
				cls: "super-csv-reading-card-body",
				href,
			});
			if (external) {
				body.target = "_blank";
				body.rel = "noopener noreferrer";
			}
			body.onclick = (event) => {
				const modifier = Keymap.isModEvent(event);
				if (modifier) {
					event.preventDefault();
					void this.app.workspace.openLinkText(file.path, "", modifier);
				} else if (!external) {
					event.preventDefault();
					void this.app.workspace.openLinkText(href, href === file.path ? "" : file.path);
				}
			};
			body.onmousedown = (event) => {
				if (event.button === 1) event.preventDefault();
			};
			body.onauxclick = (event) => {
				if (event.button !== 1) return;
				event.preventDefault();
				if (!openLink && propertyUrl) {
					body.ownerDocument.defaultView?.open(propertyUrl, "_blank", "noopener,noreferrer");
				} else if (!openLink && target) {
					void this.app.workspace.openLinkText(link, file.path, true);
				} else {
					void this.app.workspace.openLinkText(file.path, "", true);
				}
			};

			if (image) {
				const attachment = this.app.metadataCache.getFirstLinkpathDest(parseLinktext(image).path, file.path);
				const src = webUrl(image) ?? (attachment ? this.app.vault.getResourcePath(attachment) : undefined);
				if (src) {
					const cover = body.createDiv("super-csv-reading-card-cover");
					cover.createEl("img", { attr: { src, alt: "", loading: "lazy", decoding: "async" } });
					const value = dateProperty && entry.getValue(dateProperty);
					const date = value?.toString().trim();
					const parts = date?.match(/^(\d{4})[-/](\d{2})[-/](\d{2})(?:[T ](\d{2}:\d{2}))?/);
					if (parts) {
						const [, year, month, day, time] = parts;
						const text = [`${year}/${month}/${day}`, time].filter(Boolean).join(" ");
						cover.createSpan({ cls: "super-csv-reading-card-date", text });
					}
				}
			}
			const title = body.createDiv("super-csv-reading-card-title");
			const [titleProperty, ...detailsProperties] = properties;
			const titleText = (titleProperty && entry.getValue(titleProperty.id)?.toString()) || file.basename;
			title.createDiv({ cls: "super-csv-reading-card-title-text", text: titleText, attr: { title: titleText } });
			if (detailsProperties.length) {
				const details = card.createEl("dl", { cls: "super-csv-reading-card-properties" });
				for (const { id, label } of detailsProperties) {
					const value = entry.getValue(id);
					const text = value?.toString();
					if (!value || !text) continue;
					details.createEl("dt", { text: label });
					const field = details.createEl("dd");
					const url = webUrl(text.trim());
					if (url) {
						field.createEl("a", {
							cls: "external-link super-csv-reading-property-link",
							text,
							href: url,
							attr: { target: "_blank", rel: "noopener noreferrer", title: text },
						});
					} else {
						try {
							value.renderTo(field, this);
						} catch {
							field.setText(text);
						}
					}
				}
			}
			if (file.extension !== "md" || !readProperty) return;

			let read = frontmatter?.[readProperty] === true;
			const button = card.createEl("button", {
				text: read ? "Mark as unread" : "Mark as read",
				attr: { type: "button" },
			});
			if (this.config.get("readButtonAtTop") === true) card.prepend(button);
			button.disabled = this.pending.has(file);
			button.toggleAttribute("data-unread", !read);
			button.onclick = () => {
				if (this.pending.has(file)) return;
				this.pending.add(file);
				button.disabled = true;
				button.setText(read ? "Mark as read" : "Mark as unread");
				let previous: unknown;
				let hadProperty = false;
				let next = !read;
				void this.app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => {
					hadProperty = Object.prototype.hasOwnProperty.call(properties, readProperty);
					previous = hadProperty ? properties[readProperty] : undefined;
					next = previous !== true;
					Object.defineProperty(properties, readProperty, { value: next, enumerable: true, configurable: true, writable: true });
				}).then(() => {
					read = next;
					undoByFile.get(file)?.();
					if (read && this.root.isConnected) this.showReadNotice(file, readProperty, hadProperty, previous);
				}).catch(() => {
					new Notice("Could not update reading status.");
				}).finally(() => {
					this.pending.delete(file);
					button.setText(read ? "Mark as unread" : "Mark as read");
					button.toggleAttribute("data-unread", !read);
					button.disabled = false;
					if (!button.isConnected && this.root.isConnected) this.onDataUpdated();
				});
			};
		}

		private showReadNotice(file: TFile, property: string, hadProperty: boolean, previous: unknown): void {
			if (undoByFile.size >= 3) {
				const oldest = undoByFile.values().next();
				if (!oldest.done) oldest.value();
			}
			const message = createFragment();
			const content = message.createSpan({ cls: "super-csv-reading-undo", text: "Marked as read." });
			const undo = content.createEl("button", { text: "Undo", attr: { type: "button" } });
			const notice = new Notice(message, 0);
			notice.containerEl.addClass("super-csv-reading-undo-notice");
			const win = this.root.ownerDocument.defaultView;
			const dismiss = () => {
				if (undoByFile.get(file) !== dismiss) return;
				undoByFile.delete(file);
				win?.clearTimeout(timer);
				undo.onclick = null;
				notice.hide();
			};
			const timer = win?.setTimeout(dismiss, 8000);
			undoByFile.set(file, dismiss);
			undo.onclick = () => {
				undo.disabled = true;
				let restored = false;
				void this.app.fileManager.processFrontMatter(file, (properties: Record<string, unknown>) => {
					if (properties[property] !== true) return;
					if (hadProperty) properties[property] = previous;
					else delete properties[property];
					restored = true;
				}).then(() => {
					dismiss();
					if (restored) new Notice("Reading status restored.");
				}).catch(() => {
					undo.disabled = false;
					new Notice("Could not undo the reading status change.");
				});
			};
		}
	}

	plugin.addCommand({
		id: "mark-first-visible-card-as-read",
		name: "Mark first visible card as read",
		checkCallback: (checking) => {
			const leaf = plugin.app.workspace.getMostRecentLeaf();
			if (!leaf) return false;
			for (const view of views) {
				const button = view.firstVisibleUnread(leaf.view.containerEl);
				if (!button) continue;
				if (!checking) button.click();
				return true;
			}
			return false;
		},
	});

	plugin.registerBasesView(VIEW_TYPE, {
		name: "Reading cards",
		icon: "layout-grid",
		factory: (controller, parent) => new ReadingCardsView(controller, parent),
		options: () => [
			{ type: "slider", key: "cardSize", displayName: "Card size", default: DEFAULT_CARD_SIZE, min: 120, max: 600, step: 10 },
			{ type: "property", key: "imageProperty", displayName: "Image property", filter: (id) => id.startsWith("note.") },
			{ type: "property", key: "dateProperty", displayName: "Publication date" },
			{ type: "toggle", key: "readButtonAtTop", displayName: "Show mark as read at the top", default: false },
			{ type: "toggle", key: "showFolderNameOnly", displayName: "Show only the last folder name", default: false },
			{ type: "dropdown", key: "imageFit", displayName: "Image fit", default: "cover", options: { cover: "Cover", contain: "Contain" } },
			{ type: "slider", key: "imageAspectRatio", displayName: "Image aspect ratio", default: DEFAULT_IMAGE_RATIO, min: 0.2, max: 2.5, step: 0.05 },
			{ type: "toggle", key: "wrapTitle", displayName: "Wrap note title", default: false },
			{ type: "slider", key: "titleLines", displayName: "Wrapped title lines", default: DEFAULT_TITLE_LINES, min: 1, max: MAX_TITLE_LINES, step: 1 },
			{ type: "property", key: "linkProperty", displayName: "Link property", filter: (id) => id.startsWith("note.") },
			{ type: "toggle", key: "openLink", displayName: "Open property link on click", default: false },
			{
				type: "slider",
				key: "readButtonHeight",
				displayName: "Mark as read button height",
				default: DEFAULT_READ_BUTTON_HEIGHT,
				min: MIN_READ_BUTTON_HEIGHT,
				max: MAX_READ_BUTTON_HEIGHT,
				step: 2,
			},
		],
	});
}
