/**
 * Pure validators for message templates, run BEFORE the Meta submit
 * call so a misconfigured template fails at save time (with a specific
 * field-level error) rather than at the Meta API boundary (where the
 * error is a generic 400 + opaque rejection_reason hours later).
 *
 * Every validator throws `Error(message)` — callers catch and surface
 * to the UI. Caps follow Meta's published limits for the Cloud API
 * template surface (v21.0):
 *   https://developers.facebook.com/docs/whatsapp/business-management-api/message-templates
 *
 * Per-element button validation lives here rather than as a JSONB CHECK
 * because Postgres CHECK constraints can't contain subqueries, and
 * generic CHECK violations don't give users an actionable error
 * ("button #3 has no `text`" beats "constraint violated").
 */

import type {
  MessageTemplate,
  TemplateButton,
  TemplateSampleValues,
} from '@/types';

export const TEMPLATE_LIMITS = {
  bodyMaxLength: 1024,
  footerMaxLength: 60,
  headerTextMaxLength: 60,
  buttonTextMaxLength: 25,
  maxButtonsTotal: 10,
  maxUrlButtons: 2,
  maxPhoneButtons: 1,
  maxCopyCodeButtons: 1,
  /** Meta: lowercase a-z, digits, underscore. Up to 512 chars. */
  nameRegex: /^[a-z0-9_]{1,512}$/,
} as const;

export interface TemplatePayload {
  name: string;
  category: MessageTemplate['category'];
  language: string;
  header_type?: MessageTemplate['header_type'];
  header_content?: string;
  header_media_url?: string;
  header_handle?: string;
  body_text: string;
  footer_text?: string;
  buttons?: TemplateButton[];
  sample_values?: TemplateSampleValues;
}

export function validateTemplateName(name: string): void {
  if (!name) throw new Error('Template name is required.');
  if (!TEMPLATE_LIMITS.nameRegex.test(name)) {
    throw new Error(
      'Template name must use only lowercase letters, digits, and underscores (1-512 chars).',
    );
  }
}

/**
 * Extract sorted, deduplicated {{N}} indices from a string. Returns
 * `[1, 2, 4]` for `"Hi {{1}} {{2}}, item {{4}}"`.
 */
export function extractVariableIndices(text: string): number[] {
  const matches = text.matchAll(/\{\{(\d+)\}\}/g);
  const set = new Set<number>();
  for (const m of matches) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 1) set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/**
 * Meta requires contiguous, 1-indexed variables. `{{1}} {{3}}` is
 * invalid — it must be `{{1}} {{2}}`.
 */
function assertContiguous(indices: number[], where: string): void {
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] !== i + 1) {
      throw new Error(
        `${where} variables must be contiguous starting at {{1}} — found ${indices
          .map((n) => `{{${n}}}`)
          .join(', ')}.`,
      );
    }
  }
}

export function validateBody(bodyText: string): number[] {
  if (!bodyText.trim()) throw new Error('Body text is required.');
  if (bodyText.length > TEMPLATE_LIMITS.bodyMaxLength) {
    throw new Error(
      `Body text exceeds ${TEMPLATE_LIMITS.bodyMaxLength} chars (got ${bodyText.length}).`,
    );
  }
  const indices = extractVariableIndices(bodyText);
  assertContiguous(indices, 'Body');
  return indices;
}

export function validateFooter(footerText: string | undefined): void {
  if (!footerText) return;
  if (footerText.length > TEMPLATE_LIMITS.footerMaxLength) {
    throw new Error(
      `Footer text exceeds ${TEMPLATE_LIMITS.footerMaxLength} chars (got ${footerText.length}).`,
    );
  }
  if (extractVariableIndices(footerText).length > 0) {
    throw new Error('Footer text cannot contain {{N}} variables (Meta rule).');
  }
}

export interface HeaderValidationResult {
  /** number of {{N}} placeholders in a TEXT header — 0 or 1. */
  variableCount: number;
}

