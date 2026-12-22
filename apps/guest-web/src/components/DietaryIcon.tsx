import type { GuestDietaryType } from "@/lib/guest-session";

export function DietaryIcon({ type }: { type: GuestDietaryType }) {
  const stroke =
    type === "veg" ? "#15803D" : type === "non_veg" ? "#B91C1C" : "#B45309";
  const label =
    type === "veg" ? "Vegetarian" : type === "non_veg" ? "Non-vegetarian" : "Contains egg";

  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 14 14"
      fill="none"
      aria-label={label}
      role="img"
      className="shrink-0"
    >
      <rect x="0.75" y="0.75" width="12.5" height="12.5" stroke={stroke} strokeWidth="1.5" fill="#FFFFFF" />
      {type === "veg" ? (
        <circle cx="7" cy="7" r="3.2" fill={stroke} />
      ) : (
        <polygon points="7,3.4 10.6,10 3.4,10" fill={stroke} />
      )}
    </svg>
  );
}
