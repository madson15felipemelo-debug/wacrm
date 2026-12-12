import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createClient as createAdminClient } from '@supabase/supabase-js'
import {
  registerPhoneNumber,
  subscribeWabaToApp,
  verifyPhoneNumber,
} from '@/lib/whatsapp/meta-api'
import { encrypt, decrypt } from '@/lib/whatsapp/encryption'
import {
  formatChannelName,
  listAccountWhatsAppConfigs,
  resolveWhatsAppConfig,
  type ResolvedWhatsAppConfig,
  type WhatsAppChannelSummary,
} from '@/lib/whatsapp/resolve-config'
import {
  canDeleteWhatsAppChannel,
  canEditSettings,
  isAccountRole,
  type AccountRole,
} from '@/lib/auth/roles'

const MASKED_TOKEN = '••••••••••••••••'

async function resolveAccountContext(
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

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let _adminClient: any = null
function supabaseAdmin() {
  if (!_adminClient) {
    _adminClient = createAdminClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!
    )
  }
  return _adminClient
}

function toChannelSummary(row: ResolvedWhatsAppConfig): WhatsAppChannelSummary {
  return {
    id: row.id,
    phone_number_id: row.phone_number_id,
    waba_id: row.waba_id ?? null,
    label: row.label ?? null,
    bm_name: row.bm_name ?? null,
    display_phone: row.display_phone ?? null,
    is_primary: Boolean(row.is_primary),
    status: row.status === 'connected' ? 'connected' : 'disconnected',
    registered_at: row.registered_at ?? null,
    subscribed_apps_at: row.subscribed_apps_at ?? null,
    last_registration_error: row.last_registration_error ?? null,
  }
}

/**
 * GET /api/whatsapp/config
 *
 * Supports:
 *  - `?list=true` → fast list of all channels connected to this account (no Meta ping)
 *  - `?config_id=<uuid>` → verify a specific channel against Meta
 *  - default (no params) → verifies primary channel AND returns `channels` list
 */
export async function GET(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveAccountContext(supabase, user.id)
    if (!ctx) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_account',
          message: 'Your profile is not linked to an account.',
          channels: [],
        },
        { status: 200 },
      )
    }
    const { accountId } = ctx

    const { searchParams } = new URL(request.url)
    const listOnly = searchParams.get('list') === 'true'
    const configId = searchParams.get('config_id')

    const allConfigs = await listAccountWhatsAppConfigs(supabase, accountId)
    const channels = allConfigs.map(toChannelSummary)

    if (listOnly) {
      return NextResponse.json({ channels }, { status: 200 })
    }

    const target = configId
      ? allConfigs.find((c) => c.id === configId) ?? null
      : allConfigs[0] ?? null

    if (!target) {
      return NextResponse.json(
        {
          connected: false,
          reason: 'no_config',
          message:
            'No WhatsApp configuration saved yet. Fill in the form and click Save Configuration.',
          channels,
        },
        { status: 200 }
      )
    }

    let accessToken: string
    try {
      accessToken = decrypt(target.access_token)
    } catch (err) {
      console.error('[whatsapp/config GET] Token decryption failed:', err)
      return NextResponse.json(
        {
          connected: false,
          reason: 'token_corrupted',
          needs_reset: true,
          channel: toChannelSummary(target),
          channels,
          message:
            'The stored access token cannot be decrypted with the current ENCRYPTION_KEY. Re-enter the token to repair.',
        },
        { status: 200 }
      )
    }

    try {
      const phoneInfo = await verifyPhoneNumber({
        phoneNumberId: target.phone_number_id,
        accessToken,
      })

      // Opportunistically backfill display_phone if missing
      const displayPhone =
        (phoneInfo as { display_phone_number?: string } | null)?.display_phone_number ?? null
      if (displayPhone && !target.display_phone) {
        void supabase
          .from('whatsapp_config')
          .update({ display_phone: displayPhone })
          .eq('id', target.id)
          .eq('account_id', accountId)
      }

      return NextResponse.json({
        connected: true,
        phone_info: phoneInfo,
        channel: toChannelSummary({
          ...target,
          display_phone: target.display_phone || displayPhone,
        }),
        channels,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('[whatsapp/config GET] Meta API verification failed:', message)
      return NextResponse.json(
        {
          connected: false,
          reason: 'meta_api_error',
          message: `Meta API rejected the credentials: ${message}`,
          channel: toChannelSummary(target),
          channels,
        },
        { status: 200 }
      )
    }
  } catch (error) {
    console.error('Error in WhatsApp config GET:', error)
    return NextResponse.json(
      { connected: false, reason: 'unknown', message: 'Internal server error' },
      { status: 500 }
    )
  }
}

