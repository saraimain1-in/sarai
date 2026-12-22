import Svg, { Path, Polygon } from "react-native-svg";

/**
 * Geometric Sarai "S" emblem matching the docs/ onboarding references.
 */
export function BrandMark({ size = 40, color = "#FFFFFF" }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48" fill="none">
      <Polygon points="30,6 40,6 40,18" fill={color} />
      <Polygon points="8,30 18,42 8,42" fill={color} />
      <Path
        d="M12 12 C12 24, 36 22, 36 36 C28 36, 12 30, 12 18 Z"
        fill={color}
      />
    </Svg>
  );
}
