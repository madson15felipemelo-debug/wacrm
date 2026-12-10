import type { SupabaseClient } from '@supabase/supabase-js'

export interface ResolvedWhatsAppConfig {
  id: string
  account_id: string
  user_id: string
  phone_number_id: string
  waba_id: string | null
  label: string | null
  bm_name: string | null
  display_phone: string | null
  is_primary: boolean
  access_token: string
  verify_token: string | null
  status: 'connected' | 'disconnected'
  connected_at: string | null
  registered_at: string | null
  subscribed_apps_at: string | null
  last_registration_error: string | null
  created_at: string
  updated_at: string
}

export interface WhatsAppChannelSummary {
  id: string
  phone_number_id: string
  waba_id: string | null
  label: string | null
  bm_name: string | null
  display_phone: string | null
  is_primary: boolean
  status: 'connected' | 'disconnected'
  registered_at: string | null
  subscribed_apps_at: string | null
  last_registration_error: string | null
}

/**
 * Formats a concise human-readable label for a WhatsApp channel.
 */
export function formatChannelName(
  channel?: Partial<Pick<WhatsAppChannelSummary, 'label' | 'bm_name' | 'display_phone' | 'phone_number_id'>> | null
): string {
  if (!channel) return 'Linha Principal'
  const primary = (channel.label || '').trim()
  if (primary) return primary
  const bm = (channel.bm_name || '').trim()
  if (bm) return bm
  const phone = (channel.display_phone || '').trim()
  if (phone) return phone
  return channel.phone_number_id || 'Linha Principal'
}

/**
 * Lists all WhatsApp channels connected to an account, primary first.
 * Gracefully handles environments where migration 048 hasn't run yet.
 */
function toConfigArray(data: unknown): ResolvedWhatsAppConfig[] {
  if (!data) return []
  return Array.isArray(data)
    ? (data as ResolvedWhatsAppConfig[])
    : [data as ResolvedWhatsAppConfig]
}

export async function listAccountWhatsAppConfigs(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any, any, any>,
  accountId: string,
  columns = '*'
): Promise<ResolvedWhatsAppConfig[]> {
  const baseQuery = db
    .from('whatsapp_config')
    .select(columns)
    .eq('account_id', accountId)

  // Support lightweight unit-test mocks that only implement .maybeSingle()/.single()
  if (typeof baseQuery.order !== 'function') {
    const res =
      typeof baseQuery.maybeSingle === 'function'
        ? await baseQuery.maybeSingle()
        : typeof baseQuery.single === 'function'
          ? await baseQuery.single()
          : await baseQuery
    return toConfigArray(res?.data)
  }

  const orderedQuery = baseQuery
    .order('is_primary', { ascending: false })
    .order('created_at', { ascending: true })

  // Non-thenable unit-test mock builders resolve only when .maybeSingle()/.single() is called
  if (typeof (orderedQuery as unknown as { then?: unknown }).then !== 'function') {
    const res =
      typeof orderedQuery.maybeSingle === 'function'
        ? await orderedQuery.maybeSingle()
        : typeof orderedQuery.single === 'function'
          ? await orderedQuery.single()
          : { data: null }
    return toConfigArray(res?.data)
  }

  const ordered = await orderedQuery

  if (!ordered.error) {
    return toConfigArray(ordered.data)
  }

  // Fallback if `is_primary` column doesn't exist yet (pre-048)
  const fallback = await db
    .from('whatsapp_config')
    .select(columns)
    .eq('account_id', accountId)
    .order('created_at', { ascending: true })

  return toConfigArray(fallback.data)
}

/**
 * Safely resolves a single `whatsapp_config` row for an account, supporting
 * multi-number / multi-BM accounts without ever throwing PGRST116 ("multiple rows").
 *
 * Resolution priority:
 *  1. Explicit `configId` (scoped to `accountId` for tenancy safety)
 *  2. Explicit `phoneNumberId` (scoped to `accountId` when provided)
 *  3. Account's primary channel (`is_primary = true`), falling back to oldest row
 */
export async function resolveWhatsAppConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: SupabaseClient<any, any, any>,
  opts: {
    accountId: string
    configId?: string | null
    phoneNumberId?: string | null
    columns?: string
  }
): Promise<ResolvedWhatsAppConfig | null> {
  const cols = opts.columns ?? '*'

  if (opts.configId) {
    const { data, error } = await db
      .from('whatsapp_config')
      .select(cols)
      .eq('id', opts.configId)
      .eq('account_id', opts.accountId)
      .maybeSingle()
    if (!error && data) {
      return data as unknown as ResolvedWhatsAppConfig
    }
  }

  if (opts.phoneNumberId) {
    const { data, error } = await db
      .from('whatsapp_config')
      .select(cols)
      .eq('phone_number_id', opts.phoneNumberId)
      .eq('account_id', opts.accountId)
      .maybeSingle()
    if (!error && data) {
      return data as unknown as ResolvedWhatsAppConfig
    }
  }

  const all = await listAccountWhatsAppConfigs(db, opts.accountId, cols)
  return all[0] ?? null
}
