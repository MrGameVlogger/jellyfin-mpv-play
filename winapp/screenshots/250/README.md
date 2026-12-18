# Windows test screenshots (T23 evidence)

Captured by UI Automation at the current display scaling. One folder per scaling.

## 250%

- `about.png` - About window: dark-mode logo (icon-dark.png) renders correctly on the dark background.
- `tray-menu.png` - Tray context menu with hover state: brand accent selection, white text, readable disabled rows.
- `tray-checkmark.png` - Close-up of the Start with Windows checkmark: vector-drawn glyph in its own column.
- `settings.png` - Settings window: accent section headers, Test Connection label uncut, scroll gap present, accent Save button, no clipped controls at 250%.
- `wizard.png` - Setup wizard: no clipped controls at 250%.

Textual evidence in the reports: the tray tooltip truncates long titles with an ellipsis (verified via the UIA name of the NotifyItemIcon).

Pending: the 100%/200% sets from the human scaling pass.

Per the review thread: strip this folder in the final cleanup before merge.