/**
 * Batch 19 (2026-11-29): Stock Footage settings form (Settings → Stock Footage).
 *
 * The user pastes their OWN free Pexels API key (pexels.com/api —
 * one free key per account). The key is stored ENCRYPTED on the
 * backend and is never shown again — the field only overwrites it
 * when the user types a new one.
 *
 * "Test connection" really searches Pexels with the saved key and
 * reports the real outcome (a wrong key comes back as a clear
 * error, never a fake "OK"). B-roll stays OFF per job until the
 * user turns it on in the wizard — this page only stores the key.
 */
import { useEffect, useState } from 'react'
import { Film, Loader2 } from 'lucide-react'
import { getStockFootage, saveStockFootage, testStockFootage } from '../lib/stockFootage'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

export function StockFootageForm() {
  const [apiKey, setApiKey] = useState('')
  const [keySaved, setKeySaved] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    getStockFootage()
      .then((saved) => {
        if (cancelled || !saved) return
        setKeySaved(saved.api_key_saved)
        setEnabled(saved.enabled)
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Could not load stock footage settings.')
      })
      .finally(() => {
        if (!cancelled) setLoaded(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  async function save() {
    setSaveMessage(null)
    setSaveError(null)
    setTestResult(null)
    setSaving(true)
    const result = await saveStockFootage({ api_key: apiKey, enabled })
    setSaving(false)
    if (!result.ok) {
      setSaveError(result.error ?? 'Could not save stock footage settings.')
      return
    }
    if (apiKey.trim() !== '') setKeySaved(true)
    setApiKey('')
    setSaveMessage('Stock footage settings saved.')
  }

  async function test() {
    setTestResult(null)
    setTesting(true)
    const result = await testStockFootage()
    setTesting(false)
    setTestResult(result)
  }

  if (!loaded) {
    return <p className="text-sm text-[var(--color-text-muted)]">Loading stock footage settings…</p>
  }

  return (
    <div className="max-w-lg">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
        <Film className="h-5 w-5" />
        Stock Footage
      </h2>
      <p className="mt-1 text-sm text-[var(--color-text-muted)]">
        B-roll uses free stock footage from Pexels. Get a free API key at{' '}
        <a
          href="https://www.pexels.com/api/"
          target="_blank"
          rel="noreferrer"
          className="underline hover:text-white"
        >
          pexels.com/api
        </a>{' '}
        and paste it here — one-time setup. The key is stored encrypted and never shown again.
        Without a key, B-roll jobs render without stock footage and the job note says so.
      </p>
      {loadError ? (
        <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {loadError}
        </p>
      ) : null}

      <label className="mt-4 block text-sm font-medium text-white" htmlFor="stock-api-key">
        Pexels API key
        <input
          id="stock-api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder={keySaved ? 'Key saved — type a new one to replace it' : 'Paste your free Pexels API key'}
          className={inputClass}
        />
      </label>

      <label className="mt-4 flex cursor-pointer items-center gap-3 text-sm text-white">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) => setEnabled(e.target.checked)}
          className="h-4 w-4 accent-[var(--color-brand)]"
        />
        Enable stock footage (B-roll)
      </label>
      <p className="mt-1 text-xs text-[var(--color-text-muted)]">
        Turning this off disables B-roll for all jobs even when the wizard toggle is on.
      </p>

      {saveError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{saveError}</p>
      ) : null}
      {saveMessage ? (
        <p className="mt-3 text-sm text-emerald-300">{saveMessage}</p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || (!keySaved && apiKey.trim() === '')}
          className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button
          type="button"
          onClick={() => void test()}
          disabled={testing || !keySaved}
          className="flex items-center gap-2 rounded-xl border border-ink-border px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {testing ? 'Testing…' : 'Test connection'}
        </button>
      </div>
      {testResult ? (
        <p
          role="status"
          className={`mt-3 rounded-xl border px-3 py-2 text-sm ${
            testResult.ok
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
              : 'border-red-500/40 bg-red-500/10 text-red-200'
          }`}
        >
          {testResult.message}
        </p>
      ) : null}
      {!keySaved ? (
        <p className="mt-3 text-xs text-[var(--color-text-muted)]">
          No key saved yet — B-roll will fall back to no stock footage until you add one.
        </p>
      ) : null}
    </div>
  )
}
