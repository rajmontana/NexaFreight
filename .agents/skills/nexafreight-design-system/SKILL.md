---
name: nexafreight-design-system
description: >-
  NexaFreight visual design system, Hex-inspired warm editorial palette, deck.gl
  GlobeView night-mode globe aesthetic, typography pairings, Animate UI / Framer Motion
  conventions, and anti-slop guardrails. Use whenever designing, prototyping, or
  styling NexaFreight frontend UI, dashboards, maps, or components.
---

# NexaFreight Design System

## Core Direction
- **Layout Architecture:** Split-Horizon Command (real 2D/3D globe centerpiece + scannable operations/bento stream) with smooth interactive transitions across `/`, `/shipments`, `/shipments/[id]`, `/alerts`, `/insights`, and `/login`.
- **Never use Stitch static wireframes as final truth**; build and verify live HTML prototypes or real Next.js + MapLibre GL / deck.gl slices in a real browser.

## Light Mode Palette (Hex.tech-Inspired Warm Editorial Paper)
- Canvas: `#FFFCFC` / `#F8F5F6` / `#F4F1F2` with faint blueprint grid (`#EFEBED` / `#E9E5E8`)
- Surfaces: `#FFFFFF` solid, `#FDFDFD66` frosted glass (`backdrop-filter: blur(7.5px)`)
- Borders: `#DBD7DA` (default), `#E9E5E8` (muted), `#CBC6CB` (strong)
- Ink (Plum-Tinted): `#14141C` (loud/headings), `#31263B` (body/eggplant), `#89828D` (muted)
- Accents:
  - Rose Quartz: `#F5C0C0` (blush CTA `#F5C0C03B` + `#470C0C26` border)
  - Violet Topaz: `#5F509D` / `#473982` (AI Copilot, ML forecasts)
  - Jade: `#5CB198` / `#0F6B5B` (Nominal / On-Time / ESG CO₂ savings)
  - Maritime Blue: `#254685` / `#215DB0` / `#8ABBFF` (Sea corridors)
  - Citrine: `#CDA849` / `#A67908` (Warning / Delay / Air)
  - Crimson Rose: `#B63245` / `#C84654` (Critical / Breached)

## Dark / Night Mode (Obsidian Ink UI + deck.gl GlobeView Globe)
- UI Surfaces: `#0F1115` canvas, `#16191F` L1 card, `#1E222A` L2 raised, `1px solid rgba(255,255,255,0.08)` border, `#EAECEF` primary text, `#9097A3` secondary text (avoid neon RGB borders or pure `#000000`).
- Night Globe (`deck.gl GlobeView` reference): deep dark navy-indigo space canvas, luminous atmospheric blue horizon rim, crisp delicate multi-color animated trajectory arcs (rose-pink/magenta + cyan/teal/jade) with bottom playback timeline scrubber.
- Semantic Dark: Jade `#2BA88A`, Citrine `#D4A032`, Crimson `#E54D62`, Teal `#4EA8A0`.

## Typography Pairings (Playful Hierarchy, Free Google Equivalents)
- **Display / Headings:** `Space Grotesk` or `Plus Jakarta Sans` (inspired by `PP Formula SemiExtended`, tight `-0.03em` tracking)
- **Editorial Italic Accent:** `Instrument Serif` or `Newsreader` italic (inspired by `PP Editorial New` ultralight italic — use sparingly on hero/empty-state/Copilot accents)
- **UI Body & Nav:** `IBM Plex Sans` or `Inter` (inspired by `GT Cinetype`, `13px–14px`)
- **Data / Telemetry / Provenance:** `IBM Plex Mono` (`tabular-nums`) for waybill IDs, ETAs, ₹ INR, CO₂, Zulu clock

## Signature Craft Details
- **Drafting corner brackets** on primary CTAs & focal cards (bridges Hex's drafting aesthetic with NexaFreight's Chartroom maritime heritage).
- **Frosted translucent pill chips** (`border-radius: 999px`) for transport modes & provenance tokens.
- **Plum-tinted diffused shadows:** `0 26px 57px rgba(49, 38, 59, 0.05), 0 0 0 1px rgba(49, 38, 59, 0.10)`.

## Motion & Animation (`animate-ui` + `framer-motion`)
- Install/reference `imskyleen/animate-ui` primitives when animating Radix/shadcn-style UI controls.
- Use critically damped springs (`type: "spring", stiffness: 400, damping: 30`) for `layoutId` tab pills, mode filters, and drawer transitions (`180–220ms`, `cubic-bezier(0.16, 1, 0.3, 1)`).
- Interpolate live SSE vehicle positions via `requestAnimationFrame` and smooth `map.flyTo(...)` on corridor selection.
- Respect `prefers-reduced-motion`.

## Reference Benchmarks
- `hex.tech` (palette, drafting brackets, fonts)
- `deck.gl/examples/globe-view` (night-mode atmospheric 3D globe + trajectory arcs + timeline scrubber)
- `refero.design`, `mobbin.com`, `app.fudge.design` (`visitors.now`, `plane.so`, `lightdash.com`, `betterstack.com/enterprise`, `observablehq.com`)
- `animate-ui.com`, `motion-primitives.com`, `21st.dev`, `felt.com`, `linear.app`, `stripe.com`

## Map & Typography Runtime Pitfalls
- **`deck.gl@10` `GlobeView` + `worldLand.ts`:**
  - Clip/split rings across the antimeridian (`±180°`) and simplify polylines (`simplifyPolyline(..., 320)`) to avoid horizontal wrap artifacts and GPU vertex spikes.
  - Prevent Z-fighting on elevated globe arcs/land fills with explicit altitude/depth separation, and keep `pickingRadius: 6` so thin corridors/markers stay clickable.
  - Avoid React JSX `_owner` traps inside `IconLayer` / imperative deck.gl descriptors (use pure icon descriptors or canvas data URLs).
- **Typography discipline:** Use `font-ui` / `font-display` for UI labels, buttons, badges, and headings (sentence/title case — avoid `font-mono uppercase` for chrome). Reserve `font-mono tabular-nums` for waybill IDs, ETAs, ₹ INR amounts, CO₂, and coordinates.
- **Viewport fold safety:** Verify `1280×720` `scrollY=0` bounding boxes so fixed floating pills (`Ask Copilot`) never intersect primary card actions (`3-way compare`).
- **Default flight layer:** Keep `DEFAULT_ACTIVE_LAYERS.flights = false` unless intentionally updating `real_corridors_and_currency.test.ts`.
