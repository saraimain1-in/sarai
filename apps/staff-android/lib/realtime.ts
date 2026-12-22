let channelSequence = 0;

/**
 * Generates a unique Supabase Realtime channel topic per mount so rapid
 * remounts, React 19 reconnectPassiveEffects, or async removeChannel() teardown
 * never reuse an already-subscribed channel instance.
 */
export function createUniqueRealtimeChannelName(
  prefix: string,
  scopeId: string,
): string {
  channelSequence += 1;
  return `${prefix}-${scopeId}-${channelSequence}`;
}
