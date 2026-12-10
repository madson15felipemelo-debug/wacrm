import { describe, it, expect } from 'vitest'
import { classifyDropoff, evaluateRescueWindow24h } from './dropoff-classifier'

describe('classifyDropoff', () => {
  it('returns null for positive outcomes (won deals or scheduled promises)', () => {
    const res = classifyDropoff({
      isPositiveOutcome: true,
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 5,
      customerMsgs: 4,
      hasCpf: true,
      lastSender: 'agent',
      lastOutboundText: 'Segue seu boleto R$ 350',
      idleMinutes: 120,
    })
    expect(res).toBeNull()
  })

  it('returns null when open conversation was active less than 15 min ago', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 1,
      customerMsgs: 1,
      hasCpf: true,
      lastSender: 'agent',
      lastOutboundText: 'Olá, como posso ajudar?',
      idleMinutes: 5,
    })
    expect(res).toBeNull()
  })

  it('detects opt-out / refusal / wrong number with highest priority', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 1,
      customerMsgs: 1,
      hasCpf: false,
      lastSender: 'customer',
      lastCustomerText: 'Número errado, não conheço essa pessoa',
      idleMinutes: 2,
    })
    expect(res?.stageKey).toBe('opt_out')
  })

  it('detects queue wait when customer replied and no human answered', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: false,
      hasBotOrAiReply: false,
      humanMsgs: 0,
      customerMsgs: 2,
      hasCpf: false,
      lastSender: 'customer',
      lastCustomerText: 'Quero negociar minha dívida',
      idleMinutes: 45,
    })
    expect(res?.stageKey).toBe('queue_wait')
  })

  it('detects operator delay when customer replied after human started handling', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 2,
      customerMsgs: 3,
      hasCpf: true,
      lastSender: 'customer',
      lastCustomerText: 'Consegue parcelar em 4x?',
      idleMinutes: 60,
    })
    expect(res?.stageKey).toBe('operator_delay')
  })

  it('detects drop-off right after proposal / values / boleto / PIX', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 3,
      customerMsgs: 2,
      hasCpf: true,
      lastSender: 'agent',
      lastOutboundText: 'Conseguimos 70% de desconto à vista por R$ 480,00 via PIX.',
      lastCustomerText: 'Qual o valor?',
      idleMinutes: 90,
    })
    expect(res?.stageKey).toBe('after_proposal')
  })

  it('detects drop-off during CPF / triage stage', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: false,
      hasBotOrAiReply: true,
      humanMsgs: 0,
      customerMsgs: 1,
      hasCpf: false,
      lastSender: 'bot',
      lastOutboundText: 'Para consultar seu contrato, por favor informe seu CPF.',
      lastCustomerText: 'Oi',
      idleMinutes: 30,
    })
    expect(res?.stageKey).toBe('triage_cpf')
  })

  it('detects drop-off after first human approach', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 1,
      customerMsgs: 1,
      hasCpf: true,
      lastSender: 'agent',
      lastOutboundText: 'Olá Maria, sou o João da central, tudo bem?',
      lastCustomerText: 'Olá',
      idleMinutes: 40,
    })
    expect(res?.stageKey).toBe('after_first_approach')
  })

  it('detects mid-negotiation cool-down after multiple turns', () => {
    const res = classifyDropoff({
      isPositiveOutcome: false,
      convStatus: 'open',
      hasAgentReply: true,
      hasBotOrAiReply: false,
      humanMsgs: 5,
      customerMsgs: 4,
      hasCpf: true,
      lastSender: 'agent',
      lastOutboundText: 'Posso confirmar para sexta-feira então?',
      lastCustomerText: 'Vou verificar aqui',
      idleMinutes: 180,
    })
    expect(res?.stageKey).toBe('mid_negotiation')
  })
})

describe('evaluateRescueWindow24h', () => {
  const now = new Date('2026-12-09T18:00:00Z').getTime()

  it('marks open window with >2h left as success', () => {
    const lastInbound = now - 6 * 3600 * 1000 // 18h left
    const res = evaluateRescueWindow24h(lastInbound, now)
    expect(res.isOpen).toBe(true)
    expect(res.tone).toBe('success')
    expect(res.label).toContain('18h')
  })

  it('marks open window with <=2h left as urgent warning', () => {
    const lastInbound = now - 23 * 3600 * 1000 // 1h left
    const res = evaluateRescueWindow24h(lastInbound, now)
    expect(res.isOpen).toBe(true)
    expect(res.tone).toBe('warning')
    expect(res.label).toContain('Urgente')
  })

  it('marks expired window as danger', () => {
    const lastInbound = now - 26 * 3600 * 1000
    const res = evaluateRescueWindow24h(lastInbound, now)
    expect(res.isOpen).toBe(false)
    expect(res.tone).toBe('danger')
  })
})