export function validateHeader(
  payload: Pick<
    TemplatePayload,
    'header_type' | 'header_content' | 'header_media_url' | 'header_handle'
  >,
): HeaderValidationResult {
  const { header_type, header_content, header_media_url, header_handle } = payload;
  if (!header_type) return { variableCount: 0 };

  if (header_type === 'text') {
    if (!header_content || !header_content.trim()) {
      throw new Error('Text header requires header_content.');
    }
    if (header_content.length > TEMPLATE_LIMITS.headerTextMaxLength) {
      throw new Error(
        `Header text exceeds ${TEMPLATE_LIMITS.headerTextMaxLength} chars (got ${header_content.length}).`,
      );
    }
    const indices = extractVariableIndices(header_content);
    if (indices.length > 1) {
      throw new Error(
        `Text header supports at most one variable — found ${indices.length} (Meta rule).`,
      );
    }
    if (indices.length === 1 && indices[0] !== 1) {
      throw new Error('Text header variable must be {{1}} (Meta rule).');
    }
    return { variableCount: indices.length };
  }

  // image / video / document need either a public URL or a Resumable
  // Upload handle. Either one — Meta accepts both example forms.
  if (!header_media_url && !header_handle) {
    throw new Error(
      `${header_type} header requires either a public sample URL (header_media_url) or a Resumable Upload handle (header_handle).`,
    );
  }
  if (header_media_url) {
    try {
      const u = new URL(header_media_url);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') {
        throw new Error('header_media_url must use http(s) scheme.');
      }
    } catch {
      throw new Error('header_media_url must be a valid URL.');
    }
  }
  return { variableCount: 0 };
}

function countButtonsByType(
  buttons: TemplateButton[],
): Record<TemplateButton['type'], number> {
  const counts: Record<TemplateButton['type'], number> = {
    QUICK_REPLY: 0,
    URL: 0,
    PHONE_NUMBER: 0,
    COPY_CODE: 0,
  };
  for (const b of buttons) counts[b.type]++;
  return counts;
}

export function validateButtons(buttons: TemplateButton[] | undefined): void {
  if (!buttons || buttons.length === 0) return;
  if (buttons.length > TEMPLATE_LIMITS.maxButtonsTotal) {
    throw new Error(
      `Templates can have at most ${TEMPLATE_LIMITS.maxButtonsTotal} buttons (got ${buttons.length}).`,
    );
  }

  const counts = countButtonsByType(buttons);
  if (counts.URL > TEMPLATE_LIMITS.maxUrlButtons) {
    throw new Error(
      `At most ${TEMPLATE_LIMITS.maxUrlButtons} URL buttons allowed (got ${counts.URL}).`,
    );
  }
  if (counts.PHONE_NUMBER > TEMPLATE_LIMITS.maxPhoneButtons) {
    throw new Error(
      `At most ${TEMPLATE_LIMITS.maxPhoneButtons} PHONE_NUMBER button allowed (got ${counts.PHONE_NUMBER}).`,
    );
  }
  if (counts.COPY_CODE > TEMPLATE_LIMITS.maxCopyCodeButtons) {
    throw new Error(
      `At most ${TEMPLATE_LIMITS.maxCopyCodeButtons} COPY_CODE button allowed (got ${counts.COPY_CODE}).`,
    );
  }

  // Meta rule: QUICK_REPLY buttons must be contiguous — they can't be
  // interleaved with CTA buttons. Easiest check: walk the array; once
  // we leave the QUICK_REPLY block, we must not see another.
  let sawNonQR = false;
  for (const b of buttons) {
    if (b.type === 'QUICK_REPLY') {
      if (sawNonQR) {
        throw new Error(
          'QUICK_REPLY buttons cannot be interleaved with URL / PHONE_NUMBER / COPY_CODE buttons — group them at the start.',
        );
      }
    } else {
      sawNonQR = true;
    }
  }

  for (let i = 0; i < buttons.length; i++) {
    const b = buttons[i];
    if (!b.text?.trim()) {
      throw new Error(`Button #${i + 1} (${b.type}) is missing text.`);
    }
    if (b.text.length > TEMPLATE_LIMITS.buttonTextMaxLength) {
      throw new Error(
        `Button #${i + 1} text exceeds ${TEMPLATE_LIMITS.buttonTextMaxLength} chars.`,
      );
    }
    switch (b.type) {
      case 'URL': {
        if (!b.url?.trim()) {
          throw new Error(`URL button #${i + 1} is missing url.`);
        }
        try {
          new URL(b.url);
        } catch {
          throw new Error(`URL button #${i + 1} has an invalid url.`);
        }
        const urlVars = extractVariableIndices(b.url);
        if (urlVars.length > 1) {
          throw new Error(
            `URL button #${i + 1} can have at most one variable (Meta rule).`,
          );
        }
        if (urlVars.length === 1) {
          if (urlVars[0] !== 1) {
            throw new Error(
              `URL button #${i + 1} variable must be {{1}} (Meta rule).`,
            );
          }
          if (!b.example?.trim()) {
            throw new Error(
              `URL button #${i + 1} uses {{1}} — Meta requires an example value.`,
            );
          }
        }
        break;
      }
      case 'PHONE_NUMBER':
        if (!b.phone_number?.trim()) {
          throw new Error(
            `PHONE_NUMBER button #${i + 1} is missing phone_number.`,
          );
        }
        break;
      case 'COPY_CODE':
        if (!b.example?.trim()) {
          throw new Error(
            `COPY_CODE button #${i + 1} is missing example value.`,
          );
        }
        break;
    }
  }
}

