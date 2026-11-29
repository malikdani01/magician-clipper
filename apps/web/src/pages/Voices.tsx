/**
 * Batch 22 (2026-11-29): Voices page (new).
 *
 * Cloned voices library: list from GET /api/v1/voices (name,
 * provider, sample playback via sample_url, delete with confirm),
 * add/clone form (name + reference audio upload, POST /api/v1/voices),
 * a TTS voice picker (GET /api/v1/voices/tts-options — Gemini preset
 * voices + cloned voices), and the voice-clone key settings card
 * (GET/PATCH /api/v1/settings/voice-clone, key write-only with a
 * has_key indicator + Test button).
 *
 * Honest empty states everywhere: no key → "No voice-clone key saved
 * yet — add one to clone voices"; no voices → "No cloned voices yet".
 * No voice is ever invented here — an empty list is shown as empty,
 * and a failed load is shown as an error, never as an empty list.
 */
import { useEffect, useState } from 'react'
import { AudioLines, KeyRound, Loader2, Mic, Trash2 } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import {
  createVoice,
  deleteVoice,
  getVoiceCloneSettings,
  listTtsOptions,
  listVoices,
  saveVoiceCloneSettings,
  testVoiceCloneSettings,
  type ClonedVoice,
  type TtsVoiceOption,
} from '../lib/voices'
import { usePreferences } from '../state/preferences'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

function formatDate(value: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString()
}

