# Cole's UI guide

One visual language for **World Guide** (iOS), **Larpify** (iOS + website) and the
**World Guide Admin** console (web). The goal: each product feels like a native Apple
app, and the three feel like siblings. When in doubt, ask "what would iOS do?"

This file is the source of truth. The admin console implements it in
[`src/app/globals.css`](../src/app/globals.css); SwiftUI equivalents are listed next to
each token so the iOS apps can follow the same values.

---

## 1. Principles

1. **Native first.** System font, system materials, system controls. Never ship a
   custom control where an iOS one exists (switch, segmented control, sheet, list).
2. **Content is the interface.** Big numbers, big titles, quiet chrome. Borders are
   rare; separation comes from surfaces, spacing and hairlines.
3. **One accent.** Violet is the brand. Everything else is neutral, or a status color
   that means something (good / warning / bad).
4. **Motion explains.** Every animation answers "where did this come from / go to?"
   Nothing loops for decoration. Everything respects Reduce Motion.
5. **Dark mode is designed, not inverted.** Both themes are first-class; Larpify's dark
   palette is the dark theme.
6. **Private by default.** Personal data is masked with `***` unless someone with the
   right role turns it on (see §9).

---

## 2. Color tokens

| Token | Light | Dark | SwiftUI | Use |
|---|---|---|---|---|
| `--bg` | `#f2f2f7` | `#0e0d13` | `Color(.systemGroupedBackground)` / custom dark | Page background |
| `--surface` | `#ffffff` | `#17151f` | `Color(.secondarySystemGroupedBackground)` | Cards, lists, sheets |
| `--surface-2` | `#f7f7fa` | `#1e1b28` | `Color(.tertiarySystemGroupedBackground)` | Nested surfaces |
| `--fill` | `rgba(120,120,128,.12)` | `rgba(255,255,255,.08)` | `Color(.tertiarySystemFill)` | Buttons, inputs, tracks |
| `--line` | `rgba(60,60,67,.13)` | `rgba(255,255,255,.09)` | `Color(.separator)` | Hairlines (1px) |
| `--text` | `#111114` | `#f5f3fb` | `.primary` | Body text |
| `--muted` | `rgba(60,60,67,.64)` | `#a39fb3` | `.secondary` | Secondary text |
| `--faint` | `rgba(60,60,67,.38)` | `#6f6b80` | `Color(.tertiaryLabel)` | Chevrons, placeholders |
| `--accent` | `#7a4fe0` | `#ad87ff` | `Color("AccentColor")` | Primary buttons, selection, links |
| `--accent-soft` | violet @ 11% | violet @ 15% | `.accentColor.opacity(0.12)` | Selected rows, soft badges |
| `--good` | `#1f8a3a` | `#53c556` | `.green` | Success, "on" switches |
| `--warn` | `#a65e00` | `#ffb340` | `.orange` | Warnings, near-limit |
| `--bad` | `#d70015` | `#ff6961` | `.red` | Errors, destructive, denied |

Rules:

- The accent is **violet only**. Don't introduce a second brand color.
- Status colors always come with an icon or a word. Never color alone.
- Text never uses a chart series color; series colors are for marks (bars, dots, swatches).
- Brand gradient (app icons, the brand mark): `linear-gradient(145deg, #c4a8ff, #7a4fe0 55%, #4b2aa8)`.

### Chart series

Fixed order, never cycled. Validated for color-vision deficiency in both themes.

| Slot | Light | Dark | World Guide meaning |
|---|---|---|---|
| 1 | `#257de0` | `#338ced` | OpenAI |
| 2 | `#f47230` | `#e76624` | ElevenLabs |
| 3 | `#00b894` | `#00a888` | Google Maps |
| 4 | `#f2a600` | `#d28e05` | Anthropic |
| Other | `#8e8e93` | `#8b8896` | Every other provider together, always last, and only when it has cost something |

More than four series in one chart: fold the rest into "Other" or split the chart. Lists that name each
provider can still show it by name; it just shares the neutral swatch.

---

## 3. Typography

Font stack: `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'Helvetica Neue', 'Segoe UI', Roboto, Arial, sans-serif`.
Rounded (brand name, playful headings): `ui-rounded, 'SF Pro Rounded'`. Code and masked values: `ui-monospace, 'SF Mono', Menlo`.

