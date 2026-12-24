export interface BatchedRingOrder {
  orderId: string;
  hotelId: string;
  roomLabel: string;
  title: string;
  subtitle: string;
  department: "kitchen" | "room_service";
  receivedAtMs: number;
}

export type RingDispatchDecision =
  | { action: "open_ring_screen"; orders: BatchedRingOrder[] }
  | { action: "batched"; totalCount: number; orders: BatchedRingOrder[] }
  | { action: "foreground_chime"; totalCount: number; orders: BatchedRingOrder[] }
  | { action: "silent_queue"; totalCount: number; orders: BatchedRingOrder[] }
  | { action: "duplicate"; totalCount: number };

export const FOREGROUND_CHIME_COOLDOWN_MS = 12_000;

let activeOrders: BatchedRingOrder[] = [];
let seenOrderIds = new Set<string>();
let isRingScreenOpen = false;
let lastForegroundChimeAtMs = 0;

type Listener = (orders: BatchedRingOrder[]) => void;
const listeners = new Set<Listener>();

function emit() {
  const snapshot = [...activeOrders];
  for (const listener of listeners) {
    listener(snapshot);
  }
}

export function getActiveRingOrders(): BatchedRingOrder[] {
  return [...activeOrders];
}

export function subscribeRingCoordinator(listener: Listener): () => void {
  listeners.add(listener);
  listener([...activeOrders]);
  return () => {
    listeners.delete(listener);
  };
}

export function setRingScreenOpen(open: boolean): void {
  isRingScreenOpen = open;
}

export function clearRingCoordinator(): void {
  activeOrders = [];
  isRingScreenOpen = false;
  emit();
}

export function handleIncomingOrderEvent(
  order: BatchedRingOrder,
  options: { isForegroundOrdersView?: boolean; nowMs?: number } = {},
): RingDispatchDecision {
  const nowMs = options.nowMs ?? Date.now();
  if (seenOrderIds.has(order.orderId)) {
    return { action: "duplicate", totalCount: activeOrders.length };
  }
  seenOrderIds.add(order.orderId);
  activeOrders = [...activeOrders, order];
  emit();

  if (isRingScreenOpen) {
    return {
      action: "batched",
      totalCount: activeOrders.length,
      orders: [...activeOrders],
    };
  }

  if (options.isForegroundOrdersView) {
    if (nowMs - lastForegroundChimeAtMs >= FOREGROUND_CHIME_COOLDOWN_MS) {
      lastForegroundChimeAtMs = nowMs;
      return {
        action: "foreground_chime",
        totalCount: activeOrders.length,
        orders: [...activeOrders],
      };
    }
    return {
      action: "silent_queue",
      totalCount: activeOrders.length,
      orders: [...activeOrders],
    };
  }

  isRingScreenOpen = true;
  return {
    action: "open_ring_screen",
    orders: [...activeOrders],
  };
}

export function resetRingCoordinatorForTests(): void {
  activeOrders = [];
  seenOrderIds = new Set<string>();
  isRingScreenOpen = false;
  lastForegroundChimeAtMs = 0;
  listeners.clear();
}
