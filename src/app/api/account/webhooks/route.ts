import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { encrypt } from '@/lib/whatsapp/encryption'
import { canEditSettings, isAccountRole, type AccountRole } from '@/lib/auth/roles'
import {
  BROADCAST_WEBHOOK_EVENTS,
  normalizeEvents,
} from '@/lib/webhooks/events'
import {
  WEBHOOK_MANAGEMENT_COLUMNS,
  WEBHOOK_PUBLIC_COLUMNS,
  generateWebhookSecret,
  normalizeWebhookUrl,
  serializeWebhookEndpoint,
  type WebhookBroadcastScope,
} from '@/lib/webhooks/endpoints'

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
 * GET /api/account/webhooks
 * Lists all outbound webhooks configured for the signed-in user's account.
 */
export async function GET() {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveContext(supabase, user.id)
    if (!ctx) {
      return NextResponse.json({ error: 'Conta não encontrada.' }, { status: 403 })
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let res: { data: any[] | null; error: { message: string } | null } = await supabase
      .from('webhook_endpoints')
      .select(WEBHOOK_MANAGEMENT_COLUMNS)
      .eq('account_id', ctx.accountId)
      .order('created_at', { ascending: false })

    if (res.error && /name|broadcast_scope/i.test(res.error.message)) {
      res = await supabase
        .from('webhook_endpoints')
        .select(WEBHOOK_PUBLIC_COLUMNS)
        .eq('account_id', ctx.accountId)
        .order('created_at', { ascending: false })
    }

    if (res.error) {
      return NextResponse.json({ error: res.error.message }, { status: 500 })
    }

    const webhooks = (res.data ?? []).map((row) =>
      serializeWebhookEndpoint(row as unknown as Record<string, unknown>),
    )
    return NextResponse.json({ webhooks })
  } catch (err) {
    console.error('[account/webhooks GET] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * POST /api/account/webhooks
 * Registers a new HTTPS webhook endpoint (admin+ only).
 * Defaults to `broadcast_scope = 'selected'` so other clients' broadcasts are never leaked.
 */
export async function POST(request: Request) {
  try {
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
      return NextResponse.json(
        { error: 'Apenas administradores ou proprietários podem cadastrar webhooks.' },
        { status: 403 },
      )
    }

    const body = (await request.json().catch(() => ({}))) as {
      name?: string
      url?: string
      events?: unknown
      broadcast_scope?: string
    }

    const cleanUrl = normalizeWebhookUrl(body.url)
    if (!cleanUrl) {
      return NextResponse.json(
        { error: 'Informe uma URL HTTPS válida (ex.: https://hooks.acroe.com.br/...).' },
        { status: 400 },
      )
    }

    const cleanName =
      typeof body.name === 'string' && body.name.trim()
        ? body.name.trim().slice(0, 120)
        : new URL(cleanUrl).hostname

    const events =
      body.events !== undefined
        ? normalizeEvents(body.events)
        : [...BROADCAST_WEBHOOK_EVENTS]

    if (!events) {
      return NextResponse.json(
        { error: 'Selecione pelo menos um evento válido para o webhook.' },
        { status: 400 },
      )
    }

    const broadcastScope: WebhookBroadcastScope =
      body.broadcast_scope === 'all' ? 'all' : 'selected'

    const plaintextSecret = generateWebhookSecret()
    const encryptedSecret = encrypt(plaintextSecret)

    const fullPayload = {
      account_id: ctx.accountId,
      created_by: user.id,
      name: cleanName,
      url: cleanUrl,
      secret: encryptedSecret,
      events,
      broadcast_scope: broadcastScope,
      is_active: true,
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let insertRes: { data: any; error: { message: string } | null } = await supabase
      .from('webhook_endpoints')
      .insert(fullPayload)
      .select(WEBHOOK_MANAGEMENT_COLUMNS)
      .single()

    if (insertRes.error && /name|broadcast_scope/i.test(insertRes.error.message)) {
      insertRes = await supabase
        .from('webhook_endpoints')
        .insert({
          account_id: ctx.accountId,
          created_by: user.id,
          url: cleanUrl,
          secret: encryptedSecret,
          events,
          is_active: true,
        })
        .select(WEBHOOK_PUBLIC_COLUMNS)
        .single()
    }

    if (insertRes.error || !insertRes.data) {
      return NextResponse.json(
        { error: insertRes.error?.message || 'Falha ao cadastrar webhook.' },
        { status: 500 },
      )
    }

    return NextResponse.json(
      {
        webhook: serializeWebhookEndpoint(
          insertRes.data as unknown as Record<string, unknown>,
        ),
        secret: plaintextSecret,
      },
      { status: 201 },
    )
  } catch (err) {
    console.error('[account/webhooks POST] error:', err)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