| Style | Web | SwiftUI | Weight | Tracking |
|---|---|---|---|---|
| Large title | 34px (28px mobile) | `.largeTitle` | 700 | -0.022em |
| Title 2 | 22px | `.title2` | 700 | -0.018em |
| Title 3 | 18px | `.title3` | 600 | -0.012em |
| Headline | 15px | `.headline` | 600 | 0 |
| Body | 15px web / 17pt iOS | `.body` | 400 | 0 |
| Subhead | 14px | `.subheadline` | 400 | 0 |
| Footnote | 13px | `.footnote` | 400 | 0 |
| Caption | 12px | `.caption` | 400 | 0 |
| Section label | 12px, uppercase | `.footnote.smallCaps()` | 600 | 0.06em |
| Hero number | 40–56px | `.system(size: 48, weight: .bold)` | 700 | -0.035em |

- One large title per screen, top-left, like a `NavigationStack` title. When it scrolls
  away, a compact title fades into the translucent top bar.
- Numbers that line up in columns use `tabular-nums` (`.monospacedDigit()` in SwiftUI).
  Big standalone numbers keep proportional figures.
- Sentence case everywhere ("Reset free trial", not "Reset Free Trial").

---

## 4. Shape and spacing

| Token | Value | SwiftUI | Use |
|---|---|---|---|
| `--r-xs` | 8px | `8` | Chips, small thumbs |
| `--r-s` | 10px | `10` | Inputs, nav items |
| `--r-m` | 14px | `14` | Large buttons, notices |
| `--r-l` | 20px | `20` | Cards, inset lists |
| `--r-xl` | 28px | `28` | Sheets, hero cards (Larpify cards) |
| pill | 999px | `Capsule()` | Buttons, badges, switches |

Use continuous corners on iOS (`RoundedRectangle(cornerRadius:style: .continuous)`).
Spacing is on a 4px grid: 4, 8, 12, 16, 20, 24, 32. Page gutters: 16px phone, up to 36px desktop.
Card padding: 20px. List rows: min height 52px, 16px side padding, separators inset to the text.

Shadows are soft and low: `0 1px 2px rgba(0,0,0,.04), 0 8px 24px -12px rgba(0,0,0,.12)`.
Dark mode relies on surface contrast more than shadow.

---

## 5. Materials

Bars and floating elements use a translucent material, never a flat color:

```css
background: var(--material);              /* light rgba(249,249,252,.74), dark rgba(18,16,25,.72) */
backdrop-filter: saturate(180%) blur(24px);
```

