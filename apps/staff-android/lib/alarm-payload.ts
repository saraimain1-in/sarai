import type { AlarmChannel, AlarmPayload } from "../modules/sarai-alarm";

export const DEFAULT_URGENT_ORDER_PAYLOAD: AlarmPayload = {
  channel: "orders_urgent",
  title: "New Live Room Order",
  subtitle: "2x Masala Chai · 1x Aloo Paratha",
  roomLabel: "104",
  orderId: "spike-order-104",
};

export const DEFAULT_OWNER_TRIPWIRE_PAYLOAD: AlarmPayload = {
  channel: "owner_tripwire",
  title: "Vacant Room QR Activity",
  subtitle: "Grace window expired — verify immediately",
  roomLabel: "102",
  orderId: "spike-tripwire-102",
};

export function normalizeAlarmChannel(raw?: string | null): AlarmChannel {
  return raw === "owner_tripwire" || raw === "owner_tripwire_v1"
    ? "owner_tripwire"
    : "orders_urgent";
}

export interface IncomingRingPayload extends AlarmPayload {
  hotelId?: string;
  alertId?: string;
}

export function buildIncomingRingHref(payload: IncomingRingPayload) {
  return {
    pathname: "/incoming-ring" as const,
    params: {
      channel: payload.channel,
      title: payload.title,
      subtitle: payload.subtitle,
      roomLabel: payload.roomLabel,
      orderId: payload.orderId,
      ...(payload.hotelId ? { hotelId: payload.hotelId } : {}),
      ...(payload.alertId ? { alertId: payload.alertId } : {}),
    },
  };
}

export function parseIncomingRingParams(params: {
  channel?: string | string[];
  title?: string | string[];
  subtitle?: string | string[];
  roomLabel?: string | string[];
  orderId?: string | string[];
  hotelId?: string | string[];
  alertId?: string | string[];
}): IncomingRingPayload {
  const first = (value?: string | string[]) =>
    Array.isArray(value) ? value[0] : value;

  const channel = normalizeAlarmChannel(first(params.channel));
  const fallback =
    channel === "owner_tripwire"
      ? DEFAULT_OWNER_TRIPWIRE_PAYLOAD
      : DEFAULT_URGENT_ORDER_PAYLOAD;

  return {
    channel,
    title: first(params.title)?.trim() || fallback.title,
    subtitle: first(params.subtitle)?.trim() || fallback.subtitle,
    roomLabel: first(params.roomLabel)?.trim() || fallback.roomLabel,
    orderId: first(params.orderId)?.trim() || fallback.orderId,
    hotelId: first(params.hotelId)?.trim() || undefined,
    alertId: first(params.alertId)?.trim() || undefined,
  };
}
