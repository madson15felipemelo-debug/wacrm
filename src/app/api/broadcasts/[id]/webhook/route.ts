import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { canSendMessages, isAccountRole, type AccountRole } from '@/lib/auth/roles'
import { pushBroadcastBatchToWebhook } from '@/lib/webhooks/broadcast-analytics'

export const maxDuration = 60

async function resolveContext(
  supabase: Awaited<ReturnType<typeof createClient>>,
  userId: string,
): Promise<{ accountId: string; role: AccountRole | null } | null> {
  const { data, error } = await supabase
    .from('profiles')
    .select('account_id, account_role')
    .eq('user_id', userId)
    .maybeSingle()
  if (error || !data?.account_id) return null
  return {
    accountId: data.account_id as string,
    role: isAccountRole(data.account_role) ? data.account_role : null,
  }
}

/**
 * PATCH /api/broadcasts/[id]/webhook
 * Selectively binds or unbinds ONE specific broadcast to ONE webhook endpoint.
 * Setting `webhook_endpoint_id: null` stops real-time sharing for this broadcast.
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: broadcastId } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx || !ctx.role || !canSendMessages(ctx.role)) {
      return NextResponse.json({ error: 'Permissão negada.' }, { status: 403 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      webhook_endpoint_id?: string | null
    }

    const endpointId =
      typeof body.webhook_endpoint_id === 'string' && body.webhook_endpoint_id.trim()
        ? body.webhook_endpoint_id.trim()
        : null

    const admin = supabaseAdmin()
    if (endpointId) {
      const { data: ep } = await admin
        .from('webhook_endpoints')
        .select('id')
        .eq('id', endpointId)
        .eq('account_id', ctx.accountId)
        .maybeSingle()
      if (!ep) {
        return NextResponse.json(
          { error: 'Webhook selecionado não encontrado nesta conta.' },
          { status: 404 },
        )
      }
    }

    const { error: updErr } = await admin
      .from('broadcasts')
      .update({ webhook_endpoint_id: endpointId })
      .eq('id', broadcastId)
      .eq('account_id', ctx.accountId)

    if (updErr) {
      if (/webhook_endpoint_id/i.test(updErr.message)) {
        return NextResponse.json(
          {
            error:
              'Aplique primeiro a migration 049_broadcast_webhooks.sql no Supabase para ativar o vínculo por disparo.',
          },
          { status: 400 },
        )
      }
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }

    return NextResponse.json({ success: true, webhook_endpoint_id: endpointId })
  } catch (err) {
    console.error('[broadcasts/[id]/webhook PATCH] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/broadcasts/[id]/webhook
 * Manually pushes ALL analytical rows of THIS specific broadcast to ONE chosen webhook.
 * Useful for sending historical broadcasts (e.g. today's already-sent campaign) or re-syncing.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id: broadcastId } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx || !ctx.role || !canSendMessages(ctx.role)) {
      return NextResponse.json({ error: 'Permissão negada.' }, { status: 403 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      webhook_endpoint_id?: string | null
    }

    const admin = supabaseAdmin()
    let targetEndpointId =
      typeof body.webhook_endpoint_id === 'string' && body.webhook_endpoint_id.trim()
        ? body.webhook_endpoint_id.trim()
        : null

    if (!targetEndpointId) {
      const { data: b } = await admin
        .from('broadcasts')
        .select('webhook_endpoint_id')
        .eq('id', broadcastId)
        .eq('account_id', ctx.accountId)
        .maybeSingle()
      targetEndpointId = (b?.webhook_endpoint_id as string | null) ?? null
    }

    if (!targetEndpointId) {
      return NextResponse.json(
        { error: 'Selecione qual webhook deve receber os dados deste disparo.' },
        { status: 400 },
      )
    }

    const { data: ep, error: epErr } = await admin
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('id', targetEndpointId)
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (epErr || !ep) {
      return NextResponse.json(
        { error: 'Webhook não encontrado nesta conta.' },
        { status: 404 },
      )
    }

    const summary = await pushBroadcastBatchToWebhook(admin, {
      accountId: ctx.accountId,
      broadcastId,
      endpoint: ep as { id: string; url: string; secret: string },
    })

    return NextResponse.json({
      success: summary.failed === 0 && summary.total > 0,
      ...summary,
    })
  } catch (err) {
    console.error('[broadcasts/[id]/webhook POST] error:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Internal server error' },
      { status: 500 },
    )
  }
}
