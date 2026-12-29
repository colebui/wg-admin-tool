# Cole's UI guide

One visual language for **World Guide** (iOS), **Larpify** (iOS + website) and the
**World Guide Admin** console (web). The goal: each product feels like a native Apple
app, and the three feel like siblings. When in doubt, ask "what would iOS do?"

This file is the source of truth. The admin console implements it in
[`src/app/globals.css`](../src/app/globals.css). World Guide implements it in
`WorldGuide/WorldGuide/Design/Theme.swift` and the files next to it. SwiftUI equivalents are
listed beside each token so the iOS apps can follow the same values.

---

## 1. Principles

1. **Native first.** System font, system materials, system controls. Never ship a
   custom control where an iOS one exists (switch, segmented control, sheet, list).
2. **Content is the interface.** Big numbers, big titles, quiet chrome. Borders are
   rare; separation comes from surfaces, spacing and hairlines.
3. **Glass floats, content doesn't.** Liquid Glass is for bars and controls that float
   above content. Cards, lists and charts sit on opaque surfaces (§5).
4. **One accent.** Violet is the brand. Everything else is neutral, or a color that
   means something (good, warning, bad, hot).
5. **Motion explains.** Every animation answers "where did this come from / go to?"
   Nothing loops for decoration, and no animation makes anyone wait (§7).
6. **Dark mode is designed, not inverted.** Both themes are first-class; Larpify's dark
   palette is the dark theme.
7. **Private by default.** Personal data is masked with `***` unless someone with the
   right role turns it on (§9).

---

## 2. Color tokens

| Token | Light | Dark | SwiftUI | Use |
|---|---|---|---|---|
| `--bg` | `#f2f2f7` | `#0e0d13` | `Color(.systemGroupedBackground)` / custom dark | Page background |
| `--surface` | `#ffffff` | `#17151f` | `Color(.secondarySystemGroupedBackground)` | Cards, lists, sheets |
| `--surface-2` | `#f7f7fa` | `#1e1b28` | `Color(.tertiarySystemGroupedBackground)` | Nested surfaces |
| `--fill` | `rgba(120,120,128,.12)` | `rgba(255,255,255,.08)` | `Color(.tertiarySystemFill)` | Buttons, inputs, tracks |
| `--fill-2` | `rgba(120,120,128,.08)` | `rgba(255,255,255,.05)` | `Color(.quaternarySystemFill)` | Hovered rows, boxes inside a card |
| `--line` | `rgba(60,60,67,.13)` | `rgba(255,255,255,.09)` | `Color(.separator)` | Hairlines (1px) |
| `--text` | `#111114` | `#f5f3fb` | `.primary` | Body text |
| `--muted` | `rgba(60,60,67,.76)` | `#a39fb3` | `.secondary` | Secondary text |
| `--faint` | `rgba(60,60,67,.38)` | `#6f6b80` | `Color(.tertiaryLabel)` | Chevrons and other marks, never text |
| `--accent` | `#7a4fe0` | `#ad87ff` | `Color.accentColor` | Icons, selection, primary buttons on the web |
| `--accent-text` | `#6a3fd2` | `#bf9fff` | `Color.accentColor` | Links, words on `--accent-soft` |
| `--accent-soft` | violet @ 11% | violet @ 15% | `.accentColor.opacity(0.12)` | Selected rows, soft badges |
| `--good` | `#1a7531` | `#53c556` | `.green` | Success |
| `--warn` | `#955500` | `#ffb340` | `.orange` | Warnings, near a limit |
| `--bad` | `#d70015` | `#ff6961` | `.red` | Errors, destructive, denied |
| `--switch-on` | `#34c759` | `#30d158` | system `Toggle` | "On" switches |

Rules:

- The accent is **violet only**. Don't introduce a second brand color.
- Status colors always come with an icon or a word. Never color alone.
- White text goes on `#7a4fe0` in both themes on iOS (`Color.brandFill`). On the web, dark mode's
  primary button is the light violet with dark text (`--on-accent` `#15102a`).
- Text never uses a chart series color; series colors are for marks (bars, dots, swatches).
- Brand gradient (app icons, the brand mark): `linear-gradient(145deg, #c4a8ff, #7a4fe0 55%, #4b2aa8)`.

### The hot meter

How much attention a place gets right now. Same levels, words and colors in the app and the console, except
that Red hot is `#ff8078` in the app's dark mode.

| Level | From a score of | Light | Dark |
|---|---|---|---|
| Warming up | 40 | `#8f5400` | `#ffb340` |
| Hot | 60 | `#b02e00` | `#ff9230` |
| Red hot | 80 | `#be0012` | `#ff6961` |

