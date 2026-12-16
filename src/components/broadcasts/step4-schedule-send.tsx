'use client';

import { useEffect, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, Send, Loader2, Users, Save, Webhook, ShieldCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { IphoneWhatsappPreview } from '@/components/broadcasts/iphone-whatsapp-preview';
import type { ApiWebhookEndpoint } from '@/lib/webhooks/endpoints';

interface AudienceConfig {
  type: string;
  tagIds?: string[];
  csvContacts?: { phone: string; name?: string }[];
}

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  webhooks?: ApiWebhookEndpoint[];
  selectedWebhookId?: string | null;
  onWebhookChange?: (webhookId: string | null) => void;
  onSend: () => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  webhooks = [],
  selectedWebhookId = null,
  onWebhookChange,
  onSend,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const [showConfirm, setShowConfirm] = useState(false);
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        const supabase = createClient();

        if (audience.type === 'all') {
          const { count } = await supabase
            .from('contacts')
            .select('*', { count: 'exact', head: true });
          setEstimatedReach(count ?? 0);
        } else if (audience.type === 'tags' && audience.tagIds && audience.tagIds.length > 0) {
          const { data: contactTags } = await supabase
            .from('contact_tags')
            .select('contact_id')
            .in('tag_id', audience.tagIds);

          const uniqueIds = new Set((contactTags ?? []).map((ct) => ct.contact_id));
          setEstimatedReach(uniqueIds.size);
        } else if (audience.type === 'csv' && audience.csvContacts) {
          setEstimatedReach(audience.csvContacts.length);
        } else {
          setEstimatedReach(0);
        }
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : t('scheduleSend.audienceField');

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px] lg:items-start">
        <div className="space-y-5">
          {/* Broadcast Name */}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
            <Input
              value={name}
              onChange={(e) => onNameChange(e.target.value)}
              placeholder={t('scheduleSend.broadcastNamePlaceholder')}
              className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
            />
          </div>

          {/* Summary Card */}
          <div className="rounded-xl border border-border bg-card/50 p-4 space-y-3">
            <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
                <p className="text-foreground">{template.name}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
                <p className="text-foreground">{audienceLabel}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Alcance estimado</p>
                <div className="flex items-center gap-1.5">
                  {loadingReach ? (
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                  ) : (
                    <>
                      <Users className="h-3.5 w-3.5 text-primary" />
                      <p className="font-medium text-foreground">{estimatedReach.toLocaleString()}</p>
                    </>
                  )}
                </div>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Idioma</p>
                <p className="text-foreground">{template.language ?? 'pt_BR'}</p>
              </div>
            </div>
          </div>

          {/* Selective Webhook Sharing (Opt-in per broadcast — zero cross-client leak) */}
          {webhooks.length > 0 && onWebhookChange && (
            <div className="rounded-xl border border-border bg-card/50 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="broadcast-webhook-select"
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-foreground"
                >
                  <Webhook className="h-4 w-4 text-primary" />
                  Compartilhar Analítico via Webhook (Opcional)
                </label>
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                  <ShieldCheck className="h-3 w-3" />
                  Seletivo por campanha
                </span>
              </div>
              <select
                id="broadcast-webhook-select"
                value={selectedWebhookId ?? ''}
                onChange={(e) => onWebhookChange(e.target.value || null)}
                disabled={isProcessing}
                className="h-9 w-full rounded-md border border-border bg-background px-3 text-xs font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary cursor-pointer"
              >
                <option value="">
                  Não compartilhar com nenhum webhook (padrão — isolado)
                </option>
                {webhooks.map((wh) => (
                  <option key={wh.id} value={wh.id}>
                    {wh.name || wh.url}
                  </option>
                ))}
              </select>
              <p className="text-[11px] leading-relaxed text-muted-foreground">
                {selectedWebhookId
                  ? 'Somente este disparo enviará os eventos analíticos (envio, entrega, leitura, clique, resposta e CPF) para o webhook selecionado. Outras campanhas continuam isoladas.'
                  : 'Nenhum dado deste disparo será enviado para webhooks externos.'}
              </p>
            </div>
          )}

          {/* Processing overlay */}
          {isProcessing && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  <p className="text-sm font-medium text-foreground">{t('scheduleSend.sending')}</p>
                </div>
                <span className="text-xs font-medium text-primary">{progress}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-muted">
                <div
                  className="h-1.5 rounded-full bg-primary transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Live iPhone Mockup */}
        <div className="lg:sticky lg:top-6">
          <IphoneWhatsappPreview
            template={template}
            recipientLabel={audience.csvContacts?.[0]?.name || template.name}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
          <DialogTrigger
            render={
              <Button
                disabled={!name.trim() || isProcessing}
                className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              />
            }
          >
            <Send className="h-4 w-4" />
            {t('scheduleSend.sendNow')}
          </DialogTrigger>
          <DialogContent className="border-border bg-popover sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="text-popover-foreground">Confirmar disparo</DialogTitle>
              <DialogDescription className="text-muted-foreground">
                Você está prestes a enviar este disparo para{' '}
                <span className="font-medium text-popover-foreground">{estimatedReach.toLocaleString()}</span>{' '}
                contatos usando o modelo{' '}
                <span className="font-medium text-popover-foreground">{template.name}</span>.
                Esta ação não pode ser desfeita.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setShowConfirm(false)}
                className="border-border text-muted-foreground"
              >
                {t('cancel')}
              </Button>
              <Button
                onClick={() => {
                  setShowConfirm(false);
                  onSend();
                }}
                className="bg-primary text-primary-foreground hover:bg-primary/90"
              >
                <Send className="h-4 w-4" />
                {t('scheduleSend.sendNow')}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
        </div>
      </div>
    </div>
  );
}