/**
 * Sample values must be supplied 1:1 with the variables in the body
 * (and header, if it has one). Meta uses these for human review.
 */
export function validateSampleValues(
  payload: TemplatePayload,
  bodyVarCount: number,
  headerVarCount: number,
): void {
  const samples = payload.sample_values ?? {};
  const body = samples.body ?? [];
  const header = samples.header ?? [];

  if (body.length !== bodyVarCount) {
    throw new Error(
      `Body has ${bodyVarCount} variable(s) — supply exactly ${bodyVarCount} sample value(s) (got ${body.length}).`,
    );
  }
  if (header.length !== headerVarCount) {
    throw new Error(
      `Header has ${headerVarCount} variable(s) — supply exactly ${headerVarCount} sample value(s) (got ${header.length}).`,
    );
  }
  for (let i = 0; i < body.length; i++) {
    if (!body[i] || !body[i].trim()) {
      throw new Error(`Body sample value #${i + 1} is empty.`);
    }
  }
  for (let i = 0; i < header.length; i++) {
    if (!header[i] || !header[i].trim()) {
      throw new Error(`Header sample value #${i + 1} is empty.`);
    }
  }
}

function inferSampleForPlaceholder(rawToken: string, index1Based: number): string {
  const clean = rawToken.trim().toLowerCase();
  if (/nome|name|cliente|devedor|lead/.test(clean)) return 'João Silva';
  if (/cpf|cnpj|doc/.test(clean)) return '123.456.789-00';
  if (/valor|saldo|parcela|divida|dívida/.test(clean)) return 'R$ 450,00';
  if (/credor|empresa|loja/.test(clean)) return 'Z-ON';
  if (/contrato|acordo|protocolo/.test(clean)) return 'CTR-90812';
  if (/data|vencimento|prazo/.test(clean)) return '25/11/2026';
  return index1Based === 1 ? 'João Silva' : `Exemplo ${index1Based}`;
}

/**
 * Normalizes common user conveniences in-place before strict Meta validation:
 * 1. Converts named variables like `{{NOME}}`, `{{CPF}}` to sequential `{{1}}`, `{{2}}`
 *    and populates default `sample_values` if omitted.
 * 2. Auto-prepends `https://` to URL buttons when scheme is missing (e.g. `wa.me/...`).
 * 3. Automatically groups `QUICK_REPLY` buttons ahead of `URL` / `PHONE_NUMBER` / `COPY_CODE`
 *    buttons so Meta never rejects mixed button order.
 */
