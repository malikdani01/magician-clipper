/**
 * Batch 22 (2026-11-29): Cloud Storage page — moved out of Settings.
 * The CloudStorageForm (R2 setup + status) lives here now; Settings
 * no longer has a Cloud Storage tab. Old /settings?tab=cloud links
 * redirect here (see SettingsPage). The admin's platform gating is
 * preserved: when cloud storage is turned off, the page says so
 * instead of showing the form.
 */
import { Cloud } from 'lucide-react'
import { CloudStorageForm } from '../components/CloudStorageForm'
import { PageHeader } from '../components/PageHeader'
import { usePlatform } from '../lib/platform'
import { usePreferences } from '../state/preferences'

export function CloudStoragePage() {
  const { t } = usePreferences()
  const { platform } = usePlatform()
  const cloudOff = platform?.features.cloud_storage === false
  return (
    <div>
      <PageHeader
        title={t('cloudStorageTitle')}
        subtitle={t('cloudStorageSubtitle')}
        icon={<Cloud className="h-5 w-5" />}
      />
      <div className="rounded-2xl border border-ink-border bg-ink-panel p-6">
        {cloudOff ? (
          <p className="text-sm text-[var(--color-text-muted)]">
            Cloud storage is disabled by the admin.
          </p>
        ) : (
          <CloudStorageForm />
        )}
      </div>
    </div>
  )
}
