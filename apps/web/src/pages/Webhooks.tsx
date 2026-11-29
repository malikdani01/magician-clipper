/**
 * Batch 22 (2026-11-29): Webhooks page — moved out of Settings.
 * The WebhooksForm (subscriptions + delivery log) lives here now;
 * Settings no longer has a Webhooks tab. Old /settings?tab=webhooks
 * links redirect here (see SettingsPage).
 */
import { Webhook } from 'lucide-react'
import { WebhooksForm } from '../components/WebhooksForm'
import { PageHeader } from '../components/PageHeader'
import { usePreferences } from '../state/preferences'

export function WebhooksPage() {
  const { t } = usePreferences()
  return (
    <div>
      <PageHeader
        title={t('webhooksTitle')}
        subtitle={t('webhooksSubtitle')}
        icon={<Webhook className="h-5 w-5" />}
      />
      <div className="rounded-2xl border border-ink-border bg-ink-panel p-6">
        <WebhooksForm />
      </div>
    </div>
  )
}
