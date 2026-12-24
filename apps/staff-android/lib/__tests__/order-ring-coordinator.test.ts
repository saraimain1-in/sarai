import { beforeEach, describe, expect, it } from "vitest";
import {
  FOREGROUND_CHIME_COOLDOWN_MS,
  clearRingCoordinator,
  getActiveRingOrders,
  handleIncomingOrderEvent,
  resetRingCoordinatorForTests,
} from "../order-ring-coordinator";

function makeOrder(index: number) {
  return {
    orderId: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    hotelId: "00000000-0000-4000-8000-999999999999",
    roomLabel: String(100 + index),
    title: "New Live Food Order",
    subtitle: "2x Masala Chai",
    department: "kitchen" as const,
    receivedAtMs: 1_000_000 + index * 100,
  };
}

describe("order-ring-coordinator (anti-storm rush-hour batching)", () => {
  beforeEach(() => {
    resetRingCoordinatorForTests();
  });

  it("batches 20 simultaneous orders into 1 ring screen open + 19 live batch updates", () => {
    const actions: string[] = [];
    for (let i = 1; i <= 20; i += 1) {
      const res = handleIncomingOrderEvent(makeOrder(i), {
        isForegroundOrdersView: false,
        nowMs: 1_000_000 + i * 50,
      });
      actions.push(res.action);
    }

    expect(actions.filter((a) => a === "open_ring_screen").length).toBe(1);
    expect(actions.filter((a) => a === "batched").length).toBe(19);
    expect(getActiveRingOrders().length).toBe(20);

    // Duplicate order ID is ignored
    const dup = handleIncomingOrderEvent(makeOrder(1), { nowMs: 1_005_000 });
    expect(dup.action).toBe("duplicate");
    expect(getActiveRingOrders().length).toBe(20);

    clearRingCoordinator();
    expect(getActiveRingOrders().length).toBe(0);
  });

  it("enforces foreground chime cooldown when staff is already viewing KDS/Desk Orders", () => {
    const d1 = handleIncomingOrderEvent(makeOrder(1), {
      isForegroundOrdersView: true,
      nowMs: 100_000,
    });
    expect(d1.action).toBe("foreground_chime");

    // 2 seconds later -> silent_queue (no chime storm, no navigation hijack)
    const d2 = handleIncomingOrderEvent(makeOrder(2), {
      isForegroundOrdersView: true,
      nowMs: 102_000,
    });
    expect(d2.action).toBe("silent_queue");
    if (d2.action === "silent_queue") {
      expect(d2.totalCount).toBe(2);
    }

    // After cooldown expires -> 1 short chime again
    const d3 = handleIncomingOrderEvent(makeOrder(3), {
      isForegroundOrdersView: true,
      nowMs: 100_000 + FOREGROUND_CHIME_COOLDOWN_MS,
    });
    expect(d3.action).toBe("foreground_chime");
    if (d3.action === "foreground_chime") {
      expect(d3.totalCount).toBe(3);
    }
  });
});
