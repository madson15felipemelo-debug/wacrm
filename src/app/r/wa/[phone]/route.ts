import { NextResponse } from 'next/server'

/**
 * Public redirect route (`/r/wa/[phone]`) used when a WhatsApp Message Template
 * has a URL button pointing to a `wa.me/<phone>` or `api.whatsapp.com` link.
 *
 * Meta rejects direct `wa.me` / `whatsapp.com` URLs inside template URL buttons
 * with error_subcode 2388081 ("Os botões não podem conter links diretos para o WhatsApp").
 * Routing the URL button through `/r/wa/<phone>` on our own domain satisfies Meta's
 * template validator while still opening `https://wa.me/<phone>` in 1 tap.
 */
const WHATSAPP_PREVIEW_BOT_RE = /WhatsApp/i
const META_VALIDATOR_BOT_RE = /facebookexternalhit|Facebot/i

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
  const text = reqUrl.searchParams.get('text')
  const target = new URL(`https://wa.me/${cleanPhone}`)
  if (text) {
    target.searchParams.set('text', text)
  }

  const res = NextResponse.redirect(target.toString(), 302)
  res.headers.set('Cache-Control', 'no-store, max-age=0')
  return res
}
