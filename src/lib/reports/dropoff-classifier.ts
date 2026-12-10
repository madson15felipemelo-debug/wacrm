export type DropoffStageKey =
  | 'opt_out'
  | 'queue_wait'
  | 'operator_delay'
  | 'after_proposal'
  | 'triage_cpf'
  | 'after_first_approach'
  | 'mid_negotiation'
  | 'post_broadcast_no_reply'

export type DropoffTone = 'danger' | 'warning' | 'primary' | 'info' | 'neutral'

export interface DropoffClassification {
  stageKey: DropoffStageKey
  label: string
  salesLabel: string
  tone: DropoffTone
  reasonHint: string
}

export interface DropoffClassifierInput {
  isPositiveOutcome: boolean
  isLostDeal?: boolean
  isOptedOut?: boolean
  convStatus?: string | null
  hasAgentReply: boolean
  hasBotOrAiReply: boolean
  humanMsgs: number
  customerMsgs: number
  hasCpf: boolean
  lastSender: 'customer' | 'agent' | 'bot' | 'ai' | null
  lastOutboundText?: string | null
  lastCustomerText?: string | null
  idleMinutes: number
  /** Minimum inactivity in minutes before an open non-opt-out chat is treated as stopped. Default: 15. */
  minIdleMinutes?: number
}

const OPT_OUT_OR_REFUSAL_RE =
  /\b(n[ãa]o conhe[çc]o|n[úu]mero errado|numero errado|engano|pare de|parar|sair|remover|tire meu n[úu]mero|n[ãa]o me mande|n[ãa]o tenho interesse|bloquear|bloqueado|procon|advogado|desconhe[çc]o)\b/i

const PROPOSAL_OR_PAYMENT_RE =
  /\b(r\$\s*\d|boleto|pix|c[óo]digo de barras|linha digit[áa]vel|proposta|parcela|parcelamento|parcelas|desconto|quita[çc][ãa]o|quitar|[àa] vista|entrada|acordo|saldo|valor|fatura|vencimento|link de pagamento|chave pix|condi[çc][õo]es|simula[çc][ãa]o)\b/i

const TRIAGE_OR_CPF_RE =
  /\b(cpf|cnpj|documento|confirmar seus dados|data de nascimento|identifica[çc][ãa]o|digite seu|informe seu|qual o seu nome|qual seu cpf)\b/i

export const DROPOFF_STAGE_META: Record<
  DropoffStageKey,
  { label: string; salesLabel: string; tone: DropoffTone; reasonHint: string }
> = {
  queue_wait: {
    label: 'Esperando na Fila (Sem Retorno)',
    salesLabel: 'Esperando na Fila (Sem Retorno)',
    tone: 'danger',
    reasonHint: 'Cliente respondeu e nenhum operador assumiu a tempo',
  },
  operator_delay: {
    label: 'Aguardando Operador (Demora)',
    salesLabel: 'Aguardando Consultor (Demora)',
    tone: 'warning',
    reasonHint: 'Cliente respondeu durante o atendimento e aguarda retorno da equipe',
  },
  after_proposal: {
    label: 'Após Proposta / Valores / Boleto',
    salesLabel: 'Após Proposta / Valores / Condições',
    tone: 'primary',
    reasonHint: 'Parou logo após receber oferta, valores, boleto ou link de pagamento',
  },
  triage_cpf: {
    label: 'Na Triagem / Pedido de CPF',
    salesLabel: 'Na Qualificação / Triagem Inicial',
    tone: 'warning',
    reasonHint: 'Parou ao ser solicitado CPF, dados cadastrais ou triagem do robô',
  },
  after_first_approach: {
    label: 'Após 1ª Abordagem do Operador',
    salesLabel: 'Após 1ª Abordagem do Consultor',
    tone: 'info',
    reasonHint: 'Operador iniciou o contato e o cliente não deu sequência',
  },
  mid_negotiation: {
    label: 'No Meio da Negociação (Esfriou)',
    salesLabel: 'No Meio da Negociação (Esfriou)',
    tone: 'neutral',
    reasonHint: 'Houve troca de mensagens e o cliente parou de responder',
  },
  opt_out: {
    label: 'Opt-out / Recusa / Nº Terceiro',
    salesLabel: 'Opt-out / Recusa / Sem Interesse',
    tone: 'danger',
    reasonHint: 'Solicitou bloqueio, recusou contato ou número de terceiro',
  },
  post_broadcast_no_reply: {
    label: 'Pós-Disparo (Sem Resposta Inicial)',
    salesLabel: 'Pós-Disparo (Sem Resposta Inicial)',
    tone: 'neutral',
    reasonHint: 'Mensagem inicial enviada sem nenhuma resposta do contato',
  },
}

