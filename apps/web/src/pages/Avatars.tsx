/**
 * Batch 23 (2026-11-30): Avatars page (new).
 *
 * AI presenter avatars: a provider-key card (GET/PATCH
 * /api/v1/settings/avatar-provider, key write-only with a has_key
 * indicator + Test button), the avatar list (name / provider /
 * preview, delete with confirm), a create form (name + provider +
 * provider avatar id, POST /api/v1/avatars), and the provider
 * avatars on offer (GET /api/v1/avatars/options — pick an id from
 * there for the create form).
 *
 * Honest empty states everywhere: no key → "No provider key saved
 * yet"; no avatars → "No avatars yet"; no options → "No provider
 * avatars listed". A failed load is shown as an error, never as
 * an empty list.
 */
import { useEffect, useState } from 'react'
import { Bot, KeyRound, Loader2, Trash2 } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import {
  createAvatar,
  deleteAvatar,
  getAvatarProviderSettings,
  listAvatarOptions,
  listAvatars,
  saveAvatarProviderSettings,
  testAvatarProviderSettings,
  type Avatar,
  type AvatarOption,
} from '../lib/avatars'
import { usePreferences } from '../state/preferences'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

function formatDate(value: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString()
}

export function AvatarsPage() {
  const { t } = usePreferences()

  // Avatar-provider key settings.
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [keyMessage, setKeyMessage] = useState<string | null>(null)
  const [keySaveError, setKeySaveError] = useState<string | null>(null)
  const [testingKey, setTestingKey] = useState(false)
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  // Avatars.
  const [avatars, setAvatars] = useState<Avatar[]>([])
  const [avatarsLoaded, setAvatarsLoaded] = useState(false)
  const [avatarsError, setAvatarsError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | string | null>(null)
  const [deletingId, setDeletingId] = useState<number | string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Create form.
  const [name, setName] = useState('')
  const [provider, setProvider] = useState('')
  const [providerAvatarId, setProviderAvatarId] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createMessage, setCreateMessage] = useState<string | null>(null)

  // Provider avatar options.
  const [options, setOptions] = useState<AvatarOption[]>([])
  const [optionsLoaded, setOptionsLoaded] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)

  async function refreshAvatars() {
    try {
      setAvatars(await listAvatars())
      setAvatarsError(null)
    } catch (e) {
      setAvatarsError(e instanceof Error ? e.message : 'Could not load avatars.')
    } finally {
      setAvatarsLoaded(true)
    }
  }

  useEffect(() => {
    let cancelled = false
    getAvatarProviderSettings()
      .then((settings) => {
        if (!cancelled) setHasKey(settings.has_key)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setKeyError(e instanceof Error ? e.message : 'Could not load avatar-provider settings.')
        }
      })
    void refreshAvatars()
    listAvatarOptions()
      .then((rows) => {
        if (!cancelled) setOptions(rows)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setOptionsError(e instanceof Error ? e.message : 'Could not load avatar options.')
        }
      })
      .finally(() => {
        if (!cancelled) setOptionsLoaded(true)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function saveKey() {
    if (apiKey.trim() === '') return
    setKeyMessage(null)
    setKeySaveError(null)
    setKeyTestResult(null)
    setSavingKey(true)
    const result = await saveAvatarProviderSettings(apiKey.trim())
    setSavingKey(false)
    if (!result.ok) {
      setKeySaveError(result.error ?? 'Could not save the avatar-provider key.')
      return
    }
    setApiKey('')
    setHasKey(result.settings?.has_key ?? true)
    setKeyMessage('Avatar-provider key saved.')
  }

  async function testKey() {
    setKeyTestResult(null)
    setTestingKey(true)
    const result = await testAvatarProviderSettings()
    setTestingKey(false)
    setKeyTestResult(result)
  }

  async function create() {
    if (name.trim() === '' || provider.trim() === '' || providerAvatarId.trim() === '') return
    setCreateError(null)
    setCreateMessage(null)
    setCreating(true)
    const result = await createAvatar(
      name.trim(),
      provider.trim(),
      providerAvatarId.trim(),
    )
    setCreating(false)
    if (!result.ok) {
      setCreateError(result.error ?? 'Could not create the avatar.')
      return
    }
    setName('')
    setProviderAvatarId('')
    setCreateMessage(
      result.avatar
        ? `Avatar “${result.avatar.name}” added.`
        : 'Avatar added — it will appear in the list below.',
    )
    void refreshAvatars()
  }

  async function remove(id: number | string) {
    setDeleteError(null)
    setDeletingId(id)
    const result = await deleteAvatar(id)
    setDeletingId(null)
    setConfirmDeleteId(null)
    if (!result.ok) {
      setDeleteError(result.error ?? 'Could not delete the avatar.')
      return
    }
    void refreshAvatars()
  }

  return (
    <div>
      <PageHeader
        title={t('avatarsTitle')}
        subtitle={t('avatarsSubtitle')}
        icon={<Bot className="h-5 w-5" />}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Avatar-provider key settings. */}
        <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <KeyRound className="h-5 w-5" />
            Avatar-provider key
          </h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Avatars come from your avatar provider (for example HeyGen or D-ID). The key is
            stored encrypted and never shown again — this field only overwrites it when you
            type a new one.
          </p>
          {keyError ? (
            <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              {keyError}
            </p>
          ) : hasKey === null ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading avatar-provider settings…
            </p>
          ) : hasKey ? (
            <p className="mt-3 text-sm text-emerald-300">
              Avatar-provider key saved — type a new one below to replace it.
            </p>
          ) : (
            <p className="mt-3 text-sm text-[var(--color-text-muted)]">
              No provider key saved yet — add one to use avatars.
            </p>
          )}
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="avatar-provider-key">
            Avatar-provider API key
            <input
              id="avatar-provider-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                hasKey ? 'Key saved — type a new one to replace it' : 'Paste your avatar-provider API key'
              }
              className={inputClass}
            />
          </label>
          {keySaveError ? (
            <p role="alert" className="mt-3 text-sm text-red-300">{keySaveError}</p>
          ) : null}
          {keyMessage ? (
            <p className="mt-3 text-sm text-emerald-300">{keyMessage}</p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void saveKey()}
              disabled={savingKey || apiKey.trim() === ''}
              className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingKey ? 'Saving…' : 'Save key'}
            </button>
            <button
              type="button"
              onClick={() => void testKey()}
              disabled={testingKey || !hasKey}
              className="rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-border disabled:cursor-not-allowed disabled:opacity-50"
            >
              {testingKey ? 'Testing…' : 'Test key'}
            </button>
          </div>
          {keyTestResult ? (
            <p
              role="status"
              className={`mt-3 rounded-xl border px-3 py-2 text-sm ${
                keyTestResult.ok
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                  : 'border-red-500/40 bg-red-500/10 text-red-200'
              }`}
            >
              {keyTestResult.message}
            </p>
          ) : null}
        </section>

        {/* Add an avatar. */}
        <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <Bot className="h-5 w-5" />
            Add an avatar
          </h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Give the avatar a name and the provider&apos;s avatar id — pick a provider from the
            list below to fill the provider field, then paste the avatar id from that
            provider&apos;s dashboard. The avatar then appears in the list below and in the
            wizard&apos;s avatar picker.
          </p>
          {!hasKey ? (
            <p className="mt-3 text-sm text-[var(--color-text-muted)]">
              No provider key saved yet — add one to use avatars.
            </p>
          ) : null}
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="avatar-name">
            Avatar name
            <input
              id="avatar-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Studio presenter"
              className={inputClass}
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="avatar-provider">
            Provider
            <input
              id="avatar-provider"
              type="text"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="e.g. heygen"
              className={inputClass}
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="avatar-provider-id">
            Provider avatar ID
            <input
              id="avatar-provider-id"
              type="text"
              value={providerAvatarId}
              onChange={(e) => setProviderAvatarId(e.target.value)}
              placeholder="Paste the provider avatar id"
              className={inputClass}
            />
          </label>
          {createError ? (
            <p role="alert" className="mt-3 text-sm text-red-300">{createError}</p>
          ) : null}
          {createMessage ? (
            <p className="mt-3 text-sm text-emerald-300">{createMessage}</p>
          ) : null}
          <div className="mt-4">
            <button
              type="button"
              onClick={() => void create()}
              disabled={
                creating ||
                name.trim() === '' ||
                provider.trim() === '' ||
                providerAvatarId.trim() === '' ||
                !hasKey
              }
              className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {creating ? 'Adding…' : 'Add avatar'}
            </button>
          </div>
        </section>
      </div>

      {/* My avatars. */}
      <section className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-6">
        <h2 className="text-lg font-semibold text-white">My avatars</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Your avatars. Pick one in the wizard when you create a job, or delete one you no
          longer use.
        </p>
        {!avatarsLoaded ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading avatars…
          </p>
        ) : avatarsError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
            {avatarsError}
          </p>
        ) : avatars.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-text-muted)]">No avatars yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {avatars.map((avatar) => (
              <li key={String(avatar.id)} className="rounded-xl bg-ink-panel2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    {avatar.preview_url ? (
                      <img
                        src={avatar.preview_url}
                        alt={`Preview of ${avatar.name}`}
                        className="h-16 w-16 shrink-0 rounded-xl object-cover"
                      />
                    ) : (
                      <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-ink-panel text-[var(--color-text-muted)]">
                        <Bot className="h-6 w-6" />
                      </span>
                    )}
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-white">{avatar.name}</p>
                      <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                        {avatar.provider}
                        {avatar.provider_avatar_id ? ` · ${avatar.provider_avatar_id}` : ''}
                        {` · Added ${formatDate(avatar.created_at)}`}
                      </p>
                      {!avatar.preview_url ? (
                        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                          No preview image for this avatar.
                        </p>
                      ) : null}
                    </div>
                  </div>
                  {confirmDeleteId === avatar.id ? (
                    <button
                      type="button"
                      onClick={() => void remove(avatar.id)}
                      disabled={deletingId === avatar.id}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingId === avatar.id ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(avatar.id)}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {deleteError ? (
          <p role="alert" className="mt-3 text-sm text-red-300">{deleteError}</p>
        ) : null}
      </section>

      {/* Provider avatars on offer. */}
      <section className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-6">
        <h2 className="text-lg font-semibold text-white">Avatar providers</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          The avatar providers on offer — pick one to fill the provider field above, then paste
          an avatar id from that provider&apos;s dashboard.
        </p>
        {!optionsLoaded ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading provider avatars…
          </p>
        ) : optionsError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
            {optionsError}
          </p>
        ) : options.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-text-muted)]">
            No avatar providers listed — save a provider key above, or paste an avatar id from
            your provider&apos;s dashboard.
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {options.map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  onClick={() => {
                    setProvider(option.provider)
                  }}
                  className="w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-left text-sm text-white hover:bg-ink-border"
                >
                  <span className="block font-semibold">{option.label}</span>
                  <span className="mt-0.5 block truncate font-mono text-xs text-[var(--color-text-muted)]">
                    {option.provider} · {option.id}
                  </span>
                  {option.configured === false ? (
                    <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
                      Not configured — save a provider key above first.
                    </span>
                  ) : option.configured === true ? (
                    <span className="mt-0.5 block text-xs text-emerald-300">Configured</span>
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
