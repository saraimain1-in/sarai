import { useEffect, useRef } from "react";
import { Linking, Pressable, StyleSheet, Text, View } from "react-native";
import {
  SARAI_V2_COLORS,
  SARAI_V2_RADIUS,
  type AdPlacement,
  type AdProviderMode,
} from "@sarai/shared";
import { useI18n } from "../lib/i18n";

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
 * Daylight Blue Owner-only native sponsor slot.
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
  const { fonts } = useI18n();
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
      <Text style={[styles.eyebrow, { fontFamily: fonts.bold }]}>
        {card.provider_mode === "house" ? "SARAI UPDATE" : "PARTNER OFFER"}
      </Text>
      <Text style={[styles.headline, { fontFamily: fonts.extrabold }]}>{card.headline}</Text>
      <Text style={[styles.body, { fontFamily: fonts.medium }]}>{card.body}</Text>
      <Pressable
        onPress={() => {
          if (hotelId && onTrackEvent) onTrackEvent(card.campaign_id, true);
          void Linking.openURL(card.cta_url);
        }}
        style={styles.cta}
      >
        <Text style={[styles.ctaText, { fontFamily: fonts.bold }]}>{card.cta_label} →</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    marginTop: 12,
    marginBottom: 6,
    padding: 16,
    borderWidth: 1,
    borderColor: SARAI_V2_COLORS.borderSubtle,
    backgroundColor: SARAI_V2_COLORS.surface,
    borderRadius: SARAI_V2_RADIUS.card,
  },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 0.6,
    color: SARAI_V2_COLORS.brandPrimary,
    marginBottom: 4,
  },
  headline: {
    fontSize: 16,
    color: SARAI_V2_COLORS.inkPrimary,
    marginBottom: 4,
  },
  body: {
    fontSize: 12.5,
    lineHeight: 18,
    color: SARAI_V2_COLORS.inkSecondary,
    marginBottom: 12,
  },
  cta: {
    alignSelf: "flex-start",
    backgroundColor: SARAI_V2_COLORS.brandPrimary,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: SARAI_V2_RADIUS.md,
  },
  ctaText: {
    fontSize: 12.5,
    color: "#FFFFFF",
  },
});
