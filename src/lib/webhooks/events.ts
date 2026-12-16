// ============================================================
// Outbound webhook event vocabulary — pure, no I/O.
//
// An endpoint subscribes to one or more of these. Adding an event is
// one entry here plus a `dispatchWebhookEvent` call at the source of
// the event (the DB stores subscriptions as a free `text[]`, so no
// migration is needed — same model as API scopes).
// ============================================================

export const WEBHOOK_EVENTS = [
  'message.received', // an inbound WhatsApp message landed
  'message.status_updated', // a sent message advanced (sent/delivered/read)
  'conversation.created', // a new conversation was opened for a contact
  'broadcast.sent', // a broadcast recipient message was accepted by Meta
  'broadcast.delivered', // a broadcast recipient message was delivered to the handset
  'broadcast.read', // a broadcast recipient message was opened/read
  'broadcast.clicked', // a broadcast recipient clicked the tracked URL button
  'broadcast.replied', // a broadcast recipient sent their reply
  'broadcast.failed', // a broadcast recipient send failed
  'broadcast.analytical_snapshot', // manual batch export or test payload for broadcast analytics
] as const;

export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

export const BROADCAST_WEBHOOK_EVENTS: readonly WebhookEvent[] = [
  'broadcast.sent',
  'broadcast.delivered',
  'broadcast.read',
  'broadcast.clicked',
  'broadcast.replied',
  'broadcast.failed',
  'broadcast.analytical_snapshot',
] as const;

/** Human-readable descriptions (surfaced in docs / UI). */
export const WEBHOOK_EVENT_DESCRIPTIONS: Record<WebhookEvent, string> = {
  'message.received': 'An inbound message was received from a contact',
  'message.status_updated':
    'A message you sent changed delivery status (sent/delivered/read/failed)',
  'conversation.created': 'A new conversation was opened',
  'broadcast.sent': 'Disparo aceito e enviado à Meta',
  'broadcast.delivered': 'Disparo entregue no aparelho do destinatário',
  'broadcast.read': 'Disparo visualizado (lido) pelo destinatário',
  'broadcast.clicked': 'Destinatário clicou no link rastreado do disparo',
  'broadcast.replied': 'Destinatário respondeu ao disparo (inclui texto da resposta)',
  'broadcast.failed': 'Falha no envio do disparo para o destinatário',
  'broadcast.analytical_snapshot': 'Envio manual / reprocessamento de lote analítico',
};

/** Type-narrow an unknown value into a valid `WebhookEvent`. */
export function isWebhookEvent(value: unknown): value is WebhookEvent {
  return (
    typeof value === 'string' &&
    (WEBHOOK_EVENTS as readonly string[]).includes(value)
  );
}

/**
 * Validate + de-duplicate a caller-supplied event list. Returns the
 * cleaned list, or `null` if any entry is unknown (callers turn that
 * into a 400). An empty list is rejected as `null` too — an endpoint
 * subscribed to nothing is almost certainly a mistake.
 */
export function normalizeEvents(input: unknown): WebhookEvent[] | null {
  if (!Array.isArray(input) || input.length === 0) return null;
  const out: WebhookEvent[] = [];
  for (const entry of input) {
    if (!isWebhookEvent(entry)) return null;
    if (!out.includes(entry)) out.push(entry);
  }
  return out;
}
