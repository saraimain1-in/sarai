/**
 * Sarai Desk — Architectural Design Tokens
 * Strict sharp 0px geometry and sans-serif + monospace typography pairing.
 */

export const SARAI_RADIUS = {
  none: 0,
} as const;

export const SARAI_COLORS = {
  // Pitch-black top operational stage
  canvasDark: "#0A0A0A",
  surfaceDark: "#121214",
  hairlineDark: "#222226",
  inkOnDark: "#FFFFFF",
  inkMutedOnDark: "#A1A1AA",

  // Stark white operational sheet & drawers
  surfaceLight: "#FFFFFF",
  inkPrimary: "#0D0D0D",
  inkSecondary: "#52525B",
  dividerLight: "#EBEBEB",

  // Semantic & statutory food-type indicators
  crimsonBg: "#991B1B",
  crimsonAccent: "#DC2626",
  amberBg: "#92400E",
  amberAccent: "#D97706",
  emeraldAccent: "#16A34A",
  vegGreen: "#15803D",
  nonVegRed: "#B91C1C",
} as const;

export const SARAI_TYPOGRAPHY = {
  displayFont: "Plus Jakarta Sans",
  monoFont: "JetBrains Mono",
  weights: {
    regular: "400",
    medium: "500",
    semibold: "600",
    bold: "700",
    extrabold: "800",
  },
  tracking: {
    heading: "-0.025em",
    eyebrow: "+0.16em",
  },
  eyebrowSizePx: {
    min: 10,
    max: 11,
  },
  tabularNums: true,
} as const;

export type SaraiColors = typeof SARAI_COLORS;
export type SaraiRadius = typeof SARAI_RADIUS;
export type SaraiTypography = typeof SARAI_TYPOGRAPHY;

/**
 * Sarai Desk v2 — Partner + Guard Daylight Blue Design Tokens
 * Derived from the finalized Figma PDF blueprint (Option A: Sarai UI kit).
 * Legacy SARAI_COLORS / SARAI_RADIUS exports above remain intact during phased screen migration.
 */
export const SARAI_V2_COLORS = {
  canvas: "#F4F6F9",
  surface: "#FFFFFF",
  subtle: "#F1F5F9",

  brandPrimary: "#007BFF",
  brandPrimaryDark: "#0062CC",
  brandPrimarySoft: "#E0F2FE",

  green: "#16A34A",
  greenSoft: "#DCFCE7",
  blue: "#2563EB",
  blueSoft: "#DBEAFE",
  purple: "#7C3AED",
  purpleSoft: "#EDE9FE",
  amber: "#D97706",
  amberSoft: "#FEF3C7",
  red: "#DC2626",
  redSoft: "#FEE2E2",

  inkPrimary: "#0F172A",
  inkSecondary: "#475569",
  inkMuted: "#94A3B8",

  borderSubtle: "#E2E8F0",
  borderStrong: "#CBD5E1",
  white: "#FFFFFF",
} as const;

export const SARAI_V2_RADIUS = {
  sm: 8,
  md: 10,
  lg: 12,
  card: 14,
  sheet: 24,
  pill: 999,
} as const;

export const SARAI_V2_SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const SARAI_V2_FONTS = {
  regular: "PlusJakartaSans_400Regular",
  medium: "PlusJakartaSans_500Medium",
  semibold: "PlusJakartaSans_600SemiBold",
  bold: "PlusJakartaSans_700Bold",
  extrabold: "PlusJakartaSans_800ExtraBold",
} as const;

export const SARAI_V2_HINDI_FONTS = {
  regular: "NotoSansDevanagari_400Regular",
  medium: "NotoSansDevanagari_500Medium",
  semibold: "NotoSansDevanagari_600SemiBold",
  bold: "NotoSansDevanagari_700Bold",
  extrabold: "NotoSansDevanagari_800ExtraBold",
} as const;

export function getSaraiV2Fonts(lang: "en" | "hi") {
  return lang === "hi" ? SARAI_V2_HINDI_FONTS : SARAI_V2_FONTS;
}

export type SaraiV2Colors = typeof SARAI_V2_COLORS;
export type SaraiV2Radius = typeof SARAI_V2_RADIUS;
export type SaraiV2Spacing = typeof SARAI_V2_SPACING;
export type SaraiV2Fonts = typeof SARAI_V2_FONTS | typeof SARAI_V2_HINDI_FONTS;
