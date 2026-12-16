import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { canEditSettings, isAccountRole, type AccountRole } from '@/lib/auth/roles'
import { normalizeEvents } from '@/lib/webhooks/events'
import {
  WEBHOOK_MANAGEMENT_COLUMNS,
  WEBHOOK_PUBLIC_COLUMNS,
  normalizeWebhookUrl,
  serializeWebhookEndpoint,
} from '@/lib/webhooks/endpoints'
import { deliverToSpecificEndpoint } from '@/lib/webhooks/deliver'
import { buildSampleBroadcastAnalyticalData } from '@/lib/webhooks/broadcast-analytics'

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
 * PATCH /api/account/webhooks/[id]
 * Updates name, url, events, broadcast_scope, or is_active (resets failure_count when re-enabled).
 */
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx || !ctx.role || !canEditSettings(ctx.role)) {
      return NextResponse.json({ error: 'Permissão negada.' }, { status: 403 })
    }

    const body = (await request.json().catch(() => ({}))) as {
      name?: string
      url?: string
      events?: unknown
      broadcast_scope?: string
      is_active?: boolean
    }

    const patch: Record<string, unknown> = {}
    if (typeof body.name === 'string') {
      patch.name = body.name.trim().slice(0, 120) || null
    }
    if (body.url !== undefined) {
      const cleanUrl = normalizeWebhookUrl(body.url)
      if (!cleanUrl) {
        return NextResponse.json(
          { error: 'Informe uma URL HTTPS válida.' },
          { status: 400 },
        )
      }
      patch.url = cleanUrl
    }
    if (body.events !== undefined) {
      const events = normalizeEvents(body.events)
      if (!events) {
        return NextResponse.json(
          { error: 'Selecione pelo menos um evento válido.' },
          { status: 400 },
        )
      }
      patch.events = events
    }
    if (body.broadcast_scope === 'all' || body.broadcast_scope === 'selected') {
      patch.broadcast_scope = body.broadcast_scope
    }
    if (typeof body.is_active === 'boolean') {
      patch.is_active = body.is_active
      if (body.is_active) patch.failure_count = 0
    }

    if (Object.keys(patch).length === 0) {
      return NextResponse.json({ error: 'Nenhuma alteração enviada.' }, { status: 400 })
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: { data: any; error: { message: string } | null } = await supabase
      .from('webhook_endpoints')
      .update(patch)
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .select(WEBHOOK_MANAGEMENT_COLUMNS)
      .maybeSingle()

    if (res.error && /name|broadcast_scope/i.test(res.error.message)) {
      const fallbackPatch = { ...patch }
      delete fallbackPatch.name
      delete fallbackPatch.broadcast_scope
      res = await supabase
        .from('webhook_endpoints')
        .update(fallbackPatch)
        .eq('id', id)
        .eq('account_id', ctx.accountId)
        .select(WEBHOOK_PUBLIC_COLUMNS)
        .maybeSingle()
    }

    if (res.error) {
      return NextResponse.json({ error: res.error.message }, { status: 500 })
    }
    if (!res.data) {
      return NextResponse.json({ error: 'Webhook não encontrado.' }, { status: 404 })
    }

    return NextResponse.json({
      webhook: serializeWebhookEndpoint(
        res.data as unknown as Record<string, unknown>,
      ),
    })
  } catch (err) {
    console.error('[account/webhooks PATCH] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/account/webhooks/[id]
 */
export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx || !ctx.role || !canEditSettings(ctx.role)) {
      return NextResponse.json({ error: 'Permissão negada.' }, { status: 403 })
    }

    const { error } = await supabase
      .from('webhook_endpoints')
      .delete()
      .eq('id', id)
      .eq('account_id', ctx.accountId)

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[account/webhooks DELETE] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/account/webhooks/[id]
 * Sends a single realistic test payload (`broadcast.analytical_snapshot`)
 * to verify connectivity & HTTP 2xx response from the target endpoint (e.g. Acroe).
 */
export async function POST(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await context.params
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx || !ctx.role || !canEditSettings(ctx.role)) {
      return NextResponse.json({ error: 'Permissão negada.' }, { status: 403 })
    }

    const admin = supabaseAdmin()
    const { data: ep, error: fetchErr } = await admin
      .from('webhook_endpoints')
      .select('id, url, secret')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .maybeSingle()

    if (fetchErr || !ep) {
      return NextResponse.json({ error: 'Webhook não encontrado.' }, { status: 404 })
    }

    const result = await deliverToSpecificEndpoint(
      admin,
      ep as { id: string; url: string; secret: string },
      ctx.accountId,
      'broadcast.analytical_snapshot',
      buildSampleBroadcastAnalyticalData(),
      { recordMetrics: true },
    )

    return NextResponse.json({
      success: result.ok,
      statusCode: result.statusCode,
      responsePreview: result.responsePreview,
      error: result.error,
    })
  } catch (err) {
    console.error('[account/webhooks TEST POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