/**
 * POST /api/whatsapp/config
 *
 * Creates a new WhatsApp channel or updates an existing one (`id` or matching `phone_number_id`).
 * Verifies credentials with Meta first, runs /register + /subscribed_apps, then encrypts and stores.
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

    const ctx = await resolveAccountContext(supabase, user.id)
    if (!ctx) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }
    if (!ctx.role || !canEditSettings(ctx.role)) {
      return NextResponse.json(
        {
          error:
            'Apenas administradores ou o proprietário da conta podem configurar números do WhatsApp.',
        },
        { status: 403 },
      )
    }
    const { accountId } = ctx

    const body = await request.json()
    const {
      id: targetId,
      phone_number_id,
      waba_id,
      access_token: rawAccessToken,
      verify_token,
      pin,
      label,
      bm_name,
      is_primary,
    } = body as {
      id?: string
      phone_number_id?: string
      waba_id?: string
      access_token?: string
      verify_token?: string
      pin?: string
      label?: string
      bm_name?: string
      is_primary?: boolean
    }

    if (!phone_number_id) {
      return NextResponse.json(
        { error: 'phone_number_id is required' },
        { status: 400 }
      )
    }

    if (pin !== undefined && pin !== null && pin !== '') {
      if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
        return NextResponse.json(
          { error: 'PIN must be exactly 6 digits.' },
          { status: 400 }
        )
      }
    }

    // Reject if ANOTHER account has already claimed this phone_number_id.
    const { data: claimed, error: claimedError } = await supabaseAdmin()
      .from('whatsapp_config')
      .select('account_id')
      .eq('phone_number_id', phone_number_id)
      .neq('account_id', accountId)
      .maybeSingle()

    if (claimedError) {
      console.error('Error checking phone_number_id ownership:', claimedError)
      return NextResponse.json(
        { error: 'Failed to validate configuration' },
        { status: 500 }
      )
    }

    if (claimed) {
      return NextResponse.json(
        {
          error:
            'This WhatsApp phone number is already linked to another account on this instance.',
        },
        { status: 409 }
      )
    }

    const existingConfigs = await listAccountWhatsAppConfigs(supabase, accountId)
    const existing = targetId
      ? existingConfigs.find((c) => c.id === targetId) ?? null
      : existingConfigs.find((c) => c.phone_number_id === phone_number_id) ?? null

    // Allow editing label/bm/waba/pin without forcing re-entry of access_token
    let accessToken = (rawAccessToken || '').trim()
    let reuseEncryptedToken: string | null = null
    if ((!accessToken || accessToken === MASKED_TOKEN) && existing?.access_token) {
      try {
        accessToken = decrypt(existing.access_token)
        reuseEncryptedToken = existing.access_token
      } catch {
        return NextResponse.json(
          { error: 'Saved access token could not be decrypted. Please enter a new Access Token.' },
          { status: 400 }
        )
      }
    }

    if (!accessToken || accessToken === MASKED_TOKEN) {
      return NextResponse.json(
        { error: 'access_token and phone_number_id are required' },
        { status: 400 }
      )
    }

    // Verify credentials with Meta BEFORE saving
    let phoneInfo
    try {
      phoneInfo = await verifyPhoneNumber({
        phoneNumberId: phone_number_id,
        accessToken,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown Meta API error'
      console.error('Meta API verification failed during save:', message)
      return NextResponse.json(
        { error: `Meta API error: ${message}` },
        { status: 400 }
      )
    }

    // Encrypt sensitive tokens before storing
    let encryptedAccessToken: string
    let encryptedVerifyToken: string | null
    try {
      encryptedAccessToken = reuseEncryptedToken ?? encrypt(accessToken)
      encryptedVerifyToken = verify_token
        ? encrypt(verify_token)
        : existing?.verify_token ?? null
    } catch (err) {
      console.error('Encryption failed:', err)
      return NextResponse.json(
        {
          error:
            'Failed to encrypt token. Check that ENCRYPTION_KEY is a valid 64-character hex string in your environment variables.',
        },
        { status: 500 }
      )
    }

    const sameNumber =
      existing?.phone_number_id === phone_number_id &&
      existing?.registered_at != null

    let registeredAt: string | null = existing?.registered_at ?? null
    let registrationError: string | null = null
    let registrationSkipped = false

    const needsRegistration = !sameNumber || (typeof pin === 'string' && pin.length > 0)
    if (needsRegistration) {
      if (!pin) {
        registrationSkipped = true
      } else {
        try {
          await registerPhoneNumber({
            phoneNumberId: phone_number_id,
            accessToken,
            pin,
          })
          registeredAt = new Date().toISOString()
        } catch (err) {
          registrationError =
            err instanceof Error ? err.message : 'Unknown Meta API error'
          console.error('Phone number /register failed:', registrationError)
        }
      }
    }

    let subscribedAppsAt: string | null = existing?.subscribed_apps_at ?? null
    if (waba_id) {
      try {
        await subscribeWabaToApp({
          wabaId: waba_id,
          accessToken,
        })
        subscribedAppsAt = new Date().toISOString()
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.warn('WABA subscribed_apps failed (non-fatal):', message)
      }
    }

    const metaDisplayPhone =
      (phoneInfo as { display_phone_number?: string } | null)?.display_phone_number ?? null
    const metaVerifiedName =
      (phoneInfo as { verified_name?: string } | null)?.verified_name ?? null

    const cleanLabel =
      (label || '').trim() ||
      existing?.label ||
      metaVerifiedName ||
      metaDisplayPhone ||
      'Linha WhatsApp'

    const cleanBmName =
      bm_name !== undefined ? (bm_name || '').trim() || null : existing?.bm_name ?? null

    // Determine primary status
    const shouldBePrimary =
      existingConfigs.length === 0 ||
      Boolean(is_primary) ||
      (existing?.is_primary === true && is_primary !== false)

    if (shouldBePrimary && existingConfigs.length > 0) {
      await supabase
        .from('whatsapp_config')
        .update({ is_primary: false })
        .eq('account_id', accountId)
        .neq('id', existing?.id ?? '00000000-0000-0000-0000-000000000000')
    }

    const baseRow = {
      phone_number_id,
      waba_id: waba_id || null,
      label: cleanLabel,
      bm_name: cleanBmName,
      display_phone: metaDisplayPhone || existing?.display_phone || null,
      is_primary: shouldBePrimary,
      access_token: encryptedAccessToken,
      verify_token: encryptedVerifyToken,
      status: registrationError ? 'disconnected' : 'connected',
      connected_at: registrationError ? null : new Date().toISOString(),
      registered_at: registrationError ? null : registeredAt,
      subscribed_apps_at: subscribedAppsAt ?? null,
      last_registration_error: registrationError,
      updated_at: new Date().toISOString(),
    }

    let savedRow: ResolvedWhatsAppConfig | null = null

    if (existing) {
      const { data: updated, error: updateError } = await supabase
        .from('whatsapp_config')
        .update(baseRow)
        .eq('id', existing.id)
        .eq('account_id', accountId)
        .select('*')
        .single()

      if (updateError) {
        console.error('Error updating whatsapp_config:', updateError)
        return NextResponse.json(
          { error: 'Failed to update configuration' },
          { status: 500 }
        )
      }
      savedRow = updated as ResolvedWhatsAppConfig
    } else {
      const { data: inserted, error: insertError } = await supabase
        .from('whatsapp_config')
        .insert({
          account_id: accountId,
          user_id: user.id,
          ...baseRow,
        })
        .select('*')
        .single()

      if (insertError) {
        console.error('Error inserting whatsapp_config:', insertError)
        return NextResponse.json(
          {
            error:
              insertError.code === '23505'
                ? 'Execute a migration 048 no Supabase para habilitar múltiplos números na mesma conta.'
                : 'Failed to save configuration',
          },
          { status: 500 }
        )
      }
      savedRow = inserted as ResolvedWhatsAppConfig
    }

    const updatedChannels = (await listAccountWhatsAppConfigs(supabase, accountId)).map(
      toChannelSummary
    )

    if (registrationError) {
      return NextResponse.json({
        success: false,
        saved: true,
        registered: false,
        registration_error: registrationError,
        phone_info: phoneInfo,
        channel: savedRow ? toChannelSummary(savedRow) : null,
        channels: updatedChannels,
      })
    }

    return NextResponse.json({
      success: true,
      saved: true,
      registered: registeredAt != null,
      registration_skipped: registrationSkipped,
      phone_info: phoneInfo,
      channel: savedRow ? toChannelSummary(savedRow) : null,
      channels: updatedChannels,
    })
  } catch (error) {
    console.error('Error in WhatsApp config POST:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * PATCH /api/whatsapp/config
 *
 * Lightweight metadata update (set primary channel, rename label/BM) without touching tokens.
 */
