import { describe, expect, it } from "vitest";
import { createUniqueRealtimeChannelName } from "../realtime";

describe("createUniqueRealtimeChannelName", () => {
  it("generates distinct channel topics for repeated calls with the same scope id", () => {
    const hotelId = "0bcc46b3-46bb-4578-befe-16c976a65016";
    const first = createUniqueRealtimeChannelName("owner-home", hotelId);
    const second = createUniqueRealtimeChannelName("owner-home", hotelId);
    const third = createUniqueRealtimeChannelName("owner-home", hotelId);

    expect(first).toContain(`owner-home-${hotelId}-`);
    expect(second).toContain(`owner-home-${hotelId}-`);
    expect(third).toContain(`owner-home-${hotelId}-`);
    expect(new Set([first, second, third]).size).toBe(3);
  });
});