A badge is always a flame **and** the word, on a 14% tint of its color; all three are easy to read on it
(4.5:1). Below 40 the app shows nothing. A meter shows the score by how full it is, never by color alone.
The top level is called "on_fire" in the data, but never on a screen: next to a church it could be taken literally.

### Chart series

Fixed order, never cycled. Validated for color-vision deficiency in both themes.

| Slot | Light | Dark | Money, calls | Alerts, picks |
|---|---|---|---|---|
| 1 | `#257de0` | `#338ced` | OpenAI | Favorites |
| 2 | `#f47230` | `#e76624` | ElevenLabs | Popular places |
| 3 | `#00b894` | `#00a888` | Google Maps | Trending |
| 4 | `#f2a600` | `#d28e05` | Anthropic | Events |
| Other | `#8e8e93` | `#8b8896` | Every other provider together, always last, and only when it has cost something | |

More than four series in one chart: fold the rest into "Other" or split the chart. Lists that name each
provider can still show it by name; it just shares the neutral swatch.

---

## 3. Typography

Font stack: `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'Helvetica Neue', 'Segoe UI', Roboto, Arial, sans-serif`.
Rounded: `ui-rounded, 'SF Pro Rounded'`. Code and masked values: `ui-monospace, 'SF Mono', Menlo`.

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
| Section label | 13px, sentence case, muted | `.footnote.weight(.semibold)` | 600 | 0 |
| Big number | 24–32px, rounded | `.system(.title, design: .rounded, weight: .bold)` | 700 | -0.02em |

- **Rounded bold is only for the brand name and big standalone numbers.** Everything else is SF Pro.
- One large title per screen, top-left, like a `NavigationStack` title. When it scrolls
  away, a compact title fades in at the top.
- Numbers that line up in columns use `tabular-nums` (`.monospacedDigit()` in SwiftUI).
  Big standalone numbers keep proportional figures.
- Sentence case everywhere ("Reset free trial", not "Reset Free Trial"), and no capitals for
  section labels: iOS dropped them.

---

## 4. Shape and spacing

| Token | Value | SwiftUI | Use |
|---|---|---|---|
| `--r-xs` | 8px | `8` | Small thumbs |
| `--r-s` | 10px | `Radius.small` | Icon tiles, rows inside a card |
| `--r-m` | 14px | `Radius.medium` | Notices, boxes inside a card |
| `--r-l` | 20px | `Radius.card` | Cards, inset lists |
| `--r-xl` | 28px | `Radius.sheet` | Sheets, big cards |
| pill | 999px | `Capsule()` | Buttons, inputs, chips, badges, switches |

- **Concentric corners.** A shape inside another follows its curve: inner radius = outer radius minus the
  gap between them. The console's sidebar is 24px with 10px of padding, so its rows are 14px. On iOS,
  `ConcentricRectangle` does it for you.
- Use continuous corners on iOS (`RoundedRectangle(cornerRadius:style: .continuous)`).
- Spacing is on a 4px grid: 4, 8, 12, 16, 20, 24, 32. Page gutters: 16px phone, up to 36px desktop; 16pt in World Guide's app.
- Card padding: 20px. List rows: min height 52px, 16px side padding, separators inset to the text.

Shadows are soft and low: `0 1px 2px rgba(0,0,0,.03), 0 8px 24px -14px rgba(0,0,0,.12)`.
Dark mode relies on surface contrast more than shadow.

---

## 5. Liquid Glass

Only for **bars and controls that float above content**: the tab bar, map buttons and chips over the map, the
search panel, the privacy switch. Never for cards, lists, charts or text to read, and never glass on glass.

On iOS it's the system's own: `.glassEffect(.regular.interactive(), in: .capsule)`, neighbors together in one
`GlassEffectContainer`, and `TabView`, toolbars and sheets get it by themselves. On the web:

```css
background: var(--glass);
backdrop-filter: blur(18px) saturate(180%);
box-shadow: inset 0 0 0 1px var(--glass-rim), 0 0 0 0.5px var(--glass-edge), var(--glass-shadow);
```

| Token | Light | Dark | |
|---|---|---|---|
| `--glass` | `rgba(255,255,255,.66)` | `rgba(42,38,56,.58)` | The pane |
| `--glass-solid` | `#fbfbfd` | `#1a1823` | The pane where nothing moves behind it (sidebar, tooltips) |
| `--glass-rim` | `rgba(255,255,255,.9)` | `rgba(255,255,255,.13)` | Light on the inner edge |
| `--glass-edge` | `rgba(20,16,40,.08)` | `rgba(0,0,0,.5)` | Hairline around it |
| `--glass-shadow` | `0 10px 30px -10px rgba(20,16,40,.2)` | `0 14px 36px -12px rgba(0,0,0,.75)` | |
| `--glass-fill` | `rgba(60,60,67,.09)` | `rgba(255,255,255,.1)` | The selected tab inside it |

