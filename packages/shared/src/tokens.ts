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
