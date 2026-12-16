'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Webhook,
  Plus,
  Trash2,
  Loader2,
  Send,
  ShieldCheck,
  Globe,
  Pause,
  Play,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Code2,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion';
import { useAuth } from '@/hooks/use-auth';
import {
  BROADCAST_WEBHOOK_EVENTS,
  type WebhookEvent,
} from '@/lib/webhooks/events';
import type {
  ApiWebhookEndpoint,
  WebhookBroadcastScope,
} from '@/lib/webhooks/endpoints';
import { cn } from '@/lib/utils';

const EVENT_LABELS: Record<string, string> = {
  'broadcast.sent': 'Enviado',
  'broadcast.delivered': 'Entregue',
  'broadcast.read': 'Lido',
  'broadcast.clicked': 'Clique URL',
  'broadcast.replied': 'Respondido',
  'broadcast.failed': 'Falhou',
  'broadcast.analytical_snapshot': 'Lote Manual',
  'message.received': 'Msg Recebida',
  'message.status_updated': 'Status Msg',
  'conversation.created': 'Nova Conversa',
};

const SAMPLE_JSON_PREVIEW = JSON.stringify(
  {
    id: 'delivery-uuid',
    event: 'broadcast.delivered',
    occurred_at: '2026-12-15T23:20:00.000Z',
    account_id: 'account-uuid',
    data: {
      recipient_id: 'recipient-uuid',
      broadcast_id: 'broadcast-uuid',
      batch_name: 'LUMAX_COBRANCA_1512',
      template_name: 'aviso_regularizacao',
      template_language: 'pt_BR',
      whatsapp_channel: {
        config_id: 'config-uuid',
        label: 'LUMA Facil Resultado',
        bm_name: 'LUMA CONSULTORIA',
        display_phone: '+55 47 8845-9429',
      },
      contact: {
        id: 'contact-uuid',
        name: 'Carlos Eduardo',
        phone: '5547999999999',
        cpf_cnpj: '123.456.789-00',
      },
      whatsapp_message_id: 'wamid.HBgM...',
      delivery_status: 'delivered',
      delivery_status_label: 'Entregue no Aparelho',
      sent_at: '2026-12-15T23:19:55.000Z',
      delivered_at: '2026-12-15T23:19:58.000Z',
      read_at: null,
      url_clicked: false,
      clicked_at: null,
      click_count: 0,
      replied_at: null,
      first_reply_text: null,
      error_detail: null,
    },
  },
  null,
  2,
);

