import * as SQLite from "expo-sqlite";
import type { OfflineMutationStore, OfflineMutationType, QueuedMutation } from "./types";

const DB_NAME = "sarai_offline.db";

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS pending_mutations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          hotel_id TEXT NOT NULL,
          mutation_uuid TEXT NOT NULL UNIQUE,
          type TEXT NOT NULL,
          payload TEXT NOT NULL,
          client_recorded_at TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          error_message TEXT,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pending_mutations_hotel_status
          ON pending_mutations (hotel_id, status, id ASC);
      `);
      return db;
    })();
  }
  return dbPromise;
}

interface RawRow {
  id: number;
  hotel_id: string;
  mutation_uuid: string;
  type: string;
  payload: string;
  client_recorded_at: string;
  status: "pending" | "rejected";
  error_message: string | null;
  created_at: string;
}

function mapRow(row: RawRow): QueuedMutation {
  return {
    id: row.id,
    hotel_id: row.hotel_id,
    mutation_uuid: row.mutation_uuid,
    type: row.type as OfflineMutationType,
    payload: JSON.parse(row.payload) as Record<string, unknown>,
    client_recorded_at: row.client_recorded_at,
    status: row.status,
    error_message: row.error_message,
    created_at: row.created_at,
  };
}

export const offlineMutationStore: OfflineMutationStore = {
  async enqueue(input) {
    const db = await getDb();
    const createdAt = new Date().toISOString();
    const existing = await db.getFirstAsync<RawRow>(
      "SELECT * FROM pending_mutations WHERE mutation_uuid = ?",
      [input.mutation_uuid],
    );
    if (existing) {
      return mapRow(existing);
    }

    const res = await db.runAsync(
      `INSERT INTO pending_mutations (
        hotel_id, mutation_uuid, type, payload, client_recorded_at, status, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', NULL, ?)`,
      [
        input.hotel_id,
        input.mutation_uuid,
        input.type,
        JSON.stringify(input.payload),
        input.client_recorded_at,
        createdAt,
      ],
    );

    return {
      id: Number(res.lastInsertRowId),
      hotel_id: input.hotel_id,
      mutation_uuid: input.mutation_uuid,
      type: input.type,
      payload: input.payload,
      client_recorded_at: input.client_recorded_at,
      status: "pending",
      error_message: null,
      created_at: createdAt,
    };
  },

  async list(hotelId) {
    const db = await getDb();
    const rows = await db.getAllAsync<RawRow>(
      "SELECT * FROM pending_mutations WHERE hotel_id = ? ORDER BY id ASC",
      [hotelId],
    );
    return rows.map(mapRow);
  },

  async listPending(hotelId) {
    const db = await getDb();
    const rows = await db.getAllAsync<RawRow>(
      "SELECT * FROM pending_mutations WHERE hotel_id = ? AND status = 'pending' ORDER BY id ASC",
      [hotelId],
    );
    return rows.map(mapRow);
  },

  async removeByUuid(mutationUuid) {
    const db = await getDb();
    await db.runAsync("DELETE FROM pending_mutations WHERE mutation_uuid = ?", [
      mutationUuid,
    ]);
  },

  async markRejected(mutationUuid, errorMessage) {
    const db = await getDb();
    await db.runAsync(
      "UPDATE pending_mutations SET status = 'rejected', error_message = ? WHERE mutation_uuid = ?",
      [errorMessage, mutationUuid],
    );
  },

  async resetRejectedToPending(hotelId) {
    const db = await getDb();
    await db.runAsync(
      "UPDATE pending_mutations SET status = 'pending', error_message = NULL WHERE hotel_id = ? AND status = 'rejected'",
      [hotelId],
    );
  },
};
