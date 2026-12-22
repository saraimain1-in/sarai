import { useEffect, useRef } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import {
  SARAI_COLORS,
  SARAI_RADIUS,
  type AdPlacement,
  type AdProviderMode,
} from "@sarai/shared";

export interface SponsorCardData {
  campaign_id: string;
  placement?: AdPlacement;
  provider_mode?: AdProviderMode;
  headline: string;
  body: string;
  cta_label: string;
  cta_url: string;
}

/**
 * Dynamic Owner-only native sponsor slot.
 * Renders below_queue (yielding below open Crimson Alerts) or below_rooms.
 * Collapses to 0px height when no active campaign is assigned.
 * Deduplicates impression events per campaign_id mount.
 */
export function AdSlot({
  card,
  hotelId,
  onTrackEvent,
}: {
  card: SponsorCardData | null;
  hotelId?: string | null;
  onTrackEvent?: (campaignId: string, clicked: boolean) => void;
}) {
  const trackedCampaignRef = useRef<string | null>(null);

  useEffect(() => {
    if (!card || !hotelId || !onTrackEvent) return;
    if (trackedCampaignRef.current === card.campaign_id) return;
    trackedCampaignRef.current = card.campaign_id;
    onTrackEvent(card.campaign_id, false);
  }, [card, hotelId, onTrackEvent]);

  if (!card) return null;

  return (
    <View style={styles.wrap}>
      <Text style={styles.eyebrow}>
        {card.provider_mode === "house"
          ? "SARAI HOUSE · UPDATE"
          : "SPONSORED · PARTNER OFFER"}
      </Text>
      <Text style={styles.headline}>{card.headline}</Text>
      <Text style={styles.body}>{card.body}</Text>
      <Pressable
        onPress={() => {
          if (hotelId && onTrackEvent) {
            onTrackEvent(card.campaign_id, true);
          }
          void Linking.openURL(card.cta_url);
        }}
        style={styles.cta}
      >
        <Text style={styles.ctaText}>{card.cta_label} →</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 18,
    marginBottom: 6,
    padding: 16,
    borderWidth: 1,
    borderColor: SARAI_COLORS.inkPrimary,
    backgroundColor: "#FAFAFA",
    borderRadius: SARAI_RADIUS.none,
  },
  eyebrow: {
    fontFamily: "JetBrainsMono_600SemiBold",
    fontSize: 10,
    letterSpacing: 1.5,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 6,
  },
  headline: {
    fontFamily: "PlusJakartaSans_800ExtraBold",
    fontSize: 16,
    letterSpacing: -0.4,
    color: SARAI_COLORS.inkPrimary,
    marginBottom: 4,
  },
  body: {
    fontFamily: "PlusJakartaSans_400Regular",
    fontSize: 12,
    lineHeight: 17,
    color: SARAI_COLORS.inkSecondary,
    marginBottom: 12,
  },
  cta: {
    alignSelf: "flex-start",
    backgroundColor: SARAI_COLORS.canvasDark,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: SARAI_RADIUS.none,
  },
  ctaText: {
    fontFamily: "PlusJakartaSans_700Bold",
    fontSize: 12,
    color: "#FFFFFF",
  },
});