export function normalizeTemplatePayload(
  payload: TemplatePayload,
): TemplatePayload {
  // 1. Convert named variables in body_text (e.g. {{NOME}}, {{CPF}}, or stray single-brace {nome})
  //    to sequential {{1}}, {{2}} so Meta never rejects with INVALID_FORMAT.
  if (typeof payload.body_text === 'string' && payload.body_text.includes('{')) {
    const existingNumeric = extractVariableIndices(payload.body_text);
    let nextIdx = existingNumeric.length > 0 ? Math.max(...existingNumeric) + 1 : 1;
    const namedMap = new Map<string, number>();
    const inferredByIndex = new Map<number, string>();

    payload.body_text = payload.body_text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_full, inner: string) => {
      const token = String(inner || '').trim();
      if (/^\d+$/.test(token)) {
        const n = Number(token);
        if (!inferredByIndex.has(n)) {
          inferredByIndex.set(n, inferSampleForPlaceholder(token, n));
        }
        return `{{${n}}}`;
      }
      const key = token.toLowerCase();
      let assigned = namedMap.get(key);
      if (!assigned) {
        assigned = nextIdx++;
        namedMap.set(key, assigned);
        inferredByIndex.set(assigned, inferSampleForPlaceholder(token, assigned));
      }
      return `{{${assigned}}}`;
    });

    // Also catch stray single-brace placeholders like `{nome}` (outside `{{...}}`)
    // that Meta immediately rejects with INVALID_FORMAT.
    payload.body_text = payload.body_text.replace(
      /(?<!\{)\{\s*([a-zA-ZÀ-ÿ_][a-zA-ZÀ-ÿ0-9_\s-]{0,30})\s*\}(?!\})/g,
      (_full, inner: string) => {
        const token = String(inner || '').trim();
        const key = token.toLowerCase();
        // If `{{1}}` is already used (e.g. "Olá, {{1}}!") and user wrote `{nome}` later,
        // reuse `{{1}}` so the same recipient name fills both spots.
        if (/^(nome|name|cliente|primeiro_nome)$/.test(key) && existingNumeric.includes(1)) {
          return '{{1}}';
        }
        let assigned = namedMap.get(key);
        if (!assigned) {
          assigned = nextIdx++;
          namedMap.set(key, assigned);
          inferredByIndex.set(assigned, inferSampleForPlaceholder(token, assigned));
        }
        return `{{${assigned}}}`;
      },
    );

    const finalIndices = extractVariableIndices(payload.body_text);
    if (finalIndices.length > 0) {
      const existingSamples = payload.sample_values?.body ?? [];
      const filledSamples = finalIndices.map((idx, i) => {
        const current = existingSamples[i]?.trim();
        return current || inferredByIndex.get(idx) || inferSampleForPlaceholder('', idx);
      });
      payload.sample_values = {
        ...(payload.sample_values ?? {}),
        body: filledSamples,
      };
    }
  }

  // 2. Convert named variable in text header if present
  if (
    payload.header_type === 'text' &&
    typeof payload.header_content === 'string' &&
    payload.header_content.includes('{{')
  ) {
    let headerToken = '';
    payload.header_content = payload.header_content.replace(
      /\{\{\s*([^}]+?)\s*\}\}/g,
      (_full, inner: string) => {
        const token = String(inner || '').trim();
        if (!headerToken) headerToken = token;
        return '{{1}}';
      },
    );
    const hIndices = extractVariableIndices(payload.header_content);
    if (hIndices.length > 0) {
      const existingHeaderSamples = payload.sample_values?.header ?? [];
      const current = existingHeaderSamples[0]?.trim();
      payload.sample_values = {
        ...(payload.sample_values ?? {}),
        header: [current || inferSampleForPlaceholder(headerToken, 1)],
      };
    }
  }

  // 3. Normalize buttons: auto-prepend https:// only when scheme is missing,
  // preserve the exact URL provided by the user, and group QUICK_REPLY first.
  if (Array.isArray(payload.buttons) && payload.buttons.length > 0) {
    const normalizedButtons = payload.buttons.map((b) => {
      if (b.type === 'URL' && typeof b.url === 'string') {
        const trimmedUrl = b.url.trim();
        const withScheme =
          trimmedUrl && !/^https?:\/\//i.test(trimmedUrl)
            ? `https://${trimmedUrl}`
            : trimmedUrl;
        return { ...b, url: withScheme };
      }
      return b;
    });

    const quickReplies = normalizedButtons.filter((b) => b.type === 'QUICK_REPLY');
    const ctaButtons = normalizedButtons.filter((b) => b.type !== 'QUICK_REPLY');
    payload.buttons = [...quickReplies, ...ctaButtons];
  }

  return payload;
}

/**
 * Extracts target phone digits + optional prefilled message from a direct
 * WhatsApp link (`wa.me/...`, `api.whatsapp.com/send?...`, `whatsapp.com/...`).
 * Returns `null` for any other URL so non-WhatsApp URLs are NEVER altered.
 */
