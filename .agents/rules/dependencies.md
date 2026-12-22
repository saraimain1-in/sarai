---
trigger: always_on
description: Strict zero-deprecated-package policy, CLI verification check, and approved December 2026 dependency versions.
---

# Dependency Selection & Zero-Deprecation Rules

1. **Mandatory Pre-Install Check:** Never install packages from stale training memory. Before adding ANY new npm dependency to any `package.json`:
   - Run `npm view <package-name> deprecated version` in the terminal to confirm it is actively maintained and returns empty for `deprecated`.
   - Prefer native Web/Node/Expo platform APIs (`crypto.randomUUID()`, `fetch`, `Intl.NumberFormat('en-IN')`, `Intl.DateTimeFormat('en-IN')`) over utility packages (`uuid`, `axios`, `moment`, `lodash`).

2. **Expo & React Native (`apps/staff-android`):**
   - Pin strictly to **Expo SDK 58 Stable** (`expo@^58.0.0`, React Native `0.88`). Do NOT install SDK 59 Beta.
   - Always add mobile packages using `npx expo install <pkg>` so versions match SDK 58, and run `npx expo-doctor` after native dependency changes.
   - Use **Expo Prebuild (CNG)** + `@notifee/react-native` + local Expo Module (`expo-modules-core` Kotlin) for persistent `USAGE_ALARM` ringing and Android 14/15 `USE_FULL_SCREEN_INTENT`.

3. **Explicitly Banned Deprecated Packages -> Required Modern Replacements:**
   - NEVER `@supabase/auth-helpers-nextjs` or `auth-helpers-react` -> USE `@supabase/ssr` + `@supabase/supabase-js@^2`
   - NEVER `@cloudflare/next-on-pages` (archived Oct 2026) -> USE `@opennextjs/cloudflare` + `wrangler`
   - NEVER `@google/generative-ai` (legacy SDK) -> USE `@google/genai` (targeting `gemini-3.5-flash-lite` or `gemini-helium` for menu OCR)
   - NEVER `expo-av` -> USE `expo-audio` (or native Kotlin alarm service)
   - NEVER `expo-background-fetch` -> USE `expo-background-task`
   - NEVER `expo-sqlite/legacy` or `expo-file-system/legacy` -> USE modern SDK 58 `expo-sqlite` and `expo-file-system` APIs
   - NEVER `next` below `16.5.2` -> USE `next@^16.5.2`
   - NEVER heavy UI kits (`native-base`, `react-native-paper`, `@mui/material`) or heavy client bundles (`framer-motion`, `moment`, `lodash`) in `apps/guest-web` (`< 80 KB` first-load budget).