SwiftUI: `.background(.ultraThinMaterial)` or `.regularMaterial`. Applies to the top bar,
sidebar, tab bar, tooltips and sheet backdrops (Larpify's sticky nav uses the same recipe).

---

## 6. Components

| Component | Behavior | iOS equivalent |
|---|---|---|
| **Inset grouped list** | White rounded list on grey page, hairlines inset, chevron on tappable rows, row highlights on press | `List { }.listStyle(.insetGrouped)` |
| **Card** | Surface + `--r-l` + soft shadow; title-3 heading left, footnote meta right | `GroupBox` / custom card |
| **Button** | Capsule. Primary = violet fill. Default = `--fill`. Destructive = red text on red-soft. Plain = violet text. Press: scale 0.96 | `.buttonStyle(.borderedProminent)` / `.bordered` |
| **Segmented control** | Grey track, white thumb that slides (280ms iOS curve) | `Picker(...).pickerStyle(.segmented)` |
| **Switch** | 51×31, green when on, knob springs and stretches while pressed | `Toggle` |
| **Sheet** | Bottom sheet on phones (slides up), centered card on desktop (scales in), blurred dimmed backdrop | `.sheet` with `.presentationDetents` |
| **Badge** | 22px capsule, 12px semibold; soft tint of its meaning | Capsule label |
| **Stat tile** | Label (footnote), value (count-up), delta with arrow and "vs prior" | Custom |
| **Tab bar** | Phones only: 4–5 items, icon over label, translucent | `TabView` |
| **Sidebar** | Desktop/iPad: translucent, active item in accent-soft | `NavigationSplitView` sidebar |
| **Avatar** | Circle, initials on a gradient derived from the id; anonymous = grey person glyph | Same |

Icons are SF Symbols on iOS. On the web, use line icons drawn to match: 24px grid,
1.8px stroke, round caps and joins (see `src/components/Icons.tsx`).

---

## 7. Motion

Smooth, quick, physical. Three curves and three durations cover everything.

| Token | Value | SwiftUI | Use |
|---|---|---|---|
| `--ease-ios` | `cubic-bezier(0.32, 0.72, 0, 1)` | `.smooth` / `.spring(duration: 0.4, bounce: 0)` | Sheets, thumbs, page enters |
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | `.easeOut` | Hovers, fades |
| `--ease-spring` | `cubic-bezier(0.34, 1.36, 0.64, 1)` | `.spring(duration: 0.35, bounce: 0.3)` | Switch knob, playful pops |
| `--t-fast` | 160ms | `0.16` | Hover, press |
| `--t-med` | 280ms | `0.28` | Controls, crossfades |
| `--t-slow` | 460ms | `0.46` | Page enter, charts, sheets |

Patterns used across the apps:

- **Page enter:** content rises 10px and fades in; sections stagger by 45ms (`--i` index).
- **Route change:** crossfade with a slight lift (React `<ViewTransition>`; SwiftUI `.transition(.opacity.combined(with: .move(edge: .bottom)))`).
- **Shared element:** the user's avatar morphs from the list row into the detail header
  (`<ViewTransition name>`; SwiftUI `matchedGeometryEffect`).
- **Numbers:** stat values count up with an ease-out-quart over 900ms (SwiftUI `.contentTransition(.numericText())`).
- **Charts:** bars grow from the baseline, staggered 9ms per column; meters and breakdown bars grow from the left.
- **Press:** scale to 0.96–0.98 on press, never a color flash alone.
- **Privacy mask:** masked values arrive with a short blur-to-sharp, so toggling privacy mode reads as one deliberate change.
- **Disclosure rows:** chevron rotates 90° and the content height animates (`interpolate-size`).

Never: infinite decorative loops, parallax, bounce on data, animations over 600ms.
**Reduce Motion** turns every duration to ~0 (CSS media query; SwiftUI `@Environment(\.accessibilityReduceMotion)`).

---

## 8. Data visualization

- Thin bars (≤24px) with 4px rounded data ends, square at the baseline, 2px surface gap between stacked segments.
- Hairline gridlines, round tick values ($0, $5, $10…), one y-axis only.
- A legend whenever there are 2+ series; a tooltip on hover with the per-series values and total.
- Line charts (latency over time): 2px lines, the headline series in accent and a reference series
  dashed in a muted ink so they never rely on color alone, labeled at their right end; a vertical
  crosshair with dots and a tooltip on hover; the line breaks on days with no data instead of
  dropping to zero. Lines draw in once from left to right (`--t-slow`).
- Waterfalls (a trace's spans): one row per span on a shared time axis, indented by depth;
  top-level steps in accent, nested spans in a lighter tint of it, failures in red with a
  "Failed" label. A row opens like a disclosure row to show its attributes.
- Every chart has an equivalent table for screen readers.

## 9. Privacy and sensitive data

All three products follow the same masking rules so demos and recordings are safe:

| Data | Masked as | Example |
|---|---|---|
| Email | first 2 chars + `***@***` + TLD | `ma***@***.com` |
| Name | first letter of each word + `***` | `M*** C***` |
| IDs (uid, object id) | `***` + last 4 | `***VLz2` |
| IP address | last octet only | `***.***.***.42` |
| Secrets, tokens | always `***` | `***` |

Masking happens **on the server**, before HTML is sent; never by CSS blur. Masked text is
set in the mono font so it reads as intentionally redacted.

## 10. Accessibility checklist

- Contrast: text ≥ 4.5:1, large text and icons ≥ 3:1, in both themes.
- Focus ring: 3px accent outline, 2px offset, on every interactive element.
- Hit targets ≥ 44×44pt on touch.
- Status is never color alone (icon + label).
- Dynamic Type on iOS; on the web, sizes in rem where text should scale.
- Respect Reduce Motion and Reduce Transparency.

## 11. Per-project notes

- **World Guide (iOS):** map-first; the bottom sheet (peek / 40% / full) uses the sheet
  rules above. Tier badges ("Premium" narration) use the `badge sub` gradient.
- **Larpify:** dark-only marketing site; uses the dark tokens, `--r-xl` cards and the
  violet glow on the hero media. The app follows the same tokens in SwiftUI.
- **World Guide Admin:** light and dark; sidebar on desktop, tab bar on phones; privacy
  mode on by default.
