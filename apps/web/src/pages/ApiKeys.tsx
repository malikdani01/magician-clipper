/**
 * Batch 22 (2026-11-29): API Keys page — moved out of Settings.
 * The ApiKeysForm (keys list/create/revoke) and the public API docs
 * block with the working curl example live here now; Settings no
 * longer has an API Keys tab. Old /settings?tab=api links redirect
 * here (see SettingsPage).
 */
import { KeyRound } from 'lucide-react'
import { ApiKeysForm } from '../components/ApiKeysForm'
import { PageHeader } from '../components/PageHeader'
import { usePreferences } from '../state/preferences'

export function ApiKeysPage() {
  const { t } = usePreferences()
  return (
    <div>
      <PageHeader
        title={t('apiKeysTitle')}
        subtitle={t('apiKeysSubtitle')}
        icon={<KeyRound className="h-5 w-5" />}
      />
      <div className="rounded-2xl border border-ink-border bg-ink-panel p-6">
        <ApiKeysForm />
      </div>
    </div>
  )
}
