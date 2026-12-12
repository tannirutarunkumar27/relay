# Relay Design System v1.0

Source of truth: `apps/web/src/styles/tokens.css` (tokens) · `styles/app.css` (component styles) · `src/ui/index.tsx` (React primitives).
Rule: **components reference only semantic tokens** (`--color-*`), never primitives or hex. Light and dark themes swap at `[data-theme]`.

## Principles
1. **Density with calm** — a work tool: compact 13–14 px type, 4 px spacing grid, restrained color; color is reserved for meaning (priority, type, status, SLA).
2. **Keyboard first** — every action reachable without a mouse (`C` new, `⌘K` palette, `/` search, `Esc` close, `⌘↵` submit).
3. **Never color alone** — priority = bars/`!` glyph + label; status = dot *shape* (hollow/half/solid) + name; SLA breaches carry a text badge.
4. **Optimistic but honest** — UI updates instantly, rolls back with a toast on failure, and surfaces version conflicts instead of overwriting.

## Tokens
| Category | Tokens |
|---|---|
| Color – primitives | `--indigo-*`, `--gray-*`, red/orange/amber/green/blue/violet/teal 100 & 500 |
| Color – semantic | `--color-bg`, `-surface`, `-surface-raised`, `-surface-hover`, `-surface-selected`, `-border(-strong)`, `-text(-muted/-subtle/-inverse)`, `-accent(-hover/-subtle/-text)`, `-focus-ring`, `-danger/-warning/-success/-info(-subtle)` |
| Color – domain | `--color-priority-{urgent,high,medium,low}`, `--color-type-{bug,story,task,epic,incident,request}`, `--color-status-{todo,in_progress,done}` |
| Chart series | `--chart-created`, `--chart-resolved` — validated for color-vision-deficiency separation (ΔE 25.5 light / 23.2 dark) and ≥ 3:1 contrast |
| Type | Inter/system; `xs 11 · sm 13 · md 14 · lg 16 · xl 20 · 2xl 26`; weights 400/500/600/700 |
| Space | 4 px scale: `--space-1…12` (4, 8, 12, 16, 20, 24, 32, 40, 48) |
| Radius | `sm 4 · md 6 · lg 10 · xl 14 · full` |
| Elevation | `--shadow-sm/md/lg`, `--overlay` |
| Motion | `fast 100 · base 160 · slow 260 ms`; standard & emphasized easings; collapses to 0 under `prefers-reduced-motion` |

## Components
| Component | Variants / sizes | States | Accessibility |
|---|---|---|---|
| **Button** | default · primary · ghost · danger / sm · md · lg · icon | hover, active (1 px press), focus-visible ring, disabled, loading (spinner, `aria-busy`) | native `<button>`; icon buttons require `aria-label`; toggles use `aria-pressed` |
| **Input / Select / Textarea** | md, sm, bare (inline edit) | focus ring, `aria-invalid` red border, disabled | always paired with `<label>` or `aria-label`; errors in `role="alert"` |
| **Badge** | neutral · accent · success · warning · danger | — | text always present (never a bare colored dot) |
| **PriorityIcon / TypeIcon / StatusDot / StatusBadge** | urgent/high/medium/low · 6 types · todo/in-progress/done | — | glyph + `title` + screen-reader text |
| **Avatar** | md, lg, empty (dashed `?` = unassigned) | — | deterministic color from name; `title` = full name |
| **Modal** | with header/body/footer; palette variant | open animation | `role="dialog" aria-modal`, focus moves in, **Tab is trapped**, `Esc` closes, focus restored on close |
| **Drawer** (ticket) | right sheet, 640 px | slide-in | `role="dialog"`, labelled by ticket key+title, `Esc` closes |
| **Toast** | info · error | auto-dismiss 4 s | `role="status" aria-live="polite"` |
| **Menu / Command palette** | — | selected row | `role="combobox"` + `listbox/option`, ↑↓ ↵ esc |
| **Card / KPI tile** | — | — | KPI value+label+sub in reading order |
| **Table** | clickable rows, selectable | hover, selected | checkbox per row with `aria-label`; `<th>` headers |
| **Kanban column & card** | WIP-limit warning | drag-over, dragging (40 % opacity), SLA-breached left border | cards focusable, `Enter` opens |
| **Charts** (trend, hbars, progress) | — | hover crosshair + tooltip | `role="img"` + summary label, legend, direct end labels, **Table toggle** as the accessible alternative |

## Patterns
- **Optimistic update + rollback** (board move, inline edit): snapshot → apply → call → on error restore + toast.
- **Conflict resolution banner**: on `409`, show *Load latest* / *Overwrite* (re-fetches the version, then retries).
- **Empty / loading / error**: `EmptyState` with a next action; skeleton or spinner; inline error text, never a blank page.
- **Live indicator**: green "Live" dot reflects the WebSocket; the UI keeps working offline and refetches on reconnect.
- **Filter bar**: presets + free-form RQL, always reflected in the URL (`?q=`), so views are shareable.
- **Deep-linkable detail**: `?ticket=<id>` opens the drawer on any page.

## Audit (v1.0 self-review)
- **Tokenized:** all component colors in `app.css` use semantic tokens, including text on saturated fills (`--color-text-on-fill`).
- **Known exceptions (documented, not hidden):** (1) avatar and project-chip identity colors are small hex palettes in `ui/index.tsx` / `Shell.tsx` (deterministic from name/key) — should move to `--identity-1…8` tokens;
  (2) the toast and the login hero reference primitives (`--gray-*`, `--indigo-*`) directly for an intentionally inverted/branded surface.
- **Gaps:** forced-colors/texture fallback for charts, a full screen-reader pass of drag-and-drop (planned alternative: a keyboard "Move to…" menu), markdown rendering in descriptions/comments, no component-level visual regression tests yet.
