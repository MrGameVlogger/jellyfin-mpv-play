# Windows test screenshots (T23 evidence)

Captured by UI Automation at each display scaling. One folder per scaling.
Per the review thread: strip this folder in the final cleanup before merge.

## 250%

- `about.png` - About window: dark-mode logo (icon-dark.png) renders correctly on the dark background.
- `settings.png` - Settings window: accent section headers, Test Connection label uncut, scroll gap present, accent Save button, no clipped controls.
- `tray-menu.png` - Tray context menu with hover state: brand accent selection, white text, readable disabled rows.
- `tray-checkmark.png` - Close-up of the Start with Windows checkmark: vector-drawn glyph in its own column.
- `wizard.png` - Setup wizard: no clipped controls at 250%.

## 100%

- `about.png` - About window: dark-mode logo correct at 100%.
- `settings.png` - Settings: accent headers, uncut Test Connection label, scroll gap, accent Save, no clipped controls.
- `tray-menu.png` - Tray menu at 100%.
- `wizard.png` - Setup wizard spacing at 100%: no clipped controls, accent CTA label intact.

## Notes

- The tray tooltip truncates long titles with an ellipsis (verified via the UIA name of the NotifyItemIcon).
- The Settings menu label ends with a Unicode ellipsis (U+2026), not a period - automation must prefix-match or it silently fails.
- Windows parked a minimized window at (-32000,-32000) with a stale UIA rect after a live DPI switch; `ShowWindow(SW_RESTORE)` plus `GetWindowRect` fixes both.

## 200%

- bout.png - About window: dark-mode logo correct at 200%.
- settings.png - App Settings: accent headers, uncut Test Connection and Choose labels, scroll gap, accent Save, no clipped controls.
- 	ray-menu.png - Tray menu at 200%.
- wizard.png - Setup wizard spacing at 200%: no clipped controls, accent CTA label intact.
- scaling-context.png - Machine-state evidence: Windows Display settings showing Scale 200%, HDR on, 3840x2160.

## Pending

None. All three scalings complete; the campaign is ready for maintainer review.
