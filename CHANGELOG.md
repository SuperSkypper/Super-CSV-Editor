# Changelog - v0.0.18

- Open the standard file menu when right-clicking a Reading cards card, so Delete, Rename, and the other file actions are available.

# Changelog - v0.0.17

- Stop a long cell value from spilling over the next columns after editing a cell.
- Grow the cell editor to show the whole value while editing instead of clipping it to the column width.
- Show the full note name in the `[[` suggestion list by widening it and wrapping long names.

# Changelog - v0.0.16

- Store a view's CSV sources in the CSV file, so the additional sources stay when you close and reopen the view.
- Open wikilinks inside cells with a tap on mobile, and from Open link in the cell menu.

# Changelog - v0.0.15

- Combine CSV sources in a saved view, toggle their visibility, and save edits back to the source files.
- Require Obsidian 1.10.0 for the Reading cards layout in Bases.
- Build reading notices with Obsidian's DOM helpers and simplify selectors for notices and source controls.

# Changelog - v0.0.14

- Save pending CSV edits when closing a view. Improve reading cards and report invalid RSS settings.

# Changelog - v0.0.13

## Original view

- Sort the CSV file by one or more columns from the Original view, or sort by a single column from its header menu.
- The new row order is saved to the CSV and can be reverted with Undo.

# Changelog - v0.0.12

## Compatibility fixes

- Set the grid's minimum width through a CSS custom property during layout and column resizing.
- Type the date operations used by formulas and row buttons, and the desktop operations used for atomic CSV saves.

# Changelog - v0.0.11

## Compatibility fixes

- Let the final visible column fill the available width while preserving its measured minimum width.
- Track column resizing and empty linked mentions with explicit state to reduce CSS selector work.
- Adjust formula editor and button dialog styles for compatibility with older Obsidian versions.

# Changelog - v0.0.10

## Bug fixes

- Save CSV edits, saved Views, and renamed links atomically on desktop. If a save is interrupted or the file changes during a save, the existing CSV and its saved Views are preserved.

# Changelog - v0.0.9

## Compatibility fixes

- Apply grid sizing and positioning through Obsidian's styling API.
- Use a sentence-case placeholder in the row button's date format field without changing how custom formats work.

# Changelog - v0.0.8

## Saved views

- Save multiple views of a CSV with independent filters, sorting, grouping, row limits, and column layouts. Choose Original to see every row in file order.
- Link to or embed a saved view with `[[file.csv#View]]` or `![[file.csv#View]]`. Saved views are stored in a reserved final CSV record; other CSV readers may display that record.

## Formulas and editing

- Add calculated properties and row buttons with conditional rules. The Finish log template fills an empty end time and calculates the duration.
- Changes save when you commit an edit or leave the cell.

## Performance

- Auto-fit reuses width calculations while respecting filters, row limits, and maximum widths.
- Live formulas only recalculate clock-dependent cells on each tick and skip width measurements when the displayed text is unchanged.

# Changelog - v0.0.7

## Bug fixes

- Auto-fit in CSV embeds now respects the maximum column width, even when a cell contains long text. Wide tables scroll horizontally in narrow panes.

# Changelog - v0.0.6

## Bug fixes

- When a note is renamed, the plugin retries temporary file access failures up to three times while updating CSV wikilinks. Each retry reads the current CSV contents so it can preserve edits made in the meantime.
- If the update still fails, the notice identifies the CSV and the previous note path.

# Changelog - v0.0.5

## Editable embeds

- Filter rows by text or the containing note's title, hide named columns, and sort the results before applying a row limit.
- Auto-fit uses the rows shown by the filter. The settings panel and README include the embed syntax and examples.
- Embeds of the same CSV share parsed data in memory while retaining their own filters and column visibility.

## Grid and link updates

- Large sheets render nearby rows as you scroll continuously.
- Renaming a Markdown note updates matching wikilinks in CSV files, including links with aliases and headings.

# Changelog - v0.0.4

## Bug fixes

- Auto-fit columns now measure cell values only instead of column headers, preventing values with emoji or wider glyphs from being truncated when their estimated width ties with or is narrower than the header.

## Review & compatibility fixes

- Implemented `getSettingDefinitions()` on `SuperCsvSettingTab` so plugin settings appear in Obsidian's global settings search on Obsidian 1.13.0+ (while keeping `display()` as a fallback for older versions).

# Changelog - v0.0.3

## Features

- Added **Columns** settings: **Auto-fit columns** toggle, **Minimum column width**, and **Maximum column width** (with live updates when finishing input).

## Performance & memory

- Filtering now toggles row visibility in place instead of rebuilding the table DOM on every keystroke.
- Replaced per-cell, per-link, and per-checkbox event listeners with event delegation on `<tbody>`.
- Incremental selection/focus painting, cached dirty flag, single-column width checks on edit, and debounced link-resolution updates.
- Fixed observer and DOM listener leaks across re-renders and embed unloads.

## Review & compatibility fixes

- Resolved all Obsidian Auto Review lint, API compatibility, CSS, TypeScript strictness, and `moment` dependency warnings.

# Changelog - v0.0.2

## Features

- Added **Search on this column** to the column header context menu to filter (and replace) within a single column, with a removable column badge in the search bar.

## Bug fixes

- Batch copy, cut, paste, clear, fill (`Ctrl+D` / `Ctrl+R`), selection, and row deletion now operate only on visible rows when a search filter is active, leaving filtered-out rows untouched.
- Multi-cell paste now anchors at the top-left of the visible selection rather than the focus corner.

# Changelog - v0.0.1

## First release

- Opens `.csv` files in a grid view instead of the raw text editor.
- Inline cell editing with keyboard navigation: **Enter**, **Shift+Enter**,
  **Tab**, **Shift+Tab** and **Escape**.
- Add, delete and reorder rows and columns; rename a column from its header.
- Inline CSV embeds: `![[file.csv]]` renders the same grid inside a note.
- Undo and redo for structural and cell edits.
- Delimiter detected per file (`,` `;` tab `|`), with an optional manual
  override in settings.
- Saving preserves delimiters, line endings and quoting instead of rewriting
  the whole file, and rows whose width differs from the header are kept as-is.
