import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { decrypt } from '@/lib/whatsapp/encryption'
import { submitMessageTemplate } from '@/lib/whatsapp/meta-api'
import {
  formatChannelName,
  listAccountWhatsAppConfigs,
  type ResolvedWhatsAppConfig,
} from '@/lib/whatsapp/resolve-config'
import {
  normalizeTemplatePayload,
  resolveWhatsAppUrlButtonsForMeta,
  validateTemplatePayload,
  type TemplatePayload,
} from '@/lib/whatsapp/template-validators'
import { buildMetaTemplatePayload } from '@/lib/whatsapp/template-components'
import { ensureImageHeaderHandle } from '@/lib/whatsapp/template-header-handle'
import { normalizeStatus } from '@/lib/whatsapp/template-status-normalize'

function buildTemplateRow(
  accountId: string,
  userId: string,
  whatsappConfigId: string | null,
  payload: TemplatePayload,
  extras: {
    status: 'DRAFT' | string
    metaTemplateId: string | null
    submissionError: string | null
  },
) {
  return {
    account_id: accountId,
    user_id: userId,
    whatsapp_config_id: whatsappConfigId,
    name: payload.name,
    category: payload.category,
    language: payload.language,
    header_type: payload.header_type ?? null,
    header_content: payload.header_content ?? null,
    header_media_url: payload.header_media_url ?? null,
    header_handle: payload.header_handle ?? null,
    body_text: payload.body_text,
    footer_text: payload.footer_text ?? null,
    buttons: payload.buttons ?? null,
    sample_values: payload.sample_values ?? null,
    status: extras.status,
    meta_template_id: extras.metaTemplateId,
    submission_error: extras.submissionError,
    rejection_reason: null,
    last_submitted_at: new Date().toISOString(),
  }
}

/**
 * Channel-scoped upsert: matches by (account_id, whatsapp_config_id, name, language)
 * so two different BMs/WABAs in the same CRM can submit the same template name cleanly.
 */
