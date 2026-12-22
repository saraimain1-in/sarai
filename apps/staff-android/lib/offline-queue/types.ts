export type OfflineMutationType =
  | "create_checkin"
  | "create_booking"
  | "shift_room"
  | "checkout_stay"
  | "amend_stay_financials"
  | "toggle_night_lock";

export interface QueuedMutation {
  id: number;
  hotel_id: string;
  mutation_uuid: string;
  type: OfflineMutationType;
  payload: Record<string, unknown>;
  client_recorded_at: string;
  status: "pending" | "rejected";
  error_message: string | null;
  created_at: string;
}

export interface OfflineMutationStore {
  enqueue(input: {
    hotel_id: string;
    mutation_uuid: string;
    type: OfflineMutationType;
    payload: Record<string, unknown>;
    client_recorded_at: string;
  }): Promise<QueuedMutation>;
  list(hotelId: string): Promise<QueuedMutation[]>;
  listPending(hotelId: string): Promise<QueuedMutation[]>;
  removeByUuid(mutationUuid: string): Promise<void>;
  markRejected(mutationUuid: string, errorMessage: string): Promise<void>;
  resetRejectedToPending(hotelId: string): Promise<void>;
}

export interface SyncRpcResultItem {
  mutation_uuid: string;
  type: string;
  status: "applied" | "replayed" | "rejected";
  replayed?: boolean;
  is_backfilled?: boolean;
  error?: string;
  result?: Record<string, unknown>;
}
