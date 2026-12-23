import { Image } from "react-native";

/**
 * Official Sarai Desk logo mark.
 */
export function BrandMark({
  size = 36,
}: {
  size?: number;
  color?: string;
}) {
  return (
    <Image
      source={require("../assets/images/sarai-logo.png")}
      style={{ width: size, height: size }}
      resizeMode="contain"
      accessibilityLabel="Sarai Desk logo"
    />
  );
}