async function upsertTemplateRow(
  supabase: SupabaseClient,
  row: ReturnType<typeof buildTemplateRow>,
) {
  let query = supabase
    .from('message_templates')
    .select('id')
    .eq('account_id', row.account_id)
    .eq('name', row.name)
    .eq('language', row.language)

  if (row.whatsapp_config_id) {
    query = query.eq('whatsapp_config_id', row.whatsapp_config_id)
  } else {
    query = query.is('whatsapp_config_id', null)
  }

  const { data: existing } = await query.maybeSingle()

  if (existing?.id) {
    return supabase
      .from('message_templates')
      .update(row)
      .eq('id', existing.id)
      .select()
      .single()
  }

  return supabase
    .from('message_templates')
    .insert(row)
    .select()
    .single()
}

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

    const { data: profile } = await supabase
      .from('profiles')
      .select('account_id')
      .eq('user_id', user.id)
      .maybeSingle()
    const accountId = profile?.account_id as string | undefined
    if (!accountId) {
      return NextResponse.json(
        { error: 'Your profile is not linked to an account.' },
        { status: 403 },
      )
    }

    let rawBody: TemplatePayload & {
      whatsapp_config_id?: string | null
      whatsapp_config_ids?: string[]
    }
    try {
      rawBody = await request.json()
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
    }

    const { whatsapp_config_id, whatsapp_config_ids, ...payload } = rawBody

    if (payload.category === 'Authentication') {
      return NextResponse.json(
        {
          error:
            'AUTHENTICATION templates are not yet supported here — create them in Meta WhatsApp Manager and use "Sync from Meta".',
        },
        { status: 400 },
      )
    }

    try {
      const fwdHost = request.headers.get('x-forwarded-host')
      const fwdProto = request.headers.get('x-forwarded-proto') || 'https'
      const requestOrigin = fwdHost
        ? `${fwdProto}://${fwdHost}`
        : new URL(request.url).origin
      normalizeTemplatePayload(payload)
      await resolveWhatsAppUrlButtonsForMeta(payload, requestOrigin)
      validateTemplatePayload(payload)
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Validation failed.' },
        { status: 400 },
      )
    }

    const dryRun =
      process.env.WHATSAPP_TEMPLATES_DRY_RUN === 'true' ||
      process.env.WHATSAPP_TEMPLATES_DRY_RUN === '1'

    const allConfigs = await listAccountWhatsAppConfigs(supabase, accountId)

    // Determine target channels (supports 1 or multiple selected numbers/BMs)
    const requestedIds = Array.isArray(whatsapp_config_ids) && whatsapp_config_ids.length > 0
      ? Array.from(new Set(whatsapp_config_ids.filter(Boolean)))
      : whatsapp_config_id
        ? [whatsapp_config_id]
        : []

    let targetConfigs: ResolvedWhatsAppConfig[] = []
    if (requestedIds.length > 0) {
      targetConfigs = requestedIds
        .map((id) => allConfigs.find((c) => c.id === id))
        .filter((c): c is ResolvedWhatsAppConfig => Boolean(c))
      if (targetConfigs.length === 0 && !dryRun) {
        return NextResponse.json(
          { error: 'O número/BM selecionado não foi encontrado nesta conta.' },
          { status: 400 },
        )
      }
    } else if (allConfigs.length > 0) {
      targetConfigs = [allConfigs[0]]
    } else if (!dryRun) {
      return NextResponse.json(
        {
          error:
            'WhatsApp not configured. Connect your WhatsApp Business account in Settings first.',
        },
        { status: 400 },
      )
    }

    // Dry-run fallback when no config exists
    if (dryRun && targetConfigs.length === 0) {
      const metaTemplateId = `dry-run-${crypto.randomUUID()}`
      const { data: row, error: upsertErr } = await upsertTemplateRow(
        supabase,
        buildTemplateRow(accountId, user.id, null, payload, {
          status: 'PENDING',
          metaTemplateId,
          submissionError: null,
        }),
      )
      if (upsertErr) {
        return NextResponse.json({ error: upsertErr.message }, { status: 500 })
      }
      return NextResponse.json({ success: true, template: row, dry_run: true })
    }

    const results: Array<{
      config_id: string
      channel_label: string
      success: boolean
      template?: unknown
      error?: string
    }> = []

    for (const config of targetConfigs) {
      const channelLabel = formatChannelName(config)
      const perChannelPayload: TemplatePayload = {
        ...payload,
        buttons: payload.buttons ? payload.buttons.map((b) => ({ ...b })) : undefined,
        sample_values: payload.sample_values
          ? {
              body: payload.sample_values.body ? [...payload.sample_values.body] : undefined,
              header: payload.sample_values.header ? [...payload.sample_values.header] : undefined,
            }
          : undefined,
      }

      if (dryRun) {
        const metaTemplateId = `dry-run-${crypto.randomUUID()}`
        const { data: row, error: upsertErr } = await upsertTemplateRow(
          supabase,
          buildTemplateRow(accountId, user.id, config.id, perChannelPayload, {
            status: 'PENDING',
            metaTemplateId,
            submissionError: null,
          }),
        )
        results.push({
          config_id: config.id,
          channel_label: channelLabel,
          success: !upsertErr,
          template: row ?? undefined,
          error: upsertErr?.message,
        })
        continue
      }

      if (!config.waba_id) {
        results.push({
          config_id: config.id,
          channel_label: channelLabel,
          success: false,
          error: `WABA ID ausente na linha "${channelLabel}". Reconfigure em Configurações → WhatsApp.`,
        })
        continue
      }

      let accessToken: string
      try {
        accessToken = decrypt(config.access_token)
      } catch {
        results.push({
          config_id: config.id,
          channel_label: channelLabel,
          success: false,
          error: `Não foi possível descriptografar o token da linha "${channelLabel}".`,
        })
        continue
      }

      try {
        await ensureImageHeaderHandle(perChannelPayload, accessToken)
      } catch (e) {
        results.push({
          config_id: config.id,
          channel_label: channelLabel,
          success: false,
          error: e instanceof Error ? e.message : 'Header image upload failed.',
        })
        continue
      }

      const metaPayload = buildMetaTemplatePayload(perChannelPayload)
      try {
        const meta = await submitMessageTemplate({
          wabaId: config.waba_id,
          accessToken,
          payload: metaPayload,
        })
        const { data: row, error: upsertErr } = await upsertTemplateRow(
          supabase,
          buildTemplateRow(accountId, user.id, config.id, perChannelPayload, {
            status: normalizeStatus(meta.status),
            metaTemplateId: meta.id,
            submissionError: null,
          }),
        )
        if (upsertErr) {
          results.push({
            config_id: config.id,
            channel_label: channelLabel,
            success: false,
            error: `Enviado à Meta mas falhou ao salvar localmente: ${upsertErr.message}`,
          })
        } else {
          results.push({
            config_id: config.id,
            channel_label: channelLabel,
            success: true,
            template: row,
          })
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Meta submit failed.'
        await upsertTemplateRow(
          supabase,
          buildTemplateRow(accountId, user.id, config.id, perChannelPayload, {
            status: 'DRAFT',
            metaTemplateId: null,
            submissionError: message,
          }),
        )
        results.push({
          config_id: config.id,
          channel_label: channelLabel,
          success: false,
          error: /\b429\b/.test(message)
            ? 'Limite da Meta atingido (100 criações/hora). Tente mais tarde.'
            : message,
        })
      }
    }

    const succeeded = results.filter((r) => r.success)
    const failed = results.filter((r) => !r.success)

    if (succeeded.length === 0) {
      const firstErr = failed[0]?.error || 'Falha ao enviar template para a Meta.'
      const isRateLimit = /100 cria|429/i.test(firstErr)
      return NextResponse.json(
        { error: firstErr, results },
        { status: isRateLimit ? 429 : 502 },
      )
    }

    return NextResponse.json({
      success: failed.length === 0,
      partial: failed.length > 0 && succeeded.length > 0,
      template: succeeded[0].template,
      results,
      dry_run: dryRun,
    })
  } catch (error) {
    console.error('Error submitting template:', error)
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : 'Failed to submit template.',
      },
      { status: 500 },
    )
  }
}