export async function PATCH(request: Request) {
  try {
    const supabase = await createClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveAccountContext(supabase, user.id)
    if (!ctx) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 }
      )
    }
    if (!ctx.role || !canEditSettings(ctx.role)) {
      return NextResponse.json(
        {
          error:
            'Apenas administradores ou o proprietário da conta podem alterar linhas do WhatsApp.',
        },
        { status: 403 }
      )
    }
    const { accountId } = ctx

    const body = (await request.json()) as {
      id?: string
      is_primary?: boolean
      label?: string
      bm_name?: string | null
    }

    if (!body.id) {
      return NextResponse.json({ error: 'id is required' }, { status: 400 })
    }

    const existing = await resolveWhatsAppConfig(supabase, {
      accountId,
      configId: body.id,
    })
    if (!existing || existing.id !== body.id) {
      return NextResponse.json({ error: 'Channel not found' }, { status: 404 })
    }

    if (body.is_primary === true) {
      await supabase
        .from('whatsapp_config')
        .update({ is_primary: false })
        .eq('account_id', accountId)
        .neq('id', body.id)
    }

    const patch: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    }
    if (body.is_primary === true) patch.is_primary = true
    if (typeof body.label === 'string' && body.label.trim()) {
      patch.label = body.label.trim()
    }
    if (body.bm_name !== undefined) {
      patch.bm_name = body.bm_name ? body.bm_name.trim() : null
    }

    const { error: updErr } = await supabase
      .from('whatsapp_config')
      .update(patch)
      .eq('id', body.id)
      .eq('account_id', accountId)

    if (updErr) {
      console.error('Error patching whatsapp_config:', updErr)
      return NextResponse.json({ error: 'Failed to update channel' }, { status: 500 })
    }

    const channels = (await listAccountWhatsAppConfigs(supabase, accountId)).map(
      toChannelSummary
    )
    return NextResponse.json({ success: true, channels })
  } catch (error) {
    console.error('Error in WhatsApp config PATCH:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

/**
 * DELETE /api/whatsapp/config?config_id=<uuid>
 *
 * Removes a specific WhatsApp channel (or primary row when config_id is omitted).
 * Promotes the next remaining channel to primary if the deleted one was primary.
 */
export async function DELETE(request: Request) {
  try {
    const supabase = await createClient()

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const ctx = await resolveAccountContext(supabase, user.id)
    if (!ctx) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }
    if (!ctx.role || !canDeleteWhatsAppChannel(ctx.role)) {
      return NextResponse.json(
        {
          error:
            'Permissão negada: apenas o proprietário (Owner) da conta pode remover um número ou BM do CRM.',
        },
        { status: 403 },
      )
    }
    const { accountId } = ctx

    const { searchParams } = new URL(request.url)
    const configId = searchParams.get('config_id')
    if (!configId) {
      return NextResponse.json(
        { error: 'Informe o identificador da linha (config_id) para remover.' },
        { status: 400 },
      )
    }

    const body = (await request.json().catch(() => ({}))) as {
      confirm_text?: string
      acknowledged?: boolean
    }

    const allConfigs = await listAccountWhatsAppConfigs(supabase, accountId)
    const target = allConfigs.find((c) => c.id === configId)

    if (!target) {
      return NextResponse.json(
        { error: 'Linha não encontrada.' },
        { status: 404 },
      )
    }

    const expectedLabel = formatChannelName(target).trim().toLowerCase()
    const typedConfirmation =
      typeof body.confirm_text === 'string' ? body.confirm_text.trim().toLowerCase() : ''

    const matchesExpected =
      typedConfirmation.length > 0 &&
      (typedConfirmation === expectedLabel ||
        typedConfirmation === target.phone_number_id.trim().toLowerCase())

    if (body.acknowledged !== true || !matchesExpected) {
      return NextResponse.json(
        {
          error: `Confirmação obrigatória inválida. Marque a caixa de ciência e digite exatamente "${formatChannelName(target)}" para remover esta linha/BM.`,
        },
        { status: 400 },
      )
    }

    const { error: deleteError } = await supabase
      .from('whatsapp_config')
      .delete()
      .eq('id', target.id)
      .eq('account_id', accountId)

    if (deleteError) {
      console.error('Error deleting whatsapp_config:', deleteError)
      return NextResponse.json(
        { error: 'Failed to delete configuration' },
        { status: 500 }
      )
    }

    // If deleted channel was primary, promote the next available channel
    if (target.is_primary) {
      const remaining = allConfigs.filter((c) => c.id !== target.id)
      if (remaining.length > 0) {
        await supabase
          .from('whatsapp_config')
          .update({ is_primary: true })
          .eq('id', remaining[0].id)
          .eq('account_id', accountId)
      }
    }

    const channels = (await listAccountWhatsAppConfigs(supabase, accountId)).map(
      toChannelSummary
    )

    return NextResponse.json({ success: true, channels })
  } catch (error) {
    console.error('Error in WhatsApp config DELETE:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