function fmtDateTime(iso: string | null): string {
  if (!iso) return 'Ainda não enviado';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function WebhooksSettings() {
  const { canEditSettings } = useAuth();
  const [webhooks, setWebhooks] = useState<ApiWebhookEndpoint[]>([]);
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [scope, setScope] = useState<WebhookBroadcastScope>('selected');
  const [selectedEvents, setSelectedEvents] = useState<WebhookEvent[]>([
    ...BROADCAST_WEBHOOK_EVENTS,
  ]);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/webhooks', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.webhooks)) {
        setWebhooks(data.webhooks as ApiWebhookEndpoint[]);
      }
    } catch {
      // Non-fatal
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleEvent = (ev: WebhookEvent) => {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((x) => x !== ev) : [...prev, ev],
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim()) {
      toast.error('Informe a URL HTTPS do webhook.');
      return;
    }
    if (selectedEvents.length === 0) {
      toast.error('Selecione pelo menos um evento.');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/account/webhooks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          url: url.trim(),
          broadcast_scope: scope,
          events: selectedEvents,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Falha ao cadastrar webhook.');
        return;
      }
      toast.success('Webhook cadastrado com sucesso!');
      setCreateOpen(false);
      setName('');
      setUrl('');
      setScope('selected');
      setSelectedEvents([...BROADCAST_WEBHOOK_EVENTS]);
      await load();
    } catch {
      toast.error('Erro de rede ao cadastrar webhook.');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (wh: ApiWebhookEndpoint) => {
    setTestingId(wh.id);
    try {
      const res = await fetch(`/api/account/webhooks/${encodeURIComponent(wh.id)}`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        toast.success(
          `Teste enviado com sucesso! Servidor respondeu HTTP ${data.statusCode ?? 200}.`,
        );
        await load();
      } else {
        toast.error(
          data.error ||
            `Falha no teste${data.statusCode ? ` (HTTP ${data.statusCode})` : ''}.`,
        );
        await load();
      }
    } catch {
      toast.error('Erro ao testar webhook.');
    } finally {
      setTestingId(null);
    }
  };

  const handleToggleActive = async (wh: ApiWebhookEndpoint) => {
    setTogglingId(wh.id);
    try {
      const res = await fetch(`/api/account/webhooks/${encodeURIComponent(wh.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !wh.is_active }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Não foi possível atualizar o status.');
        return;
      }
      toast.success(wh.is_active ? 'Webhook pausado.' : 'Webhook ativado.');
      await load();
    } catch {
      toast.error('Erro ao atualizar webhook.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (wh: ApiWebhookEndpoint) => {
    const label = wh.name || wh.url;
    if (!window.confirm(`Remover o webhook "${label}"? Disparos vinculados deixarão de enviar eventos.`)) {
      return;
    }
    setDeletingId(wh.id);
    try {
      const res = await fetch(`/api/account/webhooks/${encodeURIComponent(wh.id)}`, {
        method: 'DELETE',
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        toast.error(data.error || 'Falha ao remover webhook.');
        return;
      }
      toast.success('Webhook removido.');
      setWebhooks((prev) => prev.filter((item) => item.id !== wh.id));
    } catch {
      toast.error('Erro ao remover webhook.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="mt-8 space-y-4 border-t border-border pt-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-foreground">
            <Webhook className="h-4 w-4 text-primary" />
            Webhooks de Disparos (Analítico Multi-Cliente)
          </h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Envie os dados do <strong>Analítico de Disparos</strong> (envio, entrega, leitura,
            clique, resposta e CPF) para plataformas externas como Acroe/BI — escolhendo{' '}
            <strong>apenas as campanhas que desejar</strong> para nunca misturar clientes.
          </p>
        </div>

        {canEditSettings && (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
            className="h-8 shrink-0 gap-1.5 text-xs cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Webhook
          </Button>
        )}
      </div>

      {loading ? (
        <div className="h-24 animate-pulse rounded-xl border border-border bg-card/60" />
      ) : webhooks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/50 p-6 text-center">
          <Webhook className="mx-auto mb-2 h-7 w-7 text-muted-foreground/70" />
          <p className="text-sm font-medium text-foreground">
            Nenhum webhook de disparo cadastrado ainda
          </p>
          <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
            Cadastre a URL de destino (ex.: Acroe / Lumax) no modo{' '}
            <strong>Apenas disparos selecionados</strong> e escolha quais campanhas vão
            compartilhar o analítico.
          </p>
          {canEditSettings && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCreateOpen(true)}
              className="mt-3 h-8 gap-1.5 text-xs cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Cadastrar primeiro webhook
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {webhooks.map((wh) => {
            const isSelectedOnly = (wh.broadcast_scope ?? 'selected') === 'selected';
            return (
              <div
                key={wh.id}
                className="rounded-xl border border-border bg-card p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-foreground">
                        {wh.name || 'Webhook de Integração'}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn(
                          'text-[10px] font-semibold',
                          wh.is_active
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500'
                            : 'border-amber-500/30 bg-amber-500/10 text-amber-500',
                        )}
                      >
                        {wh.is_active ? 'Ativo' : 'Pausado'}
                      </Badge>
                      <Badge
                        variant="outline"
                        className={cn(
                          'gap-1 text-[10px] font-medium',
                          isSelectedOnly
                            ? 'border-primary/30 bg-primary/10 text-primary'
                            : 'border-amber-500/30 bg-amber-500/10 text-amber-500',
                        )}
                      >
                        {isSelectedOnly ? (
                          <>
                            <ShieldCheck className="h-2.5 w-2.5" />
                            Somente disparos selecionados
                          </>
                        ) : (
                          <>
                            <Globe className="h-2.5 w-2.5" />
                            Todos os disparos da conta
                          </>
                        )}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <code className="max-w-full truncate rounded bg-muted/60 px-2 py-0.5 font-mono text-[11px] text-foreground/90">
                        {wh.url}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(wh.url);
                          toast.success('URL copiada!');
                        }}
                        className="shrink-0 text-muted-foreground hover:text-foreground cursor-pointer"
                        title="Copiar URL"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {canEditSettings && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={testingId === wh.id}
                        onClick={() => void handleTest(wh)}
                        className="h-7 gap-1 px-2.5 text-[11px] cursor-pointer"
                      >
                        {testingId === wh.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Send className="h-3 w-3 text-primary" />
                        )}
                        Testar Envio
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={togglingId === wh.id}
                        onClick={() => void handleToggleActive(wh)}
                        className="h-7 gap-1 px-2 text-[11px] cursor-pointer"
                      >
                        {togglingId === wh.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : wh.is_active ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3 text-emerald-500" />
                        )}
                        {wh.is_active ? 'Pausar' : 'Ativar'}
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={deletingId === wh.id}
                        onClick={() => void handleDelete(wh)}
                        className="h-7 px-2 text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                        title="Remover webhook"
                      >
                        {deletingId === wh.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash2 className="h-3.5 w-3.5" />
                        )}
                      </Button>
                    </div>
                  )}
                </div>

                {/* Events + delivery status footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                  <div className="flex flex-wrap items-center gap-1">
                    {wh.events.map((ev) => (
                      <span
                        key={ev}
                        className="rounded-md border border-border/70 bg-muted/40 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                      >
                        {EVENT_LABELS[ev] || ev}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                    <span className="inline-flex items-center gap-1">
                      <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                      Último envio: {fmtDateTime(wh.last_delivery_at)}
                    </span>
                    {wh.failure_count > 0 && (
                      <span className="inline-flex items-center gap-1 text-amber-500">
                        <AlertTriangle className="h-3 w-3" />
                        {wh.failure_count} falha(s) seguidas
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Payload Schema Reference */}
      <Accordion className="rounded-xl border border-border bg-card px-4">
        <AccordionItem value="payload-schema" className="border-none">
          <AccordionTrigger className="text-xs font-semibold text-foreground hover:no-underline">
            <span className="inline-flex items-center gap-1.5">
              <Code2 className="h-3.5 w-3.5 text-primary" />
              Ver estrutura do JSON enviado para o webhook
            </span>
          </AccordionTrigger>
          <AccordionContent>
            <p className="mb-2 text-xs text-muted-foreground">
              Cada evento (tempo real ou envio manual em lote) envia um <code>POST</code> JSON
              com exatamente todas as colunas do <strong>Envio Analítico de Disparos</strong>:
            </p>
            <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed text-foreground">
              {SAMPLE_JSON_PREVIEW}
            </pre>
          </AccordionContent>
        </AccordionItem>
      </Accordion>

      {/* Create Webhook Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg p-5">
          <DialogHeader>
            <DialogTitle className="text-base">Cadastrar Webhook de Disparos</DialogTitle>
            <DialogDescription className="text-xs">
              Configure o destino para compartilhar o analítico apenas das campanhas desejadas.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="wh-name" className="text-xs">
                Nome de identificação (Cliente / Integração)
              </Label>
              <Input
                id="wh-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: Acroe — Lumax WhatsApp"
                required
                className="h-9 text-xs"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="wh-url" className="text-xs">
                URL do Webhook (HTTPS)
              </Label>
              <Input
                id="wh-url"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://hooks.acroe.com.br/v1/in/..."
                required
                className="h-9 font-mono text-xs"
              />
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Quais disparos devem enviar para este webhook?</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setScope('selected')}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-all cursor-pointer',
                    scope === 'selected'
                      ? 'border-primary bg-primary/10 ring-1 ring-primary/30'
                      : 'border-border bg-background hover:border-primary/40',
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    Apenas selecionados
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                    Recomendado: só envia nas campanhas que você marcar. Zero vazamento para
                    outros clientes.
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={cn(
                    'rounded-lg border p-3 text-left transition-all cursor-pointer',
                    scope === 'all'
                      ? 'border-amber-500/60 bg-amber-500/10 ring-1 ring-amber-500/30'
                      : 'border-border bg-background hover:border-amber-500/40',
                  )}
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <Globe className="h-3.5 w-3.5 text-amber-500" />
                    Todos os disparos
                  </div>
                  <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                    Envia automaticamente todos os disparos da conta inteira para esta URL.
                  </p>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">Eventos do Analítico de Disparos</Label>
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/20 p-3">
                {BROADCAST_WEBHOOK_EVENTS.map((ev) => (
                  <label
                    key={ev}
                    className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none"
                  >
                    <Checkbox
                      checked={selectedEvents.includes(ev)}
                      onCheckedChange={() => toggleEvent(ev)}
                    />
                    <span>{EVENT_LABELS[ev] || ev}</span>
                  </label>
                ))}
              </div>
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
                disabled={saving}
                className="cursor-pointer"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                disabled={saving}
                className="gap-1.5 cursor-pointer"
              >
                {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Salvar Webhook
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
