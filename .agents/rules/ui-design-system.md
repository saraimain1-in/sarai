---
trigger: glob
globs: "apps/**/*.ts, apps/**/*.tsx, apps/**/*.css"
description: "Enforces CRED-inspired neo-architectural sharp 0px layout and strict sans-serif typography (Plus Jakarta Sans + JetBrains Mono)."
---

# Sarai UI & Typography Rules (Strict Sans-Serif)

1. **Absolute Ban on Serif Fonts:** NEVER import or apply `Playfair Display`, `Georgia`, `Times`, `Merriweather`, or `font-serif` anywhere in mobile or web code.
2. **Approved Font Pairing Only:**
   - **UI, Display Headings, Buttons & Menus:** `Plus Jakarta Sans` (`400`, `500`, `600`, `700`, `800`). Use `700/800` with `-0.025em` tracking for primary headings and `600` uppercase with `+0.16em` tracking (`10px-11px`) for micro-eyebrows.
   - **Currency, Ratios, Room Labels, Timestamps, PINs & Codes:** `JetBrains Mono` with `tabular-nums`.
3. **CRED Architectural Geometry & Two-Stage Split:**
   - **0px Border Radius:** All cards, buttons, inputs, chips, modals, and banners use `borderRadius: 0` (`rounded-none`).
   - **Two-Stage Contrast:** Pure pitch-black top operational stage (`#0A0A0A` canvas, `#121214` bento cards, `1px` `#222226` hairlines) paired with stark pure-white operational sheets, room matrix container, and bottom drawers (`#FFFFFF` surface, `#0D0D0D` ink, `1px` `#EBEBEB` dividers).
   - **Action Queue:** 88% / 12% horizontal snap-peek carousel on Owner Home; Crimson Alert cards have NO `x` dismiss icon and always jump above sponsor cards.
   - **Food Menu (`guest-web` & `staff-android`):** Zomato functional mechanics (statutory Indian green-dot Veg / red-triangle Non-Veg square icons, sticky category pills, floating black `MENU` jump button, typographic rows without heavy food photos, sticky `#0A0A0A` bottom cart bar).
