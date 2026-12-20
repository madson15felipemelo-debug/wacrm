import type { SupabaseClient } from '@supabase/supabase-js'

export interface CloseFinishedResult {
  closed: number
  skippedStillPending: number
  skippedOnError: number
}

/**
 * Close every CSV broadcast that has ZERO pending recipients left.
 *
 * Hardened against premature closure:
 * - Uses indexed `.limit(1)` existence checks instead of `count: 'exact'`
 *   so queries stay O(1) even with millions of `broadcast_recipients` rows.
 * - Explicitly checks `error` and `Array.isArray(data)` on every DB query;
 *   if Supabase/PostgREST returns a transient error or timeout, we NEVER
 *   assume 0 pending rows — we log and retry safely on the next tick.
 * - Guards the final UPDATE with `.eq('status', 'sending')` for idempotency.
 */
export async function closeFinishedBroadcasts(
  admin: SupabaseClient,
): Promise<CloseFinishedResult> {
  const result: CloseFinishedResult = {
    closed: 0,
    skippedStillPending: 0,
    skippedOnError: 0,
  }

  const { data: open, error: openErr } = await admin
    .from('broadcasts')
    .select('id')
    .eq('status', 'sending')
    .contains('audience_filter', { type: 'csv' })

  if (openErr || !Array.isArray(open)) {
    console.error(
      '[broadcast-worker] failed to list sending broadcasts:',
      openErr?.message ?? 'invalid response',
    )
    result.skippedOnError += 1
    return result
  }

  for (const b of open) {
    const { data: pendingRows, error: pendingErr } = await admin
      .from('broadcast_recipients')
      .select('id')
      .eq('broadcast_id', b.id)
      .eq('status', 'pending')
      .limit(1)

    if (pendingErr || !Array.isArray(pendingRows)) {
      console.error(
        `[broadcast-worker] pending check failed for broadcast ${b.id}; refusing to close:`,
        pendingErr?.message ?? 'invalid response',
      )
      result.skippedOnError += 1
      continue
    }

    if (pendingRows.length > 0) {
      result.skippedStillPending += 1
      continue
    }

    const { data: sentRows, error: sentErr } = await admin
      .from('broadcast_recipients')
      .select('id')
      .eq('broadcast_id', b.id)
      .in('status', ['sent', 'delivered', 'read', 'replied'])
      .limit(1)

    if (sentErr || !Array.isArray(sentRows)) {
      console.error(
        `[broadcast-worker] sent check failed for broadcast ${b.id}; refusing to close:`,
        sentErr?.message ?? 'invalid response',
      )
      result.skippedOnError += 1
      continue
    }

    const finalStatus = sentRows.length > 0 ? 'sent' : 'failed'
    const { error: updateErr } = await admin
      .from('broadcasts')
      .update({
        status: finalStatus,
        updated_at: new Date().toISOString(),
      })
      .eq('id', b.id)
      .eq('status', 'sending')

    if (updateErr) {
      console.error(
        `[broadcast-worker] failed to mark broadcast ${b.id} as ${finalStatus}:`,
        updateErr.message,
      )
      result.skippedOnError += 1
      continue
    }

    result.closed += 1
  }

  return result
}
