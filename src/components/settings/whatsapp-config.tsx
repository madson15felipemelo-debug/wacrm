'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { toast } from 'sonner';
import {
  Eye,
  EyeOff,
  Copy,
  CheckCircle2,
  XCircle,
  Loader2,
  ExternalLink,
  Zap,
  AlertTriangle,
  Plus,
  Star,
  Phone,
  Building2,
  Trash2,
  Pencil,
  X,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { SettingsPanelHead } from './settings-panel-head';
import { WhatsAppBusinessProfileCard } from './whatsapp-business-profile-card';
import { WhatsAppFinanceCard } from './whatsapp-finance-card';
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from '@/components/ui/accordion';
import { cn } from '@/lib/utils';
import {
  formatChannelName,
  type WhatsAppChannelSummary,
} from '@/lib/whatsapp/resolve-config';

const MASKED_TOKEN = '••••••••••••••••';

type ConnectionStatus = 'connected' | 'disconnected' | 'unknown';

type RegistrationProbe = {
  live: boolean;
  checks: Record<string, boolean | null>;
  errors?: string[];
  last_registration_error?: string | null;
  registered_at?: string | null;
  subscribed_apps_at?: string | null;
};

export function WhatsAppConfig() {
  const { user, accountId, loading: authLoading, profileLoading } = useAuth();

  const [loading, setLoading] = useState(true);
  const [channels, setChannels] = useState<WhatsAppChannelSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<'closed' | 'create' | 'edit'>('closed');

  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);

  const [connectionStatusById, setConnectionStatusById] = useState<
    Record<string, { status: ConnectionStatus; message?: string }>
  >({});

  // Form fields
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [bmName, setBmName] = useState('');
  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [pin, setPin] = useState('');
  const [isPrimary, setIsPrimary] = useState(false);
  const [tokenEdited, setTokenEdited] = useState(false);

  const [verifyingRegistration, setVerifyingRegistration] = useState(false);
  const [registrationProbe, setRegistrationProbe] = useState<RegistrationProbe | null>(null);

  const loadedAccountIdRef = useRef<string | null>(null);

  const webhookUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/whatsapp/webhook`
      : '';

  const selectedChannel =
    channels.find((c) => c.id === selectedId) ?? channels[0] ?? null;

  const loadChannels = useCallback(async (preferredId?: string | null) => {
    setLoading(true);
    try {
      const res = await fetch('/api/whatsapp/config?list=true', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      const list = Array.isArray(data.channels)
        ? (data.channels as WhatsAppChannelSummary[])
        : [];
      setChannels(list);

      const nextSelected =
        (preferredId && list.find((c) => c.id === preferredId)?.id) ||
        list[0]?.id ||
        null;
      setSelectedId(nextSelected);
      setRegistrationProbe(null);

      if (list.length === 0) {
        setFormMode('create');
        setEditingId(null);
        setIsPrimary(true);
      } else {
        // Run quick health check for the selected channel
        if (nextSelected) {
          try {
            const hRes = await fetch(
              `/api/whatsapp/config?config_id=${encodeURIComponent(nextSelected)}`,
              { cache: 'no-store' },
            );
            const hData = await hRes.json().catch(() => ({}));
            setConnectionStatusById((prev) => ({
              ...prev,
              [nextSelected]: {
                status: hData.connected ? 'connected' : 'disconnected',
                message: hData.message || '',
              },
            }));
          } catch {
            // non-fatal
          }
        }
      }
    } catch (err) {
      console.error('[WhatsAppConfig] loadChannels failed:', err);
      toast.error('Erro ao carregar linhas WhatsApp conectadas.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authLoading || profileLoading) return;
    if (!user || !accountId) {
      loadedAccountIdRef.current = null;
      setLoading(false);
      return;
    }
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void loadChannels();
  }, [user, accountId, authLoading, profileLoading, loadChannels]);

  const openCreateForm = () => {
    setFormMode('create');
    setEditingId(null);
    setLabel('');
    setBmName('');
    setPhoneNumberId('');
    setWabaId('');
    setAccessToken('');
    setVerifyToken('');
    setPin('');
    setIsPrimary(channels.length === 0);
    setTokenEdited(true);
    setShowToken(false);
  };

  const openEditForm = (ch: WhatsAppChannelSummary) => {
    setFormMode('edit');
    setEditingId(ch.id);
    setSelectedId(ch.id);
    setLabel(ch.label || '');
    setBmName(ch.bm_name || '');
    setPhoneNumberId(ch.phone_number_id || '');
    setWabaId(ch.waba_id || '');
    setAccessToken(MASKED_TOKEN);
    setVerifyToken('');
    setPin('');
    setIsPrimary(Boolean(ch.is_primary));
    setTokenEdited(false);
    setShowToken(false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPhoneId = phoneNumberId.trim();
    const cleanWabaId = wabaId.trim();
    const cleanToken = accessToken.trim();

    if (!cleanPhoneId) {
      toast.error('Informe o ID do número de telefone (Phone Number ID).');
      return;
    }
    if (formMode === 'create' && (!cleanToken || cleanToken === MASKED_TOKEN)) {
      toast.error('Informe o Token de Acesso Permanente da BM.');
      return;
    }
    if (pin && !/^\d{6}$/.test(pin.trim())) {
      toast.error('O PIN precisa ter exatamente 6 dígitos numéricos.');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        id: editingId ?? undefined,
        label: label.trim() || undefined,
        bm_name: bmName.trim() || undefined,
        phone_number_id: cleanPhoneId,
        waba_id: cleanWabaId || undefined,
        is_primary: isPrimary,
      };
      if (tokenEdited && cleanToken && cleanToken !== MASKED_TOKEN) {
        payload.access_token = cleanToken;
      }
      if (verifyToken.trim()) {
        payload.verify_token = verifyToken.trim();
      }
      if (pin.trim()) {
        payload.pin = pin.trim();
      }

      const res = await fetch('/api/whatsapp/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        toast.error(data.error || 'Falha ao salvar configuração.');
        return;
      }

      if (data.registration_error) {
        toast.warning(`Credenciais salvas, mas o /register retornou aviso: ${data.registration_error}`);
      } else if (data.registration_skipped) {
        toast.success('Linha salva e conectada! (Sem PIN informado — se já estiver Registered na Meta, já está ativa.)');
      } else {
        toast.success(
          formMode === 'create'
            ? 'Novo número/BM conectado e registrado com sucesso!'
            : 'Linha atualizada com sucesso!',
        );
      }

      const savedId = data.channel?.id ?? editingId ?? null;
      if (Array.isArray(data.channels)) {
        setChannels(data.channels);
        if (savedId) {
          setSelectedId(savedId);
          setConnectionStatusById((prev) => ({
            ...prev,
            [savedId]: {
              status: data.registration_error ? 'disconnected' : 'connected',
              message: data.registration_error || '',
            },
          }));
        }
      } else {
        await loadChannels(savedId);
      }
      setFormMode('closed');
      setRegistrationProbe(null);
    } catch (err) {
      console.error('[WhatsAppConfig] save error:', err);
      toast.error('Erro de conexão ao salvar linha WhatsApp.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async (ch: WhatsAppChannelSummary) => {
    setTestingId(ch.id);
    try {
      const res = await fetch(
        `/api/whatsapp/config?config_id=${encodeURIComponent(ch.id)}`,
        { cache: 'no-store' },
      );
      const data = await res.json().catch(() => ({}));
      setConnectionStatusById((prev) => ({
        ...prev,
        [ch.id]: {
          status: data.connected ? 'connected' : 'disconnected',
          message: data.message || '',
        },
      }));
      if (data.connected) {
        toast.success(`Linha "${formatChannelName(ch)}" conectada e respondendo na Meta!`);
      } else {
        toast.error(data.message || 'Falha ao conectar com a Meta.');
      }
    } catch {
      toast.error('Erro ao testar conexão.');
    } finally {
      setTestingId(null);
    }
  };

  const handleSetPrimary = async (ch: WhatsAppChannelSummary) => {
    setPromotingId(ch.id);
    try {
      const res = await fetch('/api/whatsapp/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ch.id, is_primary: true }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Não foi possível definir como principal.');
        return;
      }
      if (Array.isArray(data.channels)) {
        setChannels(data.channels);
      }
      toast.success(`"${formatChannelName(ch)}" definida como linha principal.`);
    } catch {
      toast.error('Erro ao atualizar linha principal.');
    } finally {
      setPromotingId(null);
    }
  };

  const handleDelete = async (ch: WhatsAppChannelSummary) => {
    const confirmed = window.confirm(
      `Remover a linha "${formatChannelName(ch)}" (${ch.display_phone || ch.phone_number_id}) do CRM?\n\nAs conversas e histórico serão preservados, mas esta linha deixará de enviar e receber até ser reconectada.`,
    );
    if (!confirmed) return;

    setDeletingId(ch.id);
    try {
      const res = await fetch(
        `/api/whatsapp/config?config_id=${encodeURIComponent(ch.id)}`,
        { method: 'DELETE' },
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Falha ao remover linha.');
        return;
      }
      const nextList = Array.isArray(data.channels)
        ? (data.channels as WhatsAppChannelSummary[])
        : [];
      setChannels(nextList);
      setSelectedId(nextList[0]?.id ?? null);
      if (editingId === ch.id) setFormMode('closed');
      if (nextList.length === 0) setFormMode('create');
      toast.success('Linha removida do CRM.');
    } catch {
      toast.error('Erro ao remover linha.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleVerifyRegistration = async (ch: WhatsAppChannelSummary) => {
    setVerifyingRegistration(true);
    try {
      const res = await fetch(
        `/api/whatsapp/config/verify-registration?config_id=${encodeURIComponent(ch.id)}`,
        { cache: 'no-store' },
      );
      const data = (await res.json().catch(() => ({}))) as RegistrationProbe;
      setRegistrationProbe(data);
      if (data.live) {
        toast.success(`Diagnóstico OK: "${formatChannelName(ch)}" 100% ativa para envio e recebimento!`);
      } else {
        toast.warning('Diagnóstico encontrou pendências — veja os detalhes abaixo.');
      }
    } catch {
      toast.error('Falha ao rodar diagnóstico da Meta.');
    } finally {
      setVerifyingRegistration(false);
    }
  };

  const copyText = (value: string, labelText: string) => {
    if (!value) return;
    void navigator.clipboard.writeText(value);
    toast.success(`${labelText} copiado!`);
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <SettingsPanelHead
          title="Números WhatsApp & BMs"
          description="Conecte múltiplos números oficiais e Business Managers no mesmo CRM."
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="h-40 animate-pulse rounded-xl border border-border bg-card/60" />
          <div className="h-40 animate-pulse rounded-xl border border-border bg-card/60" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <SettingsPanelHead
          title="Números WhatsApp & BMs"
          description="Gerencie múltiplas linhas oficiais da Cloud API e diferentes Business Managers no mesmo CRM."
        />
        <Button
          type="button"
          onClick={openCreateForm}
          className="h-9 shrink-0 gap-1.5 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          Conectar Novo Número / BM
        </Button>
      </div>

      {/* ================= CONNECTED CHANNELS GRID ================= */}
      {channels.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
              Linhas conectadas ({channels.length})
            </p>
            <p className="text-[11px] text-muted-foreground">
              Clique em uma linha para ver seu perfil, saúde, limite e financeiro abaixo
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
            {channels.map((ch) => {
              const isSelected = selectedChannel?.id === ch.id;
              const health = connectionStatusById[ch.id];
              const isConnected =
                health?.status === 'connected' ||
                (!health && ch.status === 'connected');

              return (
                <div
                  key={ch.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setSelectedId(ch.id);
                    setRegistrationProbe(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedId(ch.id);
                      setRegistrationProbe(null);
                    }
                  }}
                  className={cn(
                    'group relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all cursor-pointer',
                    isSelected
                      ? 'border-primary/50 bg-primary/[0.03] shadow-sm ring-1 ring-primary/20'
                      : 'border-border bg-card hover:border-primary/30 hover:bg-muted/20',
                  )}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="truncate text-sm font-bold text-foreground">
                            {formatChannelName(ch)}
                          </h3>
                          {ch.is_primary && (
                            <span className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary">
                              <Star className="h-2.5 w-2.5 fill-current" />
                              Principal
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-foreground/85">
                            <Phone className="h-3 w-3 text-muted-foreground" />
                            {ch.display_phone || ch.phone_number_id}
                          </span>
                          {ch.bm_name && (
                            <span className="inline-flex items-center gap-1 text-[11px]">
                              <Building2 className="h-3 w-3 text-muted-foreground" />
                              BM: {ch.bm_name}
                            </span>
                          )}
                        </div>
                      </div>

                      <span
                        className={cn(
                          'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                          isConnected
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
                        )}
                      >
                        {isConnected ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <AlertTriangle className="h-3 w-3" />
                        )}
                        {isConnected ? 'Conectado' : 'Verificar'}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 font-mono text-[10.5px] text-muted-foreground">
                      <div className="truncate">
                        <span className="block text-[9.5px] uppercase opacity-70">Phone ID</span>
                        <span className="text-foreground/90">{ch.phone_number_id}</span>
                      </div>
                      <div className="truncate">
                        <span className="block text-[9.5px] uppercase opacity-70">WABA ID</span>
                        <span className="text-foreground/90">{ch.waba_id || '—'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Quick Actions Row */}
                  <div
                    className="mt-3 flex flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-3"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={testingId === ch.id}
                        onClick={() => void handleTestConnection(ch)}
                        className="h-7 gap-1 px-2 text-[11px] cursor-pointer"
                      >
                        {testingId === ch.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <Zap className="h-3 w-3 text-primary" />
                        )}
                        Testar
                      </Button>

                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => openEditForm(ch)}
                        className="h-7 gap-1 px-2 text-[11px] cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Editar
                      </Button>

                      {!ch.is_primary && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={promotingId === ch.id}
                          onClick={() => void handleSetPrimary(ch)}
                          className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground cursor-pointer"
                        >
                          {promotingId === ch.id ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Star className="h-3 w-3" />
                          )}
                          Tornar Principal
                        </Button>
                      )}
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={deletingId === ch.id}
                      onClick={() => void handleDelete(ch)}
                      className="h-7 px-2 text-[11px] text-rose-500 hover:bg-rose-500/10 hover:text-rose-600 cursor-pointer"
                      title="Remover linha do CRM"
                    >
                      {deletingId === ch.id ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : (
                        <Trash2 className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= CREATE / EDIT CHANNEL FORM ================= */}
      {formMode !== 'closed' && (
        <Card className="border-primary/30 shadow-sm">
          <CardHeader className="pb-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle className="text-base">
                  {formMode === 'create'
                    ? 'Conectar Novo Número / BM'
                    : `Editar Linha: ${label || phoneNumberId}`}
                </CardTitle>
                <CardDescription className="text-xs">
                  {formMode === 'create'
                    ? 'Adicione mais um número oficial (da mesma BM ou de outra BM) com seu próprio WABA ID e Token Permanente.'
                    : 'Atualize nome da linha, BM, credenciais ou PIN. Deixe o Access Token sem alteração para manter o atual.'}
                </CardDescription>
              </div>
              {channels.length > 0 && (
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  onClick={() => setFormMode('closed')}
                  className="h-8 w-8 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wa-label" className="text-xs">
                    Nome da Linha (identificação no CRM)
                  </Label>
                  <Input
                    id="wa-label"
                    placeholder="Ex: JM Consultoria"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wa-bm" className="text-xs">
                    Nome da BM (Portfólio de Negócios)
                  </Label>
                  <Input
                    id="wa-bm"
                    placeholder="Ex: JM Consultoria / BM 02"
                    value={bmName}
                    onChange={(e) => setBmName(e.target.value)}
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wa-phone-id" className="text-xs">
                    Phone Number ID <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="wa-phone-id"
                    placeholder="Ex: 1549035778289821"
                    value={phoneNumberId}
                    onChange={(e) => setPhoneNumberId(e.target.value)}
                    required
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wa-waba-id" className="text-xs">
                    WABA ID (ID da Conta WhatsApp) <span className="text-rose-500">*</span>
                  </Label>
                  <Input
                    id="wa-waba-id"
                    placeholder="Ex: 28423473133974763"
                    value={wabaId}
                    onChange={(e) => setWabaId(e.target.value)}
                    required
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="wa-token" className="text-xs">
                  Access Token Permanente (Usuário do Sistema){' '}
                  {formMode === 'create' && <span className="text-rose-500">*</span>}
                </Label>
                <div className="relative">
                  <Input
                    id="wa-token"
                    name="meta-access-token"
                    autoComplete="new-password"
                    type={showToken ? 'text' : 'password'}
                    placeholder="EAAL..."
                    value={accessToken}
                    onChange={(e) => {
                      setAccessToken(e.target.value);
                      setTokenEdited(true);
                    }}
                    required={formMode === 'create'}
                    className="h-9 pr-10 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => setShowToken((s) => !s)}
                    className="absolute top-1/2 right-2.5 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                  >
                    {showToken ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wa-verify" className="text-xs">
                    Verify Token (Webhook — opcional se já configurado no App)
                  </Label>
                  <Input
                    id="wa-verify"
                    name="meta-verify-token"
                    autoComplete="off"
                    placeholder="Mesmo Verify Token do App da Meta"
                    value={verifyToken}
                    onChange={(e) => setVerifyToken(e.target.value)}
                    className="h-9 font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wa-pin" className="text-xs">
                    PIN de 6 dígitos (para registrar na API se ainda estiver Pendente)
                  </Label>
                  <Input
                    id="wa-pin"
                    name="meta-registration-pin"
                    autoComplete="off"
                    placeholder="Ex: 123456 (opcional se já Registered)"
                    value={pin}
                    maxLength={6}
                    inputMode="numeric"
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="h-9 font-mono text-xs"
                  />
                </div>
              </div>

              {/* Webhook URL helper */}
              {webhookUrl && (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs">
                  <div className="min-w-0">
                    <span className="block text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Webhook Callback URL (use a mesma URL em todas as BMs/Apps)
                    </span>
                    <code className="block truncate font-mono text-[11px] text-foreground">
                      {webhookUrl}
                    </code>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => copyText(webhookUrl, 'Webhook URL')}
                    className="h-7 shrink-0 gap-1 px-2 text-[11px] cursor-pointer"
                  >
                    <Copy className="h-3 w-3" />
                    Copiar
                  </Button>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <label className="inline-flex items-center gap-2 text-xs text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isPrimary}
                    onChange={(e) => setIsPrimary(e.target.checked)}
                    className="h-4 w-4 rounded border-border accent-primary"
                  />
                  <span>Definir como linha principal padrão da conta</span>
                </label>

                <div className="flex items-center gap-2">
                  {channels.length > 0 && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setFormMode('closed')}
                      className="h-9 text-xs cursor-pointer"
                    >
                      Cancelar
                    </Button>
                  )}
                  <Button type="submit" disabled={saving} className="h-9 gap-1.5 text-xs cursor-pointer">
                    {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    {formMode === 'create' ? 'Validar e Conectar Linha' : 'Salvar Alterações'}
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* ================= DIAGNOSTIC BAR FOR SELECTED CHANNEL ================= */}
      {selectedChannel && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-4 py-3">
            <div className="flex items-center gap-2 text-xs">
              <ShieldCheck className="h-4 w-4 text-primary" />
              <span>
                Visualizando detalhes de{' '}
                <strong className="text-foreground">{formatChannelName(selectedChannel)}</strong>
                {selectedChannel.display_phone && (
                  <span className="ml-1.5 font-mono text-muted-foreground">
                    ({selectedChannel.display_phone})
                  </span>
                )}
              </span>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={verifyingRegistration}
              onClick={() => void handleVerifyRegistration(selectedChannel)}
              className="h-7 gap-1.5 text-[11px] cursor-pointer"
            >
              {verifyingRegistration ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <ShieldCheck className="h-3 w-3 text-primary" />
              )}
              Diagnóstico Meta (Webhook & Registro)
            </Button>
          </div>

          {registrationProbe && (
            <Alert variant={registrationProbe.live ? 'default' : 'destructive'}>
              {registrationProbe.live ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              ) : (
                <XCircle className="h-4 w-4" />
              )}
              <AlertTitle className="text-xs font-semibold">
                {registrationProbe.live
                  ? 'Linha 100% ativa para enviar e receber mensagens'
                  : 'Pendências detectadas no diagnóstico da Meta'}
              </AlertTitle>
              <AlertDescription className="mt-1 space-y-1 text-xs">
                <div className="flex flex-wrap gap-3 font-mono text-[11px]">
                  <span>
                    Metadados: {registrationProbe.checks.phone_metadata_ok ? '✅' : '❌'}
                  </span>
                  <span>
                    WABA inscrita no App:{' '}
                    {registrationProbe.checks.waba_subscribed_to_app ? '✅' : '❌'}
                  </span>
                  <span>
                    Registrado (/register):{' '}
                    {registrationProbe.checks.locally_marked_registered ? '✅' : '⚠️'}
                  </span>
                </div>
                {registrationProbe.errors && registrationProbe.errors.length > 0 && (
                  <ul className="list-disc pl-4 text-[11px]">
                    {registrationProbe.errors.map((err, idx) => (
                      <li key={idx}>{err}</li>
                    ))}
                  </ul>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Profile, Health & Tier Card scoped to selected channel */}
          <WhatsAppBusinessProfileCard
            key={`profile-${selectedChannel.id}`}
            configId={selectedChannel.id}
          />

          {/* Official Meta Billing / Finance Card scoped to selected channel */}
          <WhatsAppFinanceCard
            key={`finance-${selectedChannel.id}`}
            configId={selectedChannel.id}
          />
        </div>
      )}

      {/* ================= QUICK GUIDE ACCORDION ================= */}
      <Accordion className="rounded-xl border border-border bg-card px-4">
        <AccordionItem value="multi-bm-guide" className="border-none">
          <AccordionTrigger className="text-xs font-semibold text-foreground hover:no-underline">
            Como conectar números de BMs diferentes no mesmo CRM?
          </AccordionTrigger>
          <AccordionContent className="space-y-2 text-xs text-muted-foreground">
            <p>
              1. Cada número precisa ter seu próprio <strong>Phone Number ID</strong> e{' '}
              <strong>WABA ID</strong>. Se estiver em outra BM, gere um{' '}
              <strong>Token Permanente</strong> pelo Usuário do Sistema daquela BM com acesso à
              conta do WhatsApp.
            </p>
            <p>
              2. Configure a mesma <strong>Webhook Callback URL</strong> acima no App da outra BM e
              assine o campo <code>messages</code>. O CRM identifica automaticamente por qual número
              cada cliente entrou e responde pela mesma linha.
            </p>
            <a
              href="https://developers.facebook.com/apps/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              Abrir Meta for Developers
              <ExternalLink className="h-3 w-3" />
            </a>
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
