import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limit'
import { fieldMatchKey, parseAudienceCsv } from '@/lib/broadcasts/csv-audience'
import { findOptedOutPhones, OPT_OUT_ERROR } from '@/lib/contacts/opt-out'
import { brazilMobileVariants } from '@/lib/whatsapp/phone-utils'
import { extractVariableIndices } from '@/lib/whatsapp/template-validators'
import { resolveWhatsAppConfig } from '@/lib/whatsapp/resolve-config'

export const maxDuration = 120

/** Largest audience a single CSV broadcast can carry. */
const MAX_CSV_RECIPIENTS = 5000
const LOOKUP_CHUNK = 500
const CONTACT_INSERT_CHUNK = 500
const CUSTOM_VALUE_CHUNK = 500
const RECIPIENT_INSERT_CHUNK = 1000
const DB_CONCURRENCY = 4
const NAME_UPDATE_CONCURRENCY = 20

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return
  let idx = 0
  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (idx < items.length) {
        const current = items[idx++]
        await worker(current)
      }
    },
  )
  await Promise.all(runners)
}

/**
 * POST /api/broadcasts/csv
 *
 * Creates a queued broadcast from a CSV the browser already uploaded to
 * the private `audience-imports` bucket. Nothing is sent here: every
 * recipient is stored `pending` with its template variables, and the
 * `/api/broadcasts/worker` cron drains the queue in batches.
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

    const limit = checkRateLimit(`broadcast:${user.id}`, RATE_LIMITS.broadcast)
    if (!limit.success) return rateLimitResponse(limit)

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

    const body = await request.json().catch(() => null)
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const templateName =
      typeof body?.templateName === 'string' ? body.templateName : ''
    const templateLanguage =
      typeof body?.templateLanguage === 'string' && body.templateLanguage
        ? body.templateLanguage
        : 'en_US'
    const storagePath =
      typeof body?.storagePath === 'string' ? body.storagePath : ''
    const whatsappConfigId =
      typeof body?.whatsappConfigId === 'string' && body.whatsappConfigId
        ? body.whatsappConfigId
        : null
    const rawWebhookEndpointId =
      typeof body?.webhookEndpointId === 'string' && body.webhookEndpointId.trim()
        ? body.webhookEndpointId.trim()
        : null

    if (!templateName) {
      return NextResponse.json({ error: 'Escolha um modelo.' }, { status: 400 })
    }
    // The upload helper scopes every path to its account; refuse anything
    // that points at another account's folder.
    if (!storagePath.startsWith(`account-${accountId}/`)) {
      return NextResponse.json({ error: 'Arquivo inválido.' }, { status: 400 })
    }

    const admin = supabaseAdmin()

    const config = await resolveWhatsAppConfig(admin, {
      accountId,
      configId: whatsappConfigId,
      columns: 'id',
    })
    if (!config) {
      return NextResponse.json(
        { error: 'Configure a conexão com o WhatsApp antes de disparar.' },
        { status: 400 },
      )
    }

    let tplQuery = admin
      .from('message_templates')
      .select('body_text')
      .eq('account_id', accountId)
      .eq('name', templateName)
      .eq('language', templateLanguage)
    if (config.id) tplQuery = tplQuery.eq('whatsapp_config_id', config.id)
    const { data: scopedTemplate } = await tplQuery.limit(1).maybeSingle()
    let template = scopedTemplate
    if (!template) {
      const { data: fallbackTemplate } = await admin
        .from('message_templates')
        .select('body_text')
        .eq('account_id', accountId)
        .eq('name', templateName)
        .eq('language', templateLanguage)
        .limit(1)
        .maybeSingle()
      template = fallbackTemplate
    }
    if (!template) {
      return NextResponse.json(
        { error: 'Modelo não encontrado. Sincronize os modelos com a Meta.' },
        { status: 400 },
      )
    }
    const requiredVars = extractVariableIndices(template.body_text ?? '')
    const requiredCount = requiredVars.length ? Math.max(...requiredVars) : 0

    const { data: file, error: downloadError } = await admin.storage
      .from('audience-imports')
      .download(storagePath)
    if (downloadError || !file) {
      return NextResponse.json(
        { error: 'Não foi possível ler o arquivo enviado.' },
        { status: 400 },
      )
    }

    let parsed
    try {
      parsed = parseAudienceCsv(await file.text())
    } catch (err) {
      const message = err instanceof Error ? err.message : 'CSV inválido.'
      return NextResponse.json({ error: message }, { status: 400 })
    }

    if (parsed.rows.length === 0) {
      return NextResponse.json(
        { error: 'Nenhum telefone válido no CSV (use formato E.164, ex: 5547999999999).' },
        { status: 400 },
      )
    }
    if (parsed.rows.length > MAX_CSV_RECIPIENTS) {
      return NextResponse.json(
        {
          error: `Cada disparo aceita até ${MAX_CSV_RECIPIENTS} contatos. Seu arquivo tem ${parsed.rows.length}.`,
        },
        { status: 400 },
      )
    }
    if (parsed.paramColumnCount < requiredCount) {
      return NextResponse.json(
        {
          error: `O modelo usa ${requiredCount} variável(is), mas o CSV tem ${parsed.paramColumnCount} coluna(s) além de 'phone'.`,
        },
        { status: 400 },
      )
    }

    // Contacts who asked to stop receiving broadcasts are never sent to,
    // but they stay in the report as 'failed' with the reason, so the
    // operator sees why they didn't get the message.
    const optedOut = await findOptedOutPhones(
      admin,
      accountId,
      parsed.rows.map((r) => r.phone),
    )
    const rows = parsed.rows

    // Find or create one contact per phone, scoped to the account — the
    // same key the contacts index enforces, so no duplicate rows.
    const contactIdByPhone = new Map<string, string>()
    const nameByPhone = new Map(rows.map((r) => [r.phone, r.name]))
    const phones = rows.map((r) => r.phone)
    // Existing contacts with no name yet get the CSV's — a name someone
    // already typed in the CRM is never overwritten.
    const namesToFill: Array<{ id: string; name: string }> = []

    // A Brazilian mobile may already exist under the other spelling
    // (with/without the ninth digit) — e.g. created when the customer
    // replied. Reuse that contact instead of creating a twin, preferring
    // an exact match when both exist.
    const csvPhoneByVariant = new Map<string, string>()
    for (const phone of phones) {
      for (const v of brazilMobileVariants(phone)) {
        if (!csvPhoneByVariant.has(v) || v === phone) csvPhoneByVariant.set(v, phone)
      }
    }
    const variants = [...csvPhoneByVariant.keys()]
    const matched = new Map<string, { id: string; name: string | null; exact: boolean }>()

    const variantChunks: string[][] = []
    for (let i = 0; i < variants.length; i += LOOKUP_CHUNK) {
      variantChunks.push(variants.slice(i, i + LOOKUP_CHUNK))
    }
    await runWithConcurrency(variantChunks, DB_CONCURRENCY, async (chunk) => {
      const { data: existing, error } = await admin
        .from('contacts')
        .select('id, phone_normalized, name')
        .eq('account_id', accountId)
        .in('phone_normalized', chunk)
      if (error) throw error
      for (const c of existing ?? []) {
        const csvPhone = csvPhoneByVariant.get(c.phone_normalized)
        if (!csvPhone) continue
        const exact = c.phone_normalized === csvPhone
        const current = matched.get(csvPhone)
        if (!current || (exact && !current.exact)) {
          matched.set(csvPhone, { id: c.id, name: c.name, exact })
        }
      }
    })
    for (const [phone, c] of matched) {
      contactIdByPhone.set(phone, c.id)
      const csvName = nameByPhone.get(phone)
      if (!c.name?.trim() && csvName) namesToFill.push({ id: c.id, name: csvName })
    }

    for (let i = 0; i < namesToFill.length; i += NAME_UPDATE_CONCURRENCY) {
      const results = await Promise.all(
        namesToFill
          .slice(i, i + NAME_UPDATE_CONCURRENCY)
          .map(({ id, name }) =>
            admin.from('contacts').update({ name }).eq('id', id),
          ),
      )
      const failed = results.find((r) => r.error)
      if (failed?.error) throw failed.error
    }

    const missing = phones.filter((p) => !contactIdByPhone.has(p))
    const missingChunks: string[][] = []
    for (let i = 0; i < missing.length; i += CONTACT_INSERT_CHUNK) {
      missingChunks.push(missing.slice(i, i + CONTACT_INSERT_CHUNK))
    }
    await runWithConcurrency(missingChunks, DB_CONCURRENCY, async (slice) => {
      const chunk = slice.map((phone) => ({
        account_id: accountId,
        user_id: user.id,
        phone,
        name: nameByPhone.get(phone) ?? null,
      }))
      const { data: inserted, error } = await admin
        .from('contacts')
        .insert(chunk)
        .select('id, phone')
      if (!error) {
        for (const c of inserted ?? []) {
          contactIdByPhone.set(c.phone.replace(/\D/g, ''), c.id)
        }
        return
      }
      // Fast batch recovery if a concurrent insert raced with us:
      // look up whichever phones already exist in one query, then insert only the rest.
      const { data: racedRows } = await admin
        .from('contacts')
        .select('id, phone_normalized')
        .eq('account_id', accountId)
        .in('phone_normalized', slice)
      const racedMap = new Map<string, string>(
        (racedRows ?? []).map((r) => [r.phone_normalized as string, r.id as string]),
      )
      for (const [pn, cid] of racedMap) {
        contactIdByPhone.set(pn, cid)
      }
      const stillMissing = chunk.filter((row) => !racedMap.has(row.phone))
      if (stillMissing.length > 0) {
        const { data: retryInserted, error: retryErr } = await admin
          .from('contacts')
          .insert(stillMissing)
          .select('id, phone')
        if (!retryErr) {
          for (const c of retryInserted ?? []) {
            contactIdByPhone.set(c.phone.replace(/\D/g, ''), c.id)
          }
          return
        }
        // Final row-by-row safety net only for the remaining subset
        for (const row of stillMissing) {
          const { data: one } = await admin
            .from('contacts')
            .insert(row)
            .select('id, phone')
            .maybeSingle()
          if (one) {
            contactIdByPhone.set(one.phone.replace(/\D/g, ''), one.id)
          } else {
            const { data: existingOne } = await admin
              .from('contacts')
              .select('id, phone')
              .eq('account_id', accountId)
              .eq('phone_normalized', row.phone)
              .maybeSingle()
            if (existingOne) {
              contactIdByPhone.set(row.phone, existingOne.id)
            }
          }
        }
      }
    })

    // CSV columns named like a contact custom field (Contrato, Valor,
    // Vencimento…) are saved on the contact, so the agent sees them in
    // the inbox panel when the customer replies. Empty cells are skipped
    // — a blank never wipes a value already on file.
    const { data: customFields, error: cfError } = await admin
      .from('custom_fields')
      .select('id, field_name')
      .eq('account_id', accountId)
    if (cfError) throw cfError
    const fieldIdByKey = new Map(
      (customFields ?? []).map((f) => [fieldMatchKey(f.field_name as string), f.id as string]),
    )
    const cpfFallbackFieldId =
      fieldIdByKey.get('cpf') ??
      fieldIdByKey.get('cpf cnpj') ??
      fieldIdByKey.get('cpf/cnpj') ??
      fieldIdByKey.get('documento') ??
      null
    const columnFields = parsed.paramHeaders
      .map((header, col) => {
        const key = fieldMatchKey(header)
        const directId = fieldIdByKey.get(key)
        if (directId) return { col, fieldId: directId }
        if (
          cpfFallbackFieldId &&
          /^(cpf|cnpj|cpf\s*\/?\s*cnpj|documento|doc)$/i.test(key)
        ) {
          return { col, fieldId: cpfFallbackFieldId }
        }
        return { col, fieldId: undefined }
      })
      .filter((c): c is { col: number; fieldId: string } => !!c.fieldId)
    if (columnFields.length > 0) {
      const valueRows = new Map<string, { contact_id: string; custom_field_id: string; value: string }>()
      for (const row of rows) {
        const contactId = contactIdByPhone.get(row.phone)
        if (!contactId) continue
        for (const { col, fieldId } of columnFields) {
          const value = (row.params[col] ?? '').trim()
          if (!value) continue
          // Last row wins if a contact appears twice.
          valueRows.set(`${contactId}|${fieldId}`, {
            contact_id: contactId,
            custom_field_id: fieldId,
            value,
          })
        }
      }
      const list = [...valueRows.values()]
      const cfChunks: Array<typeof list> = []
      for (let i = 0; i < list.length; i += CUSTOM_VALUE_CHUNK) {
        cfChunks.push(list.slice(i, i + CUSTOM_VALUE_CHUNK))
      }
      await runWithConcurrency(cfChunks, DB_CONCURRENCY, async (chunk) => {
        const { error } = await admin
          .from('contact_custom_values')
          .upsert(chunk, { onConflict: 'contact_id,custom_field_id' })
        if (error) throw error
      })
    }

    // Both spellings of one BR mobile in the same CSV now resolve to the
    // same contact — send to it once (first row wins).
    const seenContacts = new Set<string>()
    const uniqueRows = rows.filter((row) => {
      const id = contactIdByPhone.get(row.phone)!
      if (seenContacts.has(id)) return false
      seenContacts.add(id)
      return true
    })

    let validWebhookEndpointId: string | null = null
    if (rawWebhookEndpointId) {
      const { data: epRow } = await admin
        .from('webhook_endpoints')
        .select('id')
        .eq('id', rawWebhookEndpointId)
        .eq('account_id', accountId)
        .maybeSingle()
      if (epRow?.id) {
        validWebhookEndpointId = epRow.id as string
      }
    }

    const baseBroadcastPayload = {
      account_id: accountId,
      user_id: user.id,
      whatsapp_config_id: config.id,
      name: name || `CSV broadcast (${templateName})`,
      template_name: templateName,
      template_language: templateLanguage,
      status: 'sending',
      total_recipients: uniqueRows.length,
      audience_filter: {
        type: 'csv',
        storagePath,
        invalidCount: parsed.invalidCount,
        duplicateCount: parsed.duplicateCount,
        optedOutCount: optedOut.size,
      },
    }

    const insertPayload: Record<string, unknown> = validWebhookEndpointId
      ? { ...baseBroadcastPayload, webhook_endpoint_id: validWebhookEndpointId }
      : baseBroadcastPayload

    let broadcastRes = await admin
      .from('broadcasts')
      .insert(insertPayload)
      .select('id')
      .single()

    if (
      broadcastRes.error &&
      validWebhookEndpointId &&
      /webhook_endpoint_id/i.test(broadcastRes.error.message)
    ) {
      broadcastRes = await admin
        .from('broadcasts')
        .insert(baseBroadcastPayload)
        .select('id')
        .single()
    }

    const { data: broadcast, error: broadcastError } = broadcastRes
    if (broadcastError || !broadcast) throw broadcastError ?? new Error('broadcast insert failed')

    const recipients = uniqueRows.map((row) => {
      const skip = optedOut.has(row.phone)
      return {
        broadcast_id: broadcast.id,
        contact_id: contactIdByPhone.get(row.phone)!,
        status: skip ? ('failed' as const) : ('pending' as const),
        error_message: skip ? OPT_OUT_ERROR : null,
        template_params: row.params,
      }
    })
    const recipientChunks: Array<typeof recipients> = []
    for (let i = 0; i < recipients.length; i += RECIPIENT_INSERT_CHUNK) {
      recipientChunks.push(recipients.slice(i, i + RECIPIENT_INSERT_CHUNK))
    }
    await runWithConcurrency(recipientChunks, DB_CONCURRENCY, async (chunk) => {
      const { error } = await admin
        .from('broadcast_recipients')
        .insert(chunk)
      if (error) throw error
    })

    return NextResponse.json({
      broadcastId: broadcast.id,
      total: uniqueRows.length,
      invalidCount: parsed.invalidCount,
      duplicateCount: parsed.duplicateCount,
      optedOutCount: optedOut.size,
    })
  } catch (error) {
    console.error('[broadcasts/csv] failed:', error)
    return NextResponse.json(
      { error: 'Não foi possível criar o disparo. Tente novamente.' },
      { status: 500 },
    )
  }
}
