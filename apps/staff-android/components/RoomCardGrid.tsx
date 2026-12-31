import { useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SARAI_V2_COLORS, SARAI_V2_RADIUS } from "@sarai/shared";
import { useI18n } from "../lib/i18n";
import {
  classifyRoomCard,
  type RoomCardFilter,
  type RoomCardInput,
} from "../lib/room-card";
import { Pill, type PillTone } from "./ui";

export { classifyRoomCard, type RoomCardCategory, type RoomCardFilter, type RoomCardInput } from "../lib/room-card";

export interface RoomCardGridProps {
  rooms: ReadonlyArray<RoomCardInput>;
  nowMs: number;
  onPressRoom: (roomId: string) => void;
  showCountsHeader?: boolean;
}

export function RoomCardGrid({
  rooms,
  nowMs,
  onPressRoom,
  showCountsHeader = true,
}: RoomCardGridProps) {
  const { fonts, lang } = useI18n();
  const [filter, setFilter] = useState<RoomCardFilter>("all");

  const classified = useMemo(
    () => rooms.map((room) => ({ room, card: classifyRoomCard(room, nowMs, lang) })),
    [rooms, nowMs, lang],
  );

  const counts = useMemo(() => {
    const c = { all: classified.length, vacant: 0, occupied: 0, booked: 0, order: 0 };
    for (const item of classified) {
      c[item.card.category]++;
    }
    return c;
  }, [classified]);

  const visible = useMemo(
    () => (filter === "all" ? classified : classified.filter((x) => x.card.category === filter)),
    [classified, filter],
  );

  const filterChips: ReadonlyArray<{ key: RoomCardFilter; label: string; tone: PillTone }> = [
    { key: "all", label: `${lang === "hi" ? "सभी" : "All"} (${counts.all})`, tone: "dark" },
    { key: "vacant", label: `${lang === "hi" ? "खाली" : "Vacant"} (${counts.vacant})`, tone: "green" },
    { key: "occupied", label: `${lang === "hi" ? "भरे" : "Occupied"} (${counts.occupied})`, tone: "blue" },
    { key: "booked", label: `${lang === "hi" ? "बुक" : "Booked"} (${counts.booked})`, tone: "purple" },
    { key: "order", label: `${lang === "hi" ? "ऑर्डर" : "Order"} (${counts.order})`, tone: "amber" },
  ];

  return (
    <View style={styles.wrap}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterRow}
      >
        {filterChips.map((chip) => {
          const active = filter === chip.key;
          return (
            <Pill
              key={chip.key}
              label={chip.label}
              tone={active ? chip.tone : "neutral"}
              solid={active && chip.tone !== "dark"}
              size="md"
              onPress={() => setFilter(chip.key)}
            />
          );
        })}
      </ScrollView>

      {showCountsHeader ? (
        <View style={styles.headerRow}>
          <Text style={[styles.sectionTitle, { fontFamily: fonts.extrabold }]}>
            {lang === "hi" ? `कमरे (${visible.length})` : `Rooms (${visible.length})`}
          </Text>
          <Text style={[styles.tapHint, { fontFamily: fonts.semibold }]}>
            {lang === "hi" ? "किसी भी कमरे पर टैप करें" : "Tap any room"}
          </Text>
        </View>
      ) : null}

      <View style={styles.grid}>
        {visible.map(({ room, card }) => (
          <Pressable
            key={room.id}
            onPress={() => onPressRoom(room.id)}
            accessibilityRole="button"
            accessibilityLabel={`Room ${room.label}, ${card.badge}, ${card.line1}`}
            style={({ pressed }) => [
              styles.roomCard,
              {
                borderColor: card.borderColor,
                borderWidth: card.hasHighlightBorder ? 1.5 : 1,
                opacity: pressed ? 0.82 : 1,
              },
            ]}
          >
            <View style={styles.cardTop}>
              <Text style={[styles.roomNumber, { fontFamily: fonts.extrabold }]} numberOfLines={1}>
                {room.label}
              </Text>
              <Pill label={card.badge} tone={card.tone} size="sm" />
            </View>
            <View style={styles.cardLines}>
              <Text style={[styles.line1, { fontFamily: fonts.bold }]} numberOfLines={1}>
                {card.line1}
              </Text>
              <Text
                style={[styles.line2, { fontFamily: fonts.medium, color: card.accentColor }]}
                numberOfLines={1}
              >
                {card.line2}
              </Text>
            </View>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  filterRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  headerRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  sectionTitle: { fontSize: 15, color: SARAI_V2_COLORS.inkPrimary },
  tapHint: { fontSize: 12, color: SARAI_V2_COLORS.brandPrimary },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  roomCard: {
    width: "48.4%",
    height: 106,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
    paddingHorizontal: 12,
    paddingVertical: 11,
    justifyContent: "space-between",
    shadowColor: "#0F172A",
    shadowOpacity: 0.04,
    shadowOffset: { width: 0, height: 2 },
    shadowRadius: 8,
    elevation: 1,
  },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 6 },
  roomNumber: { fontSize: 19, color: SARAI_V2_COLORS.inkPrimary, flexShrink: 1 },
  cardLines: { gap: 2 },
  line1: { fontSize: 13, color: SARAI_V2_COLORS.inkPrimary },
  line2: { fontSize: 11 },
});
