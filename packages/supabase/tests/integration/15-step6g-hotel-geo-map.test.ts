import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { founderHotelMapSchema } from "@sarai/shared";
import { createTestEnv, type TestEnv } from "./helpers/test-env";

describe("15 — Step 6G Hotel Geo Coordinates, Place IDs & 3-Signal Founder Map Duplicate Detection", () => {
  let env: TestEnv;
  const createdHotelIds: string[] = [];

  beforeAll(async () => {
    env = await createTestEnv();
  });

  afterAll(async () => {
    await env.pg.query(
      `ALTER TABLE public.hotel_activity_logs DISABLE TRIGGER trg_hotel_activity_logs_immutable`,
    );
    if (createdHotelIds.length > 0) {
      await env.pg.query(`DELETE FROM public.hotels WHERE id = ANY($1::uuid[])`, [
        createdHotelIds,
      ]);
    }
    await env.pg.query(
      `ALTER TABLE public.hotel_activity_logs ENABLE TRIGGER trg_hotel_activity_logs_immutable`,
    );
    await env.cleanup();
  });

  it("T6G-01: create_hotel_with_rooms persists geo/place fields, rejects bad coords, and update_hotel_settings updates pin", async () => {
    const roomsPayload = [
      {
        label: "101",
        tier: "standard",
        grid_order: 0,
        floor_rate_off_season: 1500,
        floor_rate_peak_season: 3000,
      },
    ];

    // Reject out-of-range coordinates
    const badCoords = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "Bad Coords Hotel",
      p_city: "Dhanaulti",
      p_rooms: roomsPayload,
      p_latitude: 120,
      p_longitude: 78.2,
      p_place_provider: "google",
    });
    expect(badCoords.error?.message).toContain("INVALID_LOCATION_COORDS");

    // Reject mismatched single lat without lng
    const halfCoords = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "Half Coords Hotel",
      p_city: "Dhanaulti",
      p_rooms: roomsPayload,
      p_latitude: 30.4,
    });
    expect(halfCoords.error?.message).toContain("INVALID_LOCATION_COORDS");

    // Create Hotel 1 with Google Place ID
    const h1 = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "Hotel Pine Crest",
      p_city: "Dhanaulti",
      p_address: "Chamba Road, Dhanaulti",
      p_rooms: roomsPayload,
      p_external_place_id: "google:ChIJ_PINE_CREST_TEST",
      p_place_provider: "google",
      p_latitude: 30.4271,
      p_longitude: 78.2412,
    });
    expect(h1.error).toBeNull();
    const h1Id = h1.data.hotel_id as string;
    createdHotelIds.push(h1Id);

    // Update pin via update_hotel_settings
    const upd = await env.ownerA1.client.rpc("update_hotel_settings", {
      p_hotel_id: h1Id,
      p_latitude: 30.4272,
      p_longitude: 78.2413,
      p_place_provider: "google",
    });
    expect(upd.error).toBeNull();
    expect(upd.data.latitude).toBeCloseTo(30.4272, 4);
    expect(upd.data.longitude).toBeCloseTo(78.2413, 4);
    expect(upd.data.external_place_id).toBe("google:ChIJ_PINE_CREST_TEST");
  });

  it("T6G-02: detects all 3 non-blocking duplicate signals (place_id, <=100m GPS, name+city) without blocking creation", async () => {
    const roomsPayload = [
      {
        label: "201",
        tier: "standard",
        grid_order: 0,
        floor_rate_off_season: 1500,
        floor_rate_peak_season: 3000,
      },
    ];

    // 1. Same Place ID claim by Owner B
    const dupPid = await env.ownerB.client.rpc("create_hotel_with_rooms", {
      p_name: "Pine Crest Retreat",
      p_city: "Dhanaulti",
      p_rooms: roomsPayload,
      p_external_place_id: "google:ChIJ_PINE_CREST_TEST",
      p_place_provider: "google",
      p_latitude: 30.4272,
      p_longitude: 78.2413,
    });
    expect(dupPid.error).toBeNull();
    const dupPidId = dupPid.data.hotel_id as string;
    createdHotelIds.push(dupPidId);

    // 2. GPS overlap within 100m (different place_id, different name)
    const geoA = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "Cedar Valley",
      p_city: "Kanatal",
      p_rooms: roomsPayload,
      p_external_place_id: "osm:N/11111",
      p_place_provider: "osm",
      p_latitude: 30.41,
      p_longitude: 78.31,
    });
    const geoB = await env.ownerB.client.rpc("create_hotel_with_rooms", {
      p_name: "Misty Ridge Stay",
      p_city: "Kanatal",
      p_rooms: roomsPayload,
      p_external_place_id: "osm:N/22222",
      p_place_provider: "osm",
      p_latitude: 30.4103, // ~33m north
      p_longitude: 78.3102,
    });
    expect(geoA.error).toBeNull();
    expect(geoB.error).toBeNull();
    createdHotelIds.push(geoA.data.hotel_id as string, geoB.data.hotel_id as string);

    // 3. Name + City match without coordinates (manual entries)
    const nameA = await env.ownerA1.client.rpc("create_hotel_with_rooms", {
      p_name: "The Himalayan View Hotel",
      p_city: "Chamba",
      p_rooms: roomsPayload,
    });
    const nameB = await env.ownerB.client.rpc("create_hotel_with_rooms", {
      p_name: "Himalayan View Lodge",
      p_city: "chamba",
      p_rooms: roomsPayload,
    });
    expect(nameA.error).toBeNull();
    expect(nameB.error).toBeNull();
    createdHotelIds.push(nameA.data.hotel_id as string, nameB.data.hotel_id as string);

    // 4. Distinct hotel >100m away with unique name — must NOT be clustered
    const uniqueSuffix = Date.now().toString(36);
    const uniqueH = await env.ownerB.client.rpc("create_hotel_with_rooms", {
      p_name: `Buranskhanda Heights ${uniqueSuffix}`,
      p_city: `Buranskhanda${uniqueSuffix}`,
      p_rooms: roomsPayload,
      p_external_place_id: `google:UNIQUE_BURAN_${uniqueSuffix}`,
      p_place_provider: "google",
      p_latitude: 30.45,
      p_longitude: 78.21,
    });
    expect(uniqueH.error).toBeNull();
    const uniqueId = uniqueH.data.hotel_id as string;
    createdHotelIds.push(uniqueId);

    // Security check: anon and authenticated MUST be denied (42501)
    const anonTry = await env.anon.rpc("founder_get_hotel_map_and_duplicates");
    expect(anonTry.error).not.toBeNull();
    const ownerTry = await env.ownerA1.client.rpc("founder_get_hotel_map_and_duplicates");
    expect(ownerTry.error).not.toBeNull();

    // Service role fetch succeeds and validates strictly
    const res = await env.service.rpc("founder_get_hotel_map_and_duplicates");
    expect(res.error).toBeNull();
    const parsed = founderHotelMapSchema.parse(res.data);

    const reasons = new Set(parsed.duplicate_clusters.map((c) => c.reason));
    expect(reasons.has("same_place_id")).toBe(true);
    expect(reasons.has("within_100m")).toBe(true);
    expect(reasons.has("same_name_and_city")).toBe(true);

    const uniqueRow = parsed.hotels.find((h) => h.hotel_id === uniqueId)!;
    expect(uniqueRow.duplicate_cluster_key).toBeNull();
    expect(uniqueRow.latitude).toBeCloseTo(30.45, 4);
  });
});