export function parseDirectWhatsAppUrl(
  rawUrl: string,
): { phone: string; text: string | null } | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const withScheme = !/^https?:\/\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(withScheme);
    const host = parsed.hostname.toLowerCase();
    if (host === 'wa.me' || host === 'www.wa.me') {
      const phone = parsed.pathname.replace(/\D/g, '');
      if (!phone) return null;
      return { phone, text: parsed.searchParams.get('text') };
    }
    if (
      host === 'api.whatsapp.com' ||
      host === 'whatsapp.com' ||
      host === 'www.whatsapp.com'
    ) {
      const phone = (parsed.searchParams.get('phone') || parsed.pathname).replace(/\D/g, '');
      if (!phone) return null;
      return { phone, text: parsed.searchParams.get('text') };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves ONLY direct WhatsApp links (`wa.me`, `api.whatsapp.com`, `whatsapp.com`)
 * inside URL buttons — because Meta unconditionally rejects direct WhatsApp URLs in
 * template buttons (error_subcode 2388081: "Os botões não podem conter links diretos
 * para o WhatsApp"). All other URLs are preserved 100% untouched.
 *
 * Strategy:
 * 1. Prefer our own CRM domain redirect (`https://<crm-domain>/r/wa/<phone>?text=...`)
 *    and live-probe it to confirm it publicly returns 301/302 -> `https://wa.me/...`
 *    (no Vercel SSO, no 404, no external shortener needed).
 * 2. Only if the CRM domain itself is not publicly reachable (e.g. localhost or
 *    Vercel Deployment Protection returning 401/403), fall back to a public 301
 *    redirect via TinyURL so submission still succeeds and opens WhatsApp directly.
 */
export async function resolveWhatsAppUrlButtonsForMeta(
  payload: TemplatePayload,
  requestOrigin?: string,
): Promise<void> {
  if (!Array.isArray(payload.buttons) || payload.buttons.length === 0) return;

  const candidateOrigins = [
    requestOrigin,
    process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : undefined,
    process.env.NEXT_PUBLIC_SITE_URL,
  ]
    .filter((o): o is string => Boolean(o && o.trim()))
    .map((o) => o.trim().replace(/\/$/, ''))
    .filter((o) => /^https:\/\/(?!localhost|127\.0\.0\.1|crm\.example\.com)/i.test(o));

  const uniqueOrigins = Array.from(new Set(candidateOrigins));

  payload.buttons = await Promise.all(
    payload.buttons.map(async (b) => {
      if (b.type !== 'URL' || typeof b.url !== 'string') return b;
      const waTarget = parseDirectWhatsAppUrl(b.url);
      if (!waTarget) return b; // Preserve all non-WhatsApp URLs untouched!

      const query = waTarget.text ? `?text=${encodeURIComponent(waTarget.text)}` : '';

      // 1. Try our own CRM domain's `/r/wa/[phone]` redirect and verify it's publicly reachable.
      //    Appends `&r={{1}}` (or `?r={{1}}`) at the very end so Meta approves a dynamic
      //    URL button and each broadcast recipient gets individual click tracking automatically.
      for (const origin of uniqueOrigins) {
        const probeUrl = `${origin}/r/wa/${waTarget.phone}${query}`;
        try {
          const probe = await fetch(probeUrl, {
            method: 'GET',
            redirect: 'manual',
            signal: AbortSignal.timeout(4000),
          });
          const loc = probe.headers.get('location') || '';
          if (
            (probe.status === 301 || probe.status === 302 || probe.status === 307 || probe.status === 308) &&
            loc.startsWith('https://wa.me/')
          ) {
            const sep = query ? '&' : '?';
            const trackedUrl = `${probeUrl}${sep}r={{1}}`;
            const sampleUrl = `${probeUrl}${sep}r=00000000-0000-0000-0000-000000000000`;
            return { ...b, url: trackedUrl, example: sampleUrl };
          }
        } catch {
          // Try next origin or fallback
        }
      }

      // 2. Fallback: public 301 redirect via TinyURL (only if own domain is not publicly reachable)
      const targetWaUrl = `https://wa.me/${waTarget.phone}${query}`;
      try {
        const res = await fetch(
          `https://tinyurl.com/api-create.php?url=${encodeURIComponent(targetWaUrl)}`,
          { signal: AbortSignal.timeout(5000) },
        );
        if (res.ok) {
          const shortUrl = (await res.text()).trim();
          if (/^https:\/\/tinyurl\.com\//i.test(shortUrl)) {
            return { ...b, url: shortUrl };
          }
        }
      } catch {
        // Keep original URL if everything fails (Meta will return its descriptive error)
      }
      return b;
    }),
  );
}

/**
 * Run every validator. Throws on the first failure with a specific,
 * field-level message. Returns the variable counts so callers can
 * reuse them when building the Meta components payload.
 */
export function validateTemplatePayload(payload: TemplatePayload): {
  bodyVarCount: number;
  headerVarCount: number;
} {
  normalizeTemplatePayload(payload);
  validateTemplateName(payload.name);
  if (!payload.language?.trim()) {
    throw new Error('Language is required.');
  }
  const bodyVars = validateBody(payload.body_text);
  validateFooter(payload.footer_text);
  const headerResult = validateHeader(payload);
  validateButtons(payload.buttons);
  validateSampleValues(payload, bodyVars.length, headerResult.variableCount);
  return {
    bodyVarCount: bodyVars.length,
    headerVarCount: headerResult.variableCount,
  };
}
