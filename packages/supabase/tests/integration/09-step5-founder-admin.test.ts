import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import {
  founderAdStudioMetricsSchema,
  founderDpdpTravelerPoolSchema,
  founderHabitPulseSchema,
  founderIntercomTripwireProofSchema,
  ownerHomePayloadSchema,
} from "@sarai/shared";
import { createTestEnv, todayIstDate, tomorrowIstDate, type TestEnv } from "./helpers/test-env";

describe("09 — Step 5 Local Founder Admin Control Plane (service_role)", () => {
  let env: TestEnv;
  const createdCampaignIds: string[] = [];

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    for (const id of createdCampaignIds) {
      await env.service.rpc("founder_delete_sponsor_campaign", { p_campaign_id: id });
    }
    await env.pg.query(
      `DELETE FROM public.platform_guests
       WHERE opt_in_hotel_id IN ($1, $2)
          OR guest_name IN ('Step5 Private Guest', 'Step5 Opted Guest', 'Step5 Walk-in Unlogged')`,
      [env.hotelA.hotelId, env.hotelB.hotelId],
    );
    await env.cleanup();
  });

  it("T5-01: denies anon, Owner, Front Desk, and Kitchen from executing any founder_* RPC (42501)", async () => {
    const callers = [
      { label: "anon", client: env.anon },
      { label: "ownerA1", client: env.ownerA1.client },
      { label: "frontDeskA", client: env.frontDeskA.client },
      { label: "kitchenA", client: env.kitchenA.client },
    ];

    for (const caller of callers) {
      const r1 = await caller.client.rpc("founder_get_ad_studio_metrics");
      expect(r1.error?.code, `${caller.label} ad studio`).toBe("42501");

      const r2 = await caller.client.rpc("founder_upsert_sponsor_campaign", {
        p_corridor_zone: "dhanaulti",
        p_placement: "below_rooms",
        p_provider_mode: "direct",
        p_headline: "Unauthorized",
        p_body: "Should fail",
        p_cta_label: "Open",
        p_cta_url: "https://example.com",
      });
      expect(r2.error?.code, `${caller.label} upsert`).toBe("42501");

      const r3 = await caller.client.rpc("founder_toggle_sponsor_campaign", {
        p_campaign_id: env.campaignId,
        p_is_active: false,
      });
      expect(r3.error?.code, `${caller.label} toggle`).toBe("42501");

      const r4 = await caller.client.rpc("founder_delete_sponsor_campaign", {
        p_campaign_id: env.campaignId,
      });
      expect(r4.error?.code, `${caller.label} delete`).toBe("42501");

      const r5 = await caller.client.rpc("founder_get_hotel_habit_pulse");
      expect(r5.error?.code, `${caller.label} habit pulse`).toBe("42501");

      const r6 = await caller.client.rpc("founder_get_intercom_and_tripwire_proof");
      expect(r6.error?.code, `${caller.label} proof`).toBe("42501");

      const r7 = await caller.client.rpc("founder_get_dpdp_traveler_pool");
      expect(r7.error?.code, `${caller.label} dpdp pool`).toBe("42501");
    }
  });

  it("T5-02: Ad Studio CRUD, corridor/placement targeting, 0px collapse, CTR tracking & zero Desk/Kitchen sponsor leakage", async () => {
    // Isolate Hotel A and Hotel B into unique test corridors so parallel suites (01-08) never interfere
    const corridorA = `step5-a-${randomUUID().slice(0, 6)}`;
    const corridorB = `step5-b-${randomUUID().slice(0, 6)}`;
    await env.pg.query(`UPDATE public.hotels SET corridor_zone = $1 WHERE id = $2`, [
      corridorA,
      env.hotelA.hotelId,
    ]);
    await env.pg.query(`UPDATE public.hotels SET corridor_zone = $1 WHERE id = $2`, [
      corridorB,
      env.hotelB.hotelId,
    ]);

    // Pause default fixture campaign as well
    await env.service.rpc("founder_toggle_sponsor_campaign", {
      p_campaign_id: env.campaignId,
      p_is_active: false,
    });

    // 1. Create unique-corridor below_queue direct campaign
    const ownerCampRes = await env.service.rpc("founder_upsert_sponsor_campaign", {
      p_corridor_zone: corridorA,
      p_placement: "below_queue",
      p_provider_mode: "direct",
      p_headline: "Hilltop Linen Laundry",
      p_body: "Same-day pickup in Dhanaulti.",
      p_cta_label: "WhatsApp Now",
      p_cta_url: "https://wa.me/919876543210?text=Hi",
      p_vendor_whatsapp: "+919876543210",
      p_is_active: true,
    });
    expect(ownerCampRes.error).toBeNull();
    const ownerCampId = ownerCampRes.data.id as string;
    createdCampaignIds.push(ownerCampId);

    // Owner A1 sees it with placement & provider_mode
    const ownerPayloadRes = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "owner",
    });
    expect(ownerPayloadRes.error).toBeNull();
    const ownerPayload = ownerHomePayloadSchema.parse(ownerPayloadRes.data);
    expect(ownerPayload.sponsor_card?.campaign_id).toBe(ownerCampId);
    expect(ownerPayload.sponsor_card?.placement).toBe("below_queue");
    expect(ownerPayload.sponsor_card?.provider_mode).toBe("direct");

    // Front Desk & Kitchen MUST receive zero sponsor data
    const deskRes = await env.frontDeskA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "front_desk",
    });
    expect(deskRes.error).toBeNull();
    expect(deskRes.data.sponsor_card).toBeUndefined();
    expect(JSON.stringify(deskRes.data)).not.toContain(ownerCampId);

    const kitRes = await env.kitchenA.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "kitchen",
    });
    expect(kitRes.error).toBeNull();
    expect(kitRes.data.sponsor_card).toBeUndefined();
    expect(JSON.stringify(kitRes.data)).not.toContain(ownerCampId);

    // record_sponsor_event blocks Front Desk, Kitchen, and Hotel B Owner from spoofing Hotel A Owner ads
    for (const denied of [env.frontDeskA.client, env.kitchenA.client, env.ownerB.client]) {
      const bad = await denied.rpc("record_sponsor_event", {
        p_campaign_id: ownerCampId,
        p_hotel_id: env.hotelA.hotelId,
        p_clicked: false,
      });
      expect(bad.error?.code).toBe("42501");
    }

    // Active Owner A1 records 2 impressions + 1 click => 50% CTR
    expect(
      (
        await env.ownerA1.client.rpc("record_sponsor_event", {
          p_campaign_id: ownerCampId,
          p_hotel_id: env.hotelA.hotelId,
          p_clicked: false,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await env.ownerA1.client.rpc("record_sponsor_event", {
          p_campaign_id: ownerCampId,
          p_hotel_id: env.hotelA.hotelId,
          p_clicked: false,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await env.ownerA1.client.rpc("record_sponsor_event", {
          p_campaign_id: ownerCampId,
          p_hotel_id: env.hotelA.hotelId,
          p_clicked: true,
        })
      ).error,
    ).toBeNull();

    // Pause -> Owner sponsor_card becomes null (0px collapse) & event tracking rejects inactive campaign
    await env.service.rpc("founder_toggle_sponsor_campaign", {
      p_campaign_id: ownerCampId,
      p_is_active: false,
    });
    const pausedOwner = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "owner",
    });
    expect(pausedOwner.data.sponsor_card).toBeNull();

    const inactiveTrack = await env.ownerA1.client.rpc("record_sponsor_event", {
      p_campaign_id: ownerCampId,
      p_hotel_id: env.hotelA.hotelId,
      p_clicked: false,
    });
    expect(inactiveTrack.error?.code).toBe("P0002");

    // Re-enable with provider_mode = 'off' -> STILL collapses to null (0px)
    await env.service.rpc("founder_upsert_sponsor_campaign", {
      p_campaign_id: ownerCampId,
      p_corridor_zone: corridorA,
      p_placement: "below_queue",
      p_provider_mode: "off",
      p_headline: "Hilltop Linen Laundry",
      p_body: "Same-day pickup in Dhanaulti.",
      p_cta_label: "WhatsApp Now",
      p_cta_url: "https://wa.me/919876543210?text=Hi",
      p_is_active: true,
    });
    const offOwner = await env.ownerA1.client.rpc("get_role_home_payload", {
      p_hotel_id: env.hotelA.hotelId,
      p_requested_role: "owner",
    });
    expect(offOwner.data.sponsor_card).toBeNull();

    // 2. Create 'all'-corridor guest_post_order campaign -> served on BOTH Hotel A & Hotel B
    const guestCampRes = await env.service.rpc("founder_upsert_sponsor_campaign", {
      p_corridor_zone: "all",
      p_placement: "guest_post_order",
      p_provider_mode: "direct",
      p_headline: "Tehri Lake Day Cab",
      p_body: "Private Innova pickup from your hotel gate.",
      p_cta_label: "Book Cab",
      p_cta_url: "https://wa.me/919811112222",
      p_is_active: true,
    });
    expect(guestCampRes.error).toBeNull();
    const guestCampId = guestCampRes.data.id as string;
    createdCampaignIds.push(guestCampId);

    const qrA = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    const qrB = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelB.rooms.r101.shortCode,
    });
    expect(qrA.data.post_order_sponsor?.campaign_id).toBe(guestCampId);
    expect(qrB.data.post_order_sponsor?.campaign_id).toBe(guestCampId);

    // Guest impressions + click via qr_token across 2 hotels
    expect(
      (
        await env.anon.rpc("record_sponsor_event", {
          p_campaign_id: guestCampId,
          p_qr_token: env.hotelA.rooms.r101.qrToken,
          p_clicked: false,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await env.anon.rpc("record_sponsor_event", {
          p_campaign_id: guestCampId,
          p_qr_token: env.hotelA.rooms.r101.qrToken,
          p_clicked: true,
        })
      ).error,
    ).toBeNull();
    expect(
      (
        await env.anon.rpc("record_sponsor_event", {
          p_campaign_id: guestCampId,
          p_qr_token: env.hotelB.rooms.r101.qrToken,
          p_clicked: false,
        })
      ).error,
    ).toBeNull();

    // Verify per-hotel impressions, clicks & CTR math via founder_get_ad_studio_metrics
    const metricsRes = await env.service.rpc("founder_get_ad_studio_metrics");
    expect(metricsRes.error).toBeNull();
    const metrics = founderAdStudioMetricsSchema.parse(metricsRes.data);
    const ownerCampRow = metrics.campaigns.find((c) => c.id === ownerCampId)!;
    expect(ownerCampRow.impressions).toBe(2);
    expect(ownerCampRow.clicks).toBe(1);
    expect(ownerCampRow.ctr_pct).toBe(50);

    const guestCampRow = metrics.campaigns.find((c) => c.id === guestCampId)!;
    expect(guestCampRow.impressions).toBe(2);
    expect(guestCampRow.clicks).toBe(1);
    expect(guestCampRow.ctr_pct).toBe(50);
    expect(guestCampRow.hotel_breakdown.length).toBe(2);

    // Pausing guest campaign collapses post_order_sponsor to null
    await env.service.rpc("founder_toggle_sponsor_campaign", {
      p_campaign_id: guestCampId,
      p_is_active: false,
    });
    const qrAAfterPause = await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });
    expect(qrAAfterPause.data.post_order_sponsor).toBeNull();
  });

  it("T5-03: Habit Pulse flags hotels with 0 check-ins in 3+ days and counts staff/scans accurately", async () => {
    // Hotel A: fresh check-in today (below floor tariff so T5-04 sees alert too)
    const ciA = await env.frontDeskA.client.rpc("create_checkin", {
      p_hotel_id: env.hotelA.hotelId,
      p_room_id: env.hotelA.rooms.r101.id,
      p_guest_name: "Aarav Guest",
      p_guest_phone_e164: "+919866112233",
      p_nightly_tariff: 1200, // below off-season floor 1500 -> triggers below_floor_tariff
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "walk_in",
      p_guest_count: 2,
      p_advance_paid: 500,
      p_advance_payment_mode: "upi",
      p_mutation_uuid: randomUUID(),
    });
    expect(ciA.error).toBeNull();

    // Hotel B: check-in backdated 4 days ago -> triggers is_at_risk_3d = true
    const ciB = await env.frontDeskB.client.rpc("create_checkin", {
      p_hotel_id: env.hotelB.hotelId,
      p_room_id: env.hotelB.rooms.r101.id,
      p_guest_name: "Old Guest",
      p_guest_phone_e164: "+919866998877",
      p_nightly_tariff: 2000,
      p_planned_checkout_date: todayIstDate(),
      p_source: "walk_in",
      p_guest_count: 1,
      p_advance_paid: 0,
      p_advance_payment_mode: "unpaid",
      p_mutation_uuid: randomUUID(),
    });
    expect(ciB.error).toBeNull();
    await env.pg.query(
      `UPDATE public.stays SET checked_in_at = now() - interval '4 days' WHERE id = $1`,
      [ciB.data.stay_id],
    );

    // Passive QR scan on occupied Hotel A 101
    await env.anon.rpc("resolve_qr_readonly", {
      p_short_code: env.hotelA.rooms.r101.shortCode,
    });

    const pulseRes = await env.service.rpc("founder_get_hotel_habit_pulse");
    expect(pulseRes.error).toBeNull();
    const pulse = founderHabitPulseSchema.parse(pulseRes.data);

    const rowA = pulse.hotels.find((h) => h.hotel_id === env.hotelA.hotelId)!;
    const rowB = pulse.hotels.find((h) => h.hotel_id === env.hotelB.hotelId)!;

    expect(rowA.is_at_risk_3d).toBe(false);
    expect(rowA.active_staff_count).toBe(2); // frontDeskA + kitchenA
    expect(rowA.owner_count).toBe(2); // ownerA1 + ownerA2
    expect(rowA.checkins_today).toBe(1);
    expect(rowA.qr_scans_today).toBeGreaterThanOrEqual(1);

    expect(rowB.is_at_risk_3d).toBe(true);
    expect(rowB.days_since_last_checkin).toBeGreaterThanOrEqual(4);
    expect(rowB.active_staff_count).toBe(1); // frontDeskB
  });

  it("T5-04: Intercom conversion & aggregate tripwire proof capture Kitchen/RM split and alert types", async () => {
    // Opted-in guest places Kitchen food order on Hotel A 101
    const foodRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Step5 Opted Guest",
      p_guest_phone_e164: "+919866112233",
      p_sarai_marketing_opt_in: true,
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.chaiId, quantity: 2 }],
      p_idempotency_key: randomUUID(),
    });
    expect(foodRes.error).toBeNull();

    // Waiter call (room_service) on occupied Hotel A 101
    const waiterRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r101.qrToken,
      p_qr_session_version: 1,
      p_action_type: "waiter_call",
      p_guest_name: "Step5 Opted Guest",
      p_guest_phone_e164: "+919866112233",
      p_sarai_marketing_opt_in: true,
      p_delivery_mode: "live",
      p_note: "Need hot water",
      p_idempotency_key: randomUUID(),
    });
    expect(waiterRes.error).toBeNull();

    // Vacant room order on Hotel A 102 -> unregistered_qr_activity alert
    const vacRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelA.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "food_order",
      p_guest_name: "Step5 Walk-in Unlogged",
      p_guest_phone_e164: "+919866998877",
      p_sarai_marketing_opt_in: false,
      p_delivery_mode: "live",
      p_items: [{ menu_item_id: env.hotelA.menu.parathaId, quantity: 1 }],
      p_idempotency_key: randomUUID(),
    });
    expect(vacRes.error).toBeNull();

    const proofRes = await env.service.rpc("founder_get_intercom_and_tripwire_proof");
    expect(proofRes.error).toBeNull();
    const proof = founderIntercomTripwireProofSchema.parse(proofRes.data);

    expect(proof.intercom.total_orders).toBeGreaterThanOrEqual(3);
    expect(proof.intercom.kitchen_orders).toBeGreaterThanOrEqual(2);
    expect(proof.intercom.room_service_orders).toBeGreaterThanOrEqual(1);
    expect(proof.intercom.total_qr_scans).toBeGreaterThanOrEqual(1);
    expect(proof.intercom.scan_to_order_conversion_pct).toBeGreaterThan(0);

    const byType = new Map(proof.tripwires.alerts_by_type.map((r) => [r.alert_type, r]));
    expect(byType.get("below_floor_tariff")?.total_count).toBeGreaterThanOrEqual(1);
    expect(byType.get("unregistered_qr_activity")?.total_count).toBeGreaterThanOrEqual(1);
  });

  it("T5-05: DPDP Traveler Pool never leaks un-consented phone numbers and keeps DB CHECK intact", async () => {
    const optedInPhone = "+919866112233";
    const unconsentedPhone = "+919866998877";

    // Un-consented repeat visitor also hits Hotel B room 102 -> increments corridor_stay_count >= 2
    const repeatRes = await env.anon.rpc("handle_qr_action", {
      p_qr_token: env.hotelB.rooms.r102.qrToken,
      p_qr_session_version: 1,
      p_action_type: "wifi_unlock",
      p_guest_name: "Step5 Private Guest",
      p_guest_phone_e164: unconsentedPhone,
      p_sarai_marketing_opt_in: false,
      p_delivery_mode: "live",
      p_idempotency_key: randomUUID(),
    });
    expect(repeatRes.error).toBeNull();

    // Checkout Hotel B 101 to issue a Return Code
    const coRes = await env.frontDeskB.client.rpc("checkout_stay", {
      p_hotel_id: env.hotelB.hotelId,
      p_stay_id: (
        await env.pg.query<{ id: string }>(
          `SELECT id FROM public.stays WHERE room_id = $1 AND status = 'active' LIMIT 1`,
          [env.hotelB.rooms.r101.id],
        )
      ).rows[0]!.id,
      p_next_room_status: "vacant",
      p_mutation_uuid: randomUUID(),
    });
    expect(coRes.error).toBeNull();

    // Backdate return code issued_on_date so redemption succeeds (same-day redemption is blocked)
    const rcCode = coRes.data.return_code as string;
    await env.pg.query(
      `UPDATE public.return_codes SET issued_on_date = CURRENT_DATE - 1 WHERE hotel_id = $1 AND code = $2`,
      [env.hotelB.hotelId, rcCode],
    );

    const redeemRes = await env.frontDeskB.client.rpc("create_checkin", {
      p_hotel_id: env.hotelB.hotelId,
      p_room_id: env.hotelB.rooms.r103.id,
      p_guest_name: "Returning Guest",
      p_guest_phone_e164: unconsentedPhone,
      p_nightly_tariff: 1800,
      p_planned_checkout_date: tomorrowIstDate(),
      p_source: "direct_repeat",
      p_guest_count: 1,
      p_return_code: rcCode,
      p_mutation_uuid: randomUUID(),
    });
    expect(redeemRes.error).toBeNull();

    const poolRes = await env.service.rpc("founder_get_dpdp_traveler_pool");
    expect(poolRes.error).toBeNull();
    const pool = founderDpdpTravelerPoolSchema.parse(poolRes.data);

    expect(pool.total_unique_travelers).toBeGreaterThanOrEqual(2);
    expect(pool.dpdp_opt_in_count).toBeGreaterThanOrEqual(1);
    expect(pool.unconsented_hashed_count).toBeGreaterThanOrEqual(1);
    expect(pool.return_codes_issued).toBeGreaterThanOrEqual(1);
    expect(pool.return_codes_redeemed).toBeGreaterThanOrEqual(1);

    // Opted-in preview includes consented guest
    expect(pool.opted_in_travelers.some((t) => t.raw_phone_e164 === optedInPhone)).toBe(true);

    // HARD PRIVACY ASSERTION: un-consented phone MUST NEVER appear anywhere in serialized response
    const serialized = JSON.stringify(pool);
    expect(serialized).not.toContain(unconsentedPhone);
    expect(serialized).not.toContain("9866998877");

    // Verify DB CHECK constraint still rejects storing raw_phone_e164 when sarai_marketing_opt_in = false
    await expect(
      env.pg.query(
        `INSERT INTO public.platform_guests (phone_sha256, raw_phone_e164, sarai_marketing_opt_in)
         VALUES ($1, '+919999888877', false)`,
        [randomUUID()],
      ),
    ).rejects.toThrow(/chk_platform_guests_dpdp_raw_phone/);
  });
});
