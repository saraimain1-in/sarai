# UI/UX Visual References & Creative Latitude Guidelines

## What Is in This Folder

The PNG exports in this folder (`01-onboarding-auth.png`, `02-onboarding-hotel.png`, `03-owner-home.png`, etc.) are early Figma explorations for **Sarai Desk**.

## How Antigravity Should Use These Images

1. **Reference Only — Not a Rigid Pixel-Lock:**
   - Treat these screens as **directional visual references** for our high-contrast two-stage split (`#0A0A0A` dark top stage + `#FFFFFF` operational sheet), compact spacing, hairline borders, and calm editorial hierarchy.
   - **You have explicit permission and encouragement to improve upon them.** If you identify a cleaner layout, better mobile ergonomics (one-handed thumb reach on Android), clearer visual hierarchy, faster staff workflow, or a stronger interaction pattern, **propose or implement the improved design** while keeping our core architectural aesthetic intact.

2. **Mandatory Spec Overrides Over Old Mockup Details:**
   Where any screenshot in this folder conflicts with `GEMINI.md` or `.agents/rules/ui-design-system.md`, **always follow the written rules over the screenshot**:
   - **No Serif Fonts:** Replace any serif headlines visible in older mockups with **`Plus Jakarta Sans`** (`Bold 700` / `ExtraBold 800`, tight tracking) and **`JetBrains Mono`** (`tabular-nums`) for numbers, tariffs, ratios, and timestamps.
   - **Sharp `0px` Geometry:** Keep `0px` border-radius across cards, buttons, inputs, and sheets.
   - **Staff PIN Flow:** Front Desk and Kitchen staff pair via **6-digit Pairing Code + 4-digit PIN** (only Hotel Owners use the mobile OTP onboarding screens).
   - **Revenue Label:** Label the Owner's first snapshot card **`LOGGED REV.`** (not `EARNING`), and hide revenue completely on Front Desk and Kitchen views.
   - **Ad Banner Placement:** Do NOT place sponsor ads at the very top above metrics/alerts as shown in early mocks. Follow our dynamic placement (`below_rooms` by default, yielding below open Crimson Alerts, and collapsing to `0px` when no campaign is active).

3. **Designing Un-Mocked Screens:**
   For screens not pictured here (Front Desk check-in/shift drawers, Kitchen KDS, Guest `<80 KB` Wall QR Zomato-style menu, Owner 30/60/90-day Forensic Calendar Log, and `localhost:3001` Founder Dashboard), extrapolate from this visual language and optimize ruthlessly for speed, clarity, and low-end Android legibility.