- Blur is the most expensive thing a page can draw, so a pane that nothing scrolls behind doesn't get it.
- The top of a page has no bar: content fades out under the edge, and only the controls float.
- `prefers-reduced-transparency` gets solid panes.

---

## 6. Components

| Component | Behavior | iOS equivalent |
|---|---|---|
| **Inset grouped list** | White rounded list on grey page, hairlines inset, chevron on tappable rows, row highlights on press. The line under a name begins with what sets it apart (why a place is hot) and ends with what repeats (kind, city): the end is what gets cut off. A list that can grow shows its first rows and a button for more | `List { }.listStyle(.insetGrouped)` |
| **Card** | Surface + `--r-l` + soft shadow; title-3 heading left, footnote meta right | `.card()` in Theme.swift |
| **Button** | Capsule. Primary = violet, one per screen or card. Default = `--fill`. Destructive = red text on red-soft. Plain = violet text. Press: scale 0.96 | `.mainButton()` / `.bordered` |
| **Segmented control** | Grey capsule, white thumb that slides (280ms iOS curve) | `Picker(...).pickerStyle(.segmented)` |
| **Filter chips** | A row of capsules, one on at a time, violet when on, with how many it holds; scrolls sideways on phones | `FilterChip` |
| **Switch** | 63×28 with a wide knob (iOS 26), green when on, the knob springs and stretches while pressed | `Toggle` |
| **Sheet** | On phones it slides up and floats 8px off the edges, and its buttons share the width; on desktop a centered card scales in; dimmed backdrop | `.sheet` with `.presentationDetents` |
| **Search** | ⌘K, or the round button beside the tab bar on phones: a glass panel with one field and grouped results, arrows and Return | `Tab(role: .search)` |
| **Badge** | 22px capsule, 12px semibold; soft tint of its meaning | Capsule label |
| **Hot badge, hot meter** | Flame and word on a tint; meter with the score in rounded bold beside it (§2) | `HeatBadge` |
| **Icon tile** | 34px rounded square with a line icon, in front of a row; accent, quiet, or red and orange for denied and failed | `PlaceIcon` (32pt, on the category's color) |
| **Stat tile** | Label (footnote), value (rounded bold), delta with arrow and "vs prior" | Custom |
| **Tab bar** | Phones only: at most 5 items, icon over label, in one glass capsule, with search in its own circle beside it | `TabView` |
| **Sidebar** | Desktop: a floating panel, active item in accent-soft | `NavigationSplitView` sidebar |
| **Avatar** | Circle, initials on a gradient derived from the id; anonymous = grey person glyph | Same |
| **Notice** | Icon and a sentence on a soft tint of its meaning, beside the button it is about. A control in the bars has no room for one, so there it floats at the top and leaves by itself after 8 seconds | `Toast` for something that just happened |
| **Refused form** | Says why, next to the button, and keeps what was typed | Same |

Icons are SF Symbols on iOS. On the web, use line icons drawn to match: 24px grid,
1.8px stroke, round caps and joins (see `src/components/Icons.tsx`).

---

## 7. Motion

Smooth, quick, physical. Three curves and three durations cover everything.

| Token | Value | SwiftUI | Use |
|---|---|---|---|
| `--ease-ios` | `cubic-bezier(0.32, 0.72, 0, 1)` | `.smooth` | Sheets, thumbs, content that rises |
| `--ease-out` | `cubic-bezier(0.2, 0.8, 0.2, 1)` | `.easeOut` | Hovers, fades |
| `--ease-spring` | `cubic-bezier(0.34, 1.36, 0.64, 1)` | `.spring(duration: 0.35, bounce: 0.3)` | Switch knob, playful pops |
| `--t-fast` | 160ms | `0.16` | Hover, press |
| `--t-med` | 280ms | `Animation.appMedium` | Controls |
| `--t-slow` | 460ms | `Animation.appSlow` | First appearance, sheets |

**No animation may stand between a tap and what was asked for.** A crossfade between the console's pages
doubled the time from a click to the next page, so it's gone.

- **Tabs and pages switch at once**, like tabs in an iOS app. On iOS, pushes and sheets keep the system's own animation.
- **First appearance:** when the console opens, content rises 10px and fades in, 45ms apart, and bars grow
  from their baseline. Once. After that, pages just appear.
- **Shared element:** the user's avatar morphs from the list row into their page and back
  (React `<ViewTransition name>`; SwiftUI `matchedTransitionSource` with `.navigationTransition(.zoom)`).
- **Numbers:** a stat runs from the old value to the new one in 420ms when the range changes, and never counts
  up from zero (SwiftUI `.contentTransition(.numericText())`).
- **Press:** scale to 0.96–0.98 on press, never a color flash alone.
- **Disclosure rows:** chevron rotates 90° and the content height animates (`interpolate-size`).

Never: infinite decorative loops, parallax, bounce on data, animations over 600ms.
**Reduce Motion** turns every duration to ~0 (CSS media query; SwiftUI `@Environment(\.accessibilityReduceMotion)`).

---

## 8. Data visualization

- Thin bars (≤24px) with 4px rounded data ends, square at the baseline, 2px surface gap between stacked segments.
- Hairline gridlines, round tick values ($0, $5, $10…), one y-axis only.
- A legend whenever there are 2+ series.
- **Every chart answers three ways:** hover (a crosshair and a tooltip with each value and the total), the
  keyboard (focus the chart, then arrows, Home and End), and a **Table** button that swaps it for the same numbers as a table.
- Line charts (latency over time): 2px lines, the headline series in accent and a reference series
  dashed in a muted ink so they never rely on color alone, labeled at their right end; the line breaks on
  days with no data instead of dropping to zero.
- **Before and now:** two bars on one scale, the old one grey, the new one in accent, both with their time,
  and how many times faster in rounded bold. A slower result is shown the same way.
- **Funnel:** one bar per stage on one scale, from the left, with the count and its share of the first stage. The
  pale end of a bar is who was there a stage before and isn't any more. Below it, how long the stage took (the
  median), and on the trial how many stopped there. Never a funnel shape: slanted sides say nothing and are hard to compare.
