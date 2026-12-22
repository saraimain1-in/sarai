import { StyleSheet, View } from "react-native";
import { SARAI_COLORS, SARAI_RADIUS } from "@sarai/shared";

/**
 * Statutory Indian food-type indicator:
 * - veg: green square border with green dot
 * - non_veg: red square border with red triangle-like diamond/dot
 * - egg: amber square border with amber dot
 */
export function DietaryBadge({ dietary }: { dietary: "veg" | "non_veg" | "egg" }) {
  const color =
    dietary === "veg"
      ? SARAI_COLORS.vegGreen
      : dietary === "egg"
        ? SARAI_COLORS.amberAccent
        : SARAI_COLORS.nonVegRed;

  return (
    <View style={[styles.box, { borderColor: color }]}>
      <View
        style={[
          styles.mark,
          { backgroundColor: color },
          dietary === "non_veg" ? styles.nonVegMark : styles.dotMark,
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    width: 14,
    height: 14,
    borderWidth: 1.5,
    borderRadius: SARAI_RADIUS.none,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: {
    width: 6,
    height: 6,
  },
  dotMark: {
    borderRadius: 99,
  },
  nonVegMark: {
    borderRadius: 0,
    transform: [{ rotate: "45deg" }],
    width: 5.5,
    height: 5.5,
  },
});