export function VoicesPage() {
  const { t } = usePreferences()

  // Voice-clone key settings.
  const [hasKey, setHasKey] = useState<boolean | null>(null)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [apiKey, setApiKey] = useState('')
  const [savingKey, setSavingKey] = useState(false)
  const [keyMessage, setKeyMessage] = useState<string | null>(null)
  const [keySaveError, setKeySaveError] = useState<string | null>(null)
  const [testingKey, setTestingKey] = useState(false)
  const [keyTestResult, setKeyTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  // Cloned voices.
  const [voices, setVoices] = useState<ClonedVoice[]>([])
  const [voicesLoaded, setVoicesLoaded] = useState(false)
  const [voicesError, setVoicesError] = useState<string | null>(null)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | string | null>(null)
  const [deletingId, setDeletingId] = useState<number | string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Clone form.
  const [name, setName] = useState('')
  const [provider, setProvider] = useState('elevenlabs')
  const [referenceAudio, setReferenceAudio] = useState<File | null>(null)
  const [cloning, setCloning] = useState(false)
  const [cloneError, setCloneError] = useState<string | null>(null)
  const [cloneMessage, setCloneMessage] = useState<string | null>(null)

  // TTS voice picker.
  const [ttsOptions, setTtsOptions] = useState<TtsVoiceOption[]>([])
  const [ttsLoaded, setTtsLoaded] = useState(false)
  const [ttsError, setTtsError] = useState<string | null>(null)
  const [selectedTtsId, setSelectedTtsId] = useState<string | null>(null)

  async function refreshVoices() {
    try {
      setVoices(await listVoices())
      setVoicesError(null)
    } catch (e) {
      setVoicesError(e instanceof Error ? e.message : 'Could not load voices.')
    } finally {
      setVoicesLoaded(true)
    }
  }

  useEffect(() => {
    let cancelled = false
    getVoiceCloneSettings()
      .then((settings) => {
        if (!cancelled) setHasKey(settings.has_key)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setKeyError(e instanceof Error ? e.message : 'Could not load voice-clone settings.')
        }
      })
    void refreshVoices()
    listTtsOptions()
      .then((options) => {
        if (!cancelled) setTtsOptions(options)
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setTtsError(e instanceof Error ? e.message : 'Could not load voice options.')
        }
      })
      .finally(() => {
        if (!cancelled) setTtsLoaded(true)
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
    const result = await saveVoiceCloneSettings(apiKey.trim())
    setSavingKey(false)
    if (!result.ok) {
      setKeySaveError(result.error ?? 'Could not save the voice-clone key.')
      return
    }
    setApiKey('')
    setHasKey(result.settings?.has_key ?? true)
    setKeyMessage('Voice-clone key saved.')
  }

  async function testKey() {
    setKeyTestResult(null)
    setTestingKey(true)
    const result = await testVoiceCloneSettings()
    setTestingKey(false)
    setKeyTestResult(result)
  }

  async function clone() {
    if (name.trim() === '' || !referenceAudio) return
    setCloneError(null)
    setCloneMessage(null)
    setCloning(true)
    const result = await createVoice(name.trim(), provider.trim() || 'elevenlabs', referenceAudio)
    setCloning(false)
    if (!result.ok) {
      setCloneError(result.error ?? 'Could not clone the voice.')
      return
    }
    setName('')
    setReferenceAudio(null)
    setCloneMessage(
      result.voice
        ? `Voice “${result.voice.name}” cloned.`
        : 'Voice cloned — it will appear in the list below.',
    )
    void refreshVoices()
    // The TTS picker includes cloned voices, so refresh it too.
    listTtsOptions()
      .then((options) => setTtsOptions(options))
      .catch(() => {
        // The list above already refreshed; a stale picker is not fatal.
      })
  }

  async function remove(id: number | string) {
    setDeleteError(null)
    setDeletingId(id)
    const result = await deleteVoice(id)
    setDeletingId(null)
    setConfirmDeleteId(null)
    if (!result.ok) {
      setDeleteError(result.error ?? 'Could not delete the voice.')
      return
    }
    void refreshVoices()
    // The TTS picker includes cloned voices (by provider voice_id,
    // not the row id), so re-fetch it instead of filtering locally.
    listTtsOptions()
      .then((options) => setTtsOptions(options))
      .catch(() => {
        // The list above already refreshed; a stale picker is not fatal.
      })
  }

  return (
    <div>
      <PageHeader
        title={t('voicesTitle')}
        subtitle={t('voicesSubtitle')}
        icon={<Mic className="h-5 w-5" />}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Voice-clone key settings. */}
        <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <KeyRound className="h-5 w-5" />
            Voice-clone key
          </h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Cloning a voice needs your voice-clone provider key. The key is stored encrypted
            and never shown again — this field only overwrites it when you type a new one.
          </p>
          {keyError ? (
            <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              {keyError}
            </p>
          ) : hasKey === null ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading voice-clone settings…
            </p>
          ) : hasKey ? (
            <p className="mt-3 text-sm text-emerald-300">
              Voice-clone key saved — type a new one below to replace it.
            </p>
          ) : (
            <p className="mt-3 text-sm text-[var(--color-text-muted)]">
              No voice-clone key saved yet — add one to clone voices.
            </p>
          )}
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="voice-clone-key">
            Voice-clone API key
            <input
              id="voice-clone-key"
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                hasKey ? 'Key saved — type a new one to replace it' : 'Paste your voice-clone API key'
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

        {/* Clone a voice. */}
        <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <AudioLines className="h-5 w-5" />
            Clone a voice
          </h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            Give the voice a name and upload a short, clean reference recording of it — a
            minute of clear speech works best. The clone then appears in the list below and
            in the text-to-speech picker.
          </p>
          {!hasKey ? (
            <p className="mt-3 text-sm text-[var(--color-text-muted)]">
              No voice-clone key saved yet — add one to clone voices.
            </p>
          ) : null}
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="clone-voice-name">
            Voice name
            <input
              id="clone-voice-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My narration voice"
              className={inputClass}
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="clone-voice-provider">
            Provider
            <input
              id="clone-voice-provider"
              type="text"
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              placeholder="elevenlabs"
              className={inputClass}
            />
          </label>
          <label className="mt-4 block text-sm font-medium text-white" htmlFor="clone-voice-audio">
            Reference audio
            <input
              id="clone-voice-audio"
              type="file"
              accept="audio/*"
              onChange={(e) => setReferenceAudio(e.target.files?.[0] ?? null)}
              className="mt-2 block w-full text-sm text-[var(--color-text-muted)] file:mr-3 file:rounded-xl file:border file:border-ink-border file:bg-ink-panel2 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white"
            />
            <span className="mt-1 block text-xs text-[var(--color-text-muted)]">
              {referenceAudio
                ? `Selected: ${referenceAudio.name}`
                : 'An audio file (mp3, wav, m4a…) with clear speech.'}
            </span>
          </label>
          {cloneError ? (
            <p role="alert" className="mt-3 text-sm text-red-300">{cloneError}</p>
          ) : null}
          {cloneMessage ? (
            <p className="mt-3 text-sm text-emerald-300">{cloneMessage}</p>
          ) : null}
          <div className="mt-4">
            <button
              type="button"
              onClick={() => void clone()}
              disabled={cloning || name.trim() === '' || !referenceAudio || !hasKey}
              className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {cloning ? 'Cloning…' : 'Clone voice'}
            </button>
          </div>
        </section>
      </div>

      {/* Cloned voices library. */}
      <section className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-6">
        <h2 className="text-lg font-semibold text-white">Cloned voices</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Your cloned voices. Play the sample to check one, or delete a voice you no longer use.
        </p>
        {!voicesLoaded ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading voices…
          </p>
        ) : voicesError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
            {voicesError}
          </p>
        ) : voices.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-text-muted)]">No cloned voices yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {voices.map((voice) => (
              <li key={String(voice.id)} className="rounded-xl bg-ink-panel2 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-white">{voice.name}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
                      {voice.provider}
                      {voice.voice_id ? ` · ${voice.voice_id}` : ''}
                      {` · Added ${formatDate(voice.created_at)}`}
                    </p>
                    {voice.sample_url ? (
                      <audio controls preload="none" src={voice.sample_url} className="mt-2 w-full max-w-md" />
                    ) : (
                      <p className="mt-2 text-xs text-[var(--color-text-muted)]">
                        No sample recording available for this voice.
                      </p>
                    )}
                  </div>
                  {confirmDeleteId === voice.id ? (
                    <button
                      type="button"
                      onClick={() => void remove(voice.id)}
                      disabled={deletingId === voice.id}
                      className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {deletingId === voice.id ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(voice.id)}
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

      {/* TTS voice picker. */}
      <section className="mt-4 rounded-2xl border border-ink-border bg-ink-panel p-6">
        <h2 className="text-lg font-semibold text-white">Text-to-speech voices</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Pick a voice for narration — Gemini preset voices and your cloned voices, straight
          from the server. Your pick is highlighted below.
        </p>
        {!ttsLoaded ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading voice options…
          </p>
        ) : ttsError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
            {ttsError}
          </p>
        ) : ttsOptions.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--color-text-muted)]">
            No voices available yet — save a voice-clone key or clone a voice above.
          </p>
        ) : (
          <ul className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {ttsOptions.map((option) => {
              const selected = selectedTtsId === option.id
              return (
                <li key={option.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedTtsId(option.id)}
                    aria-pressed={selected}
                    className={`w-full rounded-xl border px-3 py-2.5 text-left text-sm ${
                      selected
                        ? 'border-brand bg-brand/10 text-white'
                        : 'border-ink-border bg-ink-panel2 text-white hover:bg-ink-border'
                    }`}
                  >
                    <span className="block font-semibold">{option.label}</span>
                    <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
                      {option.provider}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