- Sparklines: always the same range and the same scale (30 days, 0 to 100), so rows can be compared, with a dot on today.
- Waterfalls (a trace's spans): one row per span on a shared time axis, indented by depth;
  top-level steps in accent, nested spans in a lighter tint of it, failures in red with a
  "Failed" label. A row opens like a disclosure row to show its attributes.
- **Tables on a phone** don't scroll sideways when they can fold: a count keeps its column, and what it cost
  goes below it as a caption.
- Meters are for a share of something known (a limit, a score out of 100). They turn orange at 80% of a limit
  and red at 100%, always with the words. A risk score's meter is orange when it would lead to a check and red
  when it would lead to a block, next to a badge that says which. A person's tokens are the exception: the bar
  is the month's, and its color goes by all they have left. With bought ones it can be full and still calm.

## 9. Privacy and sensitive data

A screen that shows other people's data follows these masking rules, so demos and recordings are safe. Today
that's the console. World Guide's app only shows people their own name or email, so it masks nothing.

| Data | Masked as | Example |
|---|---|---|
| Email | first 2 chars + `***@***` + TLD | `ma***@***.com` |
| Name | first letter of each word + `***` | `M*** C***` |
| IDs (uid, object id) | `***` + last 4 | `***gXar` |
| IP address | last octet only | `***.***.***.42` |
| Secrets, tokens | always `***` | `***` |
| Errors and messages from elsewhere | only the addresses and ids in them | `No document at users/***gXar` |

Masking happens **on the server**, before HTML is sent; never by CSS blur. Masked text is
set in the mono font so it reads as intentionally redacted.

## 10. Accessibility checklist

- Contrast: text ≥ 4.5:1, also on a tint; large text and icons ≥ 3:1, in both themes.
- Focus ring: 3px accent outline, 2px offset, on every interactive element.
- Hit targets ≥ 44×44pt on touch. On the web a small control may keep its size: only the area around it
  that answers a tap grows (`@media (pointer: coarse)`, an invisible `::before`).
- Status is never color alone (icon + label).
- Dynamic Type on iOS; on the web, sizes in rem where text should scale.
- Respect Reduce Motion and Reduce Transparency.

## 11. Per-project notes

- **World Guide (iOS):** four tabs: Map, Discover, Saved and Search (the system's search tab). The map fills
  its screen and glass controls float over it; a place opens as a preview card, then as a page with one
  main button.
- **Larpify:** dark-only marketing site; uses the dark tokens, `--r-xl` cards and the
  violet glow on the hero media. The app follows the same tokens in SwiftUI.
- **World Guide Admin:** light and dark; a floating sidebar on desktop, tab bar and round search
  button on phones, ⌘K search everywhere; privacy mode on by default. Tier badges ("Premium" narration)
  use the `badge sub` gradient.
