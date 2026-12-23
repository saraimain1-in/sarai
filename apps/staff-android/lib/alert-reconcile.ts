/**
 * Pure reconciliation helper for live alert & order listeners.
 *
 * - On initial hydrate (`hydrated = false`), seeds `seenIds` without ringing
 *   so historical alerts/orders already open on launch do not spam sirens.
 * - On every subsequent snapshot (`hydrated = true`), returns newly discovered
 *   IDs not yet in `seenIds` (and marks them seen) so missed WebSocket events
 *   are still caught reliably on focus / reconnect / fallback poll.
 */
export function reconcileNewAlertIds(
  incomingIds: string[],
  seenIds: Set<string>,
  hydrated: boolean,
): string[] {
  const fresh: string[] = [];
  for (const id of incomingIds) {
    if (!id) continue;
    if (!seenIds.has(id)) {
      seenIds.add(id);
      if (hydrated) {
        fresh.push(id);
      }
    }
  }
  return fresh;
}