/**
 * Classifies WHERE a debtor/lead stopped responding.
 * Returns `null` when the conversation already converted (won deal / scheduled promise)
 * or is still actively exchanging messages (< minIdleMinutes).
 */
export function classifyDropoff(
  input: DropoffClassifierInput
): DropoffClassification | null {
  if (input.isPositiveOutcome) return null

  const minIdle = input.minIdleMinutes ?? 15
  const isClosed = input.convStatus === 'closed'
  const lastCustomer = (input.lastCustomerText || '').trim()
  const lastOutbound = (input.lastOutboundText || '').trim()

  const detectedOptOut =
    Boolean(input.isOptedOut) ||
    Boolean(input.isLostDeal) ||
    (lastCustomer.length > 0 && OPT_OUT_OR_REFUSAL_RE.test(lastCustomer))

  // Still actively chatting right now
  if (!detectedOptOut && !isClosed && input.idleMinutes < minIdle) {
    return null
  }

  let stageKey: DropoffStageKey

  if (detectedOptOut) {
    stageKey = 'opt_out'
  } else if (input.lastSender === 'customer') {
    if (!input.hasAgentReply) {
      stageKey = 'queue_wait'
    } else {
      stageKey = 'operator_delay'
    }
  } else if (input.customerMsgs === 0) {
    if (lastOutbound && PROPOSAL_OR_PAYMENT_RE.test(lastOutbound)) {
      stageKey = 'after_proposal'
    } else if (lastOutbound && TRIAGE_OR_CPF_RE.test(lastOutbound)) {
      stageKey = 'triage_cpf'
    } else {
      stageKey = 'post_broadcast_no_reply'
    }
  } else if (lastOutbound && PROPOSAL_OR_PAYMENT_RE.test(lastOutbound)) {
    stageKey = 'after_proposal'
  } else if (
    (lastOutbound && TRIAGE_OR_CPF_RE.test(lastOutbound)) ||
    (!input.hasAgentReply && (input.hasBotOrAiReply || !input.hasCpf))
  ) {
    stageKey = 'triage_cpf'
  } else if (input.hasAgentReply && input.humanMsgs <= 2 && input.customerMsgs <= 1) {
    stageKey = 'after_first_approach'
  } else {
    stageKey = 'mid_negotiation'
  }

  const meta = DROPOFF_STAGE_META[stageKey]
  return {
    stageKey,
    label: meta.label,
    salesLabel: meta.salesLabel,
    tone: meta.tone,
    reasonHint: meta.reasonHint,
  }
}

export interface RescueWindowStatus {
  isOpen: boolean
  label: string
  tone: 'success' | 'warning' | 'danger' | 'neutral'
  remainingMinutes: number
}

export function evaluateRescueWindow24h(
  lastCustomerTs: number | null,
  nowMs: number = Date.now()
): RescueWindowStatus {
  if (!lastCustomerTs) {
    return {
      isOpen: false,
      label: 'Sem janela 24h (Template)',
      tone: 'neutral',
      remainingMinutes: 0,
    }
  }

  const windowEndMs = lastCustomerTs + 24 * 60 * 60 * 1000
  const remainingMs = windowEndMs - nowMs
  if (remainingMs <= 0) {
    return {
      isOpen: false,
      label: 'Janela Encerrada (Template)',
      tone: 'danger',
      remainingMinutes: 0,
    }
  }

  const remainingMin = Math.max(1, Math.floor(remainingMs / 60000))
  const hours = Math.floor(remainingMin / 60)
  const mins = remainingMin % 60
  const compact = hours > 0 ? (mins > 0 ? `${hours}h ${mins}m` : `${hours}h`) : `${mins}m`

  if (remainingMin <= 120) {
    return {
      isOpen: true,
      label: `Urgente · fecha em ${compact}`,
      tone: 'warning',
      remainingMinutes: remainingMin,
    }
  }

  return {
    isOpen: true,
    label: `Resgate Grátis (${compact})`,
    tone: 'success',
    remainingMinutes: remainingMin,
  }
}
