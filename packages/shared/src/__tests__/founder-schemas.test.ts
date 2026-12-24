import { describe, expect, it } from "vitest";
import {
  founderDashboardPayloadSchema,
  hotelWizardInputSchema,
  ownerHomePayloadSchema,
  sponsorCampaignInputSchema,
} from "../schemas/index";

describe("Step 5 Founder Admin Zod schemas", () => {
  it("normalizes corridor_zone and accepts valid direct/whatsapp campaigns", () => {
    const parsed = sponsorCampaignInputSchema.parse({
      corridor_zone: "  DHANAULTI ",
      placement: "below_queue",
      provider_mode: "direct",
      headline: "Fresh Linen Supply",
      body: "Same-day commercial laundry pickup across Dhanaulti and Kanatal.",
      cta_label: "WhatsApp Vendor",
      cta_url: "https://wa.me/919876543210?text=Hi%20Linen",
      vendor_whatsapp: "+919876543210",
      is_active: true,
    });

    expect(parsed.corridor_zone).toBe("dhanaulti");
    expect(parsed.placement).toBe("below_queue");
    expect(parsed.provider_mode).toBe("direct");
  });

  it("rejects non-http(s) CTA URLs, invalid provider modes, and inverted dates", () => {
    expect(() =>
      sponsorCampaignInputSchema.parse({
        corridor_zone: "all",
        placement: "below_rooms",
        provider_mode: "direct",
        headline: "Bad Scheme",
        body: "Should fail URL check.",
        cta_label: "Click",
        cta_url: "javascript:alert(1)",
        is_active: true,
      }),
    ).toThrow();

    expect(() =>
      sponsorCampaignInputSchema.parse({
        corridor_zone: "all",
        placement: "below_rooms",
        provider_mode: "unknown_network",
        headline: "Bad Provider",
        body: "Should fail provider enum.",
        cta_label: "Click",
        cta_url: "https://example.com",
        is_active: true,
      }),
    ).toThrow();

    expect(() =>
      sponsorCampaignInputSchema.parse({
        corridor_zone: "all",
        placement: "below_rooms",
        provider_mode: "house",
        headline: "Bad Window",
        body: "End precedes start.",
        cta_label: "Open",
        cta_url: "https://example.com",
        is_active: true,
        starts_at: "2026-12-25T00:00:00.000Z",
        ends_at: "2026-12-24T00:00:00.000Z",
      }),
    ).toThrow();
  });

  it("accepts optional placement and provider_mode on Owner sponsor_card", () => {
    const parsed = ownerHomePayloadSchema.parse({
      role: "owner",
      hotel_id: "11111111-1111-4111-8111-111111111111",
      reception_phone: "+919800000001",
      accepting_live_orders: true,
      active_season: "off_season",
      snapshot: {
        logged_revenue_today: 4000,
        occupied_rooms: 2,
        total_rooms: 10,
        active_kitchen_orders: 1,
        active_room_service_orders: 0,
      },
      setup_counts: {
        menu_items_count: 72,
        non_owner_staff_count: 2,
      },
      alerts: [],
      upcoming_bookings: [],
      rooms: [],
      sponsor_card: {
        campaign_id: "22222222-2222-4222-8222-222222222222",
        placement: "below_queue",
        provider_mode: "direct",
        headline: "Partner Offer",
        body: "Direct linen partner",
        cta_label: "Call",
        cta_url: "https://example.com/offer",
      },
    });

    expect(parsed.sponsor_card?.placement).toBe("below_queue");
    expect(parsed.sponsor_card?.provider_mode).toBe("direct");
  });

  it("validates composite founderDashboardPayloadSchema strictly", () => {
    const payload = founderDashboardPayloadSchema.parse({
      fetched_at: "2026-12-22T18:00:00.000Z",
      ad_studio: {
        summary: {
          total_campaigns: 1,
          active_campaigns: 1,
          total_impressions: 10,
          total_clicks: 2,
          blended_ctr_pct: 20,
        },
        known_corridors: ["all", "dhanaulti"],
        campaigns: [
          {
            id: "22222222-2222-4222-8222-222222222222",
            corridor_zone: "dhanaulti",
            placement: "below_rooms",
            provider_mode: "direct",
            headline: "Hill Linen",
            body: "Laundry service",
            cta_label: "Chat",
            cta_url: "https://wa.me/919876543210",
            vendor_whatsapp: "+919876543210",
            is_active: true,
            starts_at: "2026-12-22T00:00:00.000Z",
            ends_at: null,
            created_at: "2026-12-22T00:00:00.000Z",
            updated_at: "2026-12-22T00:00:00.000Z",
            impressions: 10,
            clicks: 2,
            ctr_pct: 20,
            hotel_breakdown: [
              {
                hotel_id: "11111111-1111-4111-8111-111111111111",
                hotel_name: "Hotel Midway",
                corridor_zone: "dhanaulti",
                impressions: 10,
                clicks: 2,
                ctr_pct: 20,
              },
            ],
          },
        ],
      },
      habit_pulse: {
        summary: {
          total_hotels: 1,
          at_risk_3d_count: 0,
          healthy_count: 1,
          active_staff_total: 2,
        },
        hotels: [
          {
            hotel_id: "11111111-1111-4111-8111-111111111111",
            name: "Hotel Midway",
            city: "Dhanaulti",
            corridor_zone: "dhanaulti",
            total_rooms: 10,
            owner_count: 1,
            active_staff_count: 2,
            accepting_live_orders: true,
            created_at: "2026-12-20T00:00:00.000Z",
            last_checkin_at: "2026-12-22T12:00:00.000Z",
            days_since_last_checkin: 0,
            checkins_today: 2,
            checkins_7d: 5,
            qr_scans_today: 4,
            qr_scans_7d: 9,
            is_at_risk_3d: false,
            never_checked_in: false,
          },
        ],
      },
      proof: {
        intercom: {
          total_stays: 5,
          stays_with_qr_activity: 4,
          total_qr_scans: 10,
          total_orders: 3,
          scan_to_order_conversion_pct: 30,
          kitchen_orders: 2,
          room_service_orders: 1,
          live_orders: 2,
          morning_scheduled_orders: 1,
        },
        tripwires: {
          total_alerts: 2,
          open_or_grace_alerts: 1,
          resolved_alerts: 1,
          crimson_alerts: 2,
          amber_alerts: 0,
          info_alerts: 0,
          alerts_by_type: [
            {
              alert_type: "unregistered_qr_activity",
              total_count: 2,
              open_count: 1,
              resolved_count: 1,
              crimson_count: 2,
              amber_count: 0,
            },
          ],
        },
        by_hotel: [],
      },
      dpdp_pool: {
        total_unique_travelers: 10,
        dpdp_opt_in_count: 4,
        unconsented_hashed_count: 6,
        dpdp_opt_in_rate_pct: 40,
        repeat_corridor_travelers: 2,
        return_codes_issued: 3,
        return_codes_redeemed: 1,
        return_code_redemption_rate_pct: 33.33,
        opted_in_travelers: [],
      },
      hotel_map: {
        summary: {
          total_hotels: 1,
          mapped_hotels: 1,
          unmapped_hotels: 0,
          duplicate_clusters_count: 0,
          hotels_in_duplicates_count: 0,
        },
        hotels: [
          {
            hotel_id: "11111111-1111-4111-8111-111111111111",
            name: "Hotel Midway",
            city: "Dhanaulti",
            state: "Uttarakhand",
            corridor_zone: "dhanaulti",
            address: "Chamba Road, Dhanaulti",
            external_place_id: "google:ChIJ_TEST",
            place_provider: "google",
            latitude: 30.4271,
            longitude: 78.2412,
            total_rooms: 10,
            owner_names: ["Ravi"],
            owner_phones: ["+919800000001"],
            active_staff_count: 2,
            checkins_7d: 5,
            qr_scans_7d: 9,
            last_checkin_at: "2026-12-22T12:00:00.000Z",
            created_at: "2026-12-20T00:00:00.000Z",
            is_at_risk_3d: false,
            duplicate_cluster_key: null,
            duplicate_reason: null,
          },
        ],
        duplicate_clusters: [],
      },
    });

    expect(payload.dpdp_pool.unconsented_hashed_count).toBe(6);
    expect(payload.hotel_map.summary.mapped_hotels).toBe(1);
  });

  it("validates optional geo and place fields on hotelWizardInputSchema", () => {
    const valid = hotelWizardInputSchema.parse({
      name: "Hotel Midway",
      city: "Dhanaulti",
      external_place_id: "google:ChIJ_MIDWAY",
      place_provider: "google",
      latitude: 30.4271,
      longitude: 78.2412,
      rooms: [
        {
          label: "101",
          grid_order: 0,
          floor_rate_off_season: 1500,
          floor_rate_peak_season: 3000,
        },
      ],
    });
    expect(valid.place_provider).toBe("google");
    expect(valid.latitude).toBeCloseTo(30.4271, 4);

    expect(() =>
      hotelWizardInputSchema.parse({
        name: "Bad Lat Hotel",
        city: "Dhanaulti",
        latitude: 99,
        longitude: 78.2,
        rooms: [
          {
            label: "101",
            grid_order: 0,
            floor_rate_off_season: 1500,
            floor_rate_peak_season: 3000,
          },
        ],
      }),
    ).toThrow();
  });
});
