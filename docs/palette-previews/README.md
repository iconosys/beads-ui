# Beads UI palette previews

Open **Appearance** in the toolbar, or **More → Appearance** on narrow screens. The selection follows the browser's light or dark preference and is remembered in that browser. **Current** is the default. Set `DEFAULT_PALETTE` to change the default for new visitors. [Palette preferences](../../apps/web/client/palette-preference.ts)

**Recommendation.** Choose Harbor for its blue focus and selection cues, which are easy to distinguish from green completion states in either mode. It has the highest minimum text contrast in both modes. Linen offers warmer surfaces with green focus and selection. Current preserves the familiar colors.

| Preview | Board in light mode | Board in dark mode | Review in light mode | Review in dark mode |
| --- | --- | --- | --- | --- |
| Harbor | [Board](harbor-light-board.png) | [Board](harbor-dark-board.png) | [Review](harbor-light-review.png) | [Review](harbor-dark-review.png) |
| Linen | [Board](linen-light-board.png) | [Board](linen-dark-board.png) | [Review](linen-light-review.png) | [Review](linen-dark-review.png) |

The 1680 × 960 captures show the current Board and Review views with synthetic data. The Review captures show a recommended option and the expanded **Full context** section.

| Palette | Light text | Dark text | Light focus | Dark focus |
| --- | --- | --- | --- | --- |
| Current | 2.87:1 | 2.82:1 | 4.26:1 | 5.50:1 |
| Harbor | 5.95:1 | 6.08:1 | 5.47:1 | 6.52:1 |
| Linen | 5.81:1 | 6.06:1 | 5.51:1 | 6.49:1 |

Each figure is the lowest measured ratio of the specified tokens against the page, card, header and hover backgrounds. The browser test requires at least 4.5:1 for text, priority and status tokens and 3:1 for focus outlines in each preview. [Contrast checks](../../apps/web/e2e/palette-preview.spec.ts)

```sh
BEADS_UI_PALETTE_CAPTURES=/absolute/path/to/captures npm run test:e2e -w apps/web -- palette-preview.spec.ts --project=desktop-1280 --workers=1
```
