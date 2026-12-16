import { NextResponse, after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { dispatchBroadcastAnalyticalEvent } from '@/lib/webhooks/broadcast-analytics'

/**
 * Public redirect route (`/r/wa/[phone]`) used when a WhatsApp Message Template
 * has a URL button pointing to a `wa.me/<phone>` or `api.whatsapp.com` link.
 *
 * Meta rejects direct `wa.me` / `whatsapp.com` URLs inside template URL buttons
 * with error_subcode 2388081 ("Os botões não podem conter links diretos para o WhatsApp").
 * Routing the URL button through `/r/wa/<phone>` on our own domain satisfies Meta's
 * template validator while still opening `https://wa.me/<phone>` in 1 tap.
 *
 * When a dynamic template appends `r=<broadcast_recipient_id>`, human clicks are
 * asynchronously recorded in `broadcast_recipients` via `after()` with zero added
 * redirect latency (link-preview bots are ignored so they never trigger false clicks).
 */
const WHATSAPP_PREVIEW_BOT_RE = /WhatsApp/i
const META_VALIDATOR_BOT_RE = /facebookexternalhit|Facebot/i
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const PREVIEW_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <title>Atendimento Oficial</title>
  <meta name="description" content="Canal oficial de atendimento via WhatsApp." />
  <meta property="og:title" content="Atendimento Oficial" />
  <meta property="og:description" content="Canal oficial de atendimento via WhatsApp." />
  <meta property="og:type" content="website" />
</head>
<body>Atendimento Oficial</body>
</html>`

async function recordRecipientClick(recipientId: string): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return

  const admin = createClient(url, key)
  try {
    const { error: rpcError } = await admin.rpc('record_broadcast_recipient_click', {
      p_recipient_id: recipientId,
    })
    if (rpcError) {
      // Fallback if migration added columns without the RPC function
      const { data: existing } = await admin
        .from('broadcast_recipients')
        .select('clicked_at, click_count')
        .eq('id', recipientId)
        .maybeSingle()

      if (existing) {
        await admin
          .from('broadcast_recipients')
          .update({
            clicked_at: existing.clicked_at ?? new Date().toISOString(),
            click_count: Number(existing.click_count ?? 0) + 1,
          })
          .eq('id', recipientId)
      }
    }

    await dispatchBroadcastAnalyticalEvent(admin, {
      recipientId,
      event: 'broadcast.clicked',
    })
  } catch {
    // Non-blocking: never break or delay the WhatsApp redirect
  }
}

export async function GET(
  request: Request,
  context: { params: Promise<{ phone: string }> },
) {
  const ua = request.headers.get('user-agent') || ''
  // Suppress the gray link-preview box inside WhatsApp chats by returning
  // 204 No Content (no <title> / og:title) to WhatsApp's preview crawler.
  if (WHATSAPP_PREVIEW_BOT_RE.test(ua)) {
    return new NextResponse(null, {
      status: 204,
      headers: {
        'Cache-Control': 'no-store, max-age=0',
      },
    })
  }
  // Keep 200 OK for Meta's template URL validator bot.
  if (META_VALIDATOR_BOT_RE.test(ua)) {
    return new NextResponse(PREVIEW_HTML, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
      },
    })
  }

  const { phone } = await context.params
  const cleanPhone = String(phone || '').replace(/\D/g, '')
  if (!cleanPhone) {
    return NextResponse.redirect('https://wa.me/', 302)
  }

  const reqUrl = new URL(request.url)
  const recipientId = reqUrl.searchParams.get('r')?.trim() ?? ''
  if (UUID_RE.test(recipientId)) {
    after(async () => {
      await recordRecipientClick(recipientId)
    })
  }

  const text = reqUrl.searchParams.get('text')
  const target = new URL(`https://wa.me/${cleanPhone}`)
  if (text) {
    target.searchParams.set('text', text)
  }

  const res = NextResponse.redirect(target.toString(), 302)
  res.headers.set('Cache-Control', 'no-store, max-age=0')
  return res
}
