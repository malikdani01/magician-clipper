/**
 * Batch 20 (2026-11-29): API Keys settings form (Settings → API Keys).
 *
 * Keys are scoped Sanctum tokens for the public API — create jobs
 * and read projects/jobs/clips from code (Zapier, Make, n8n, or a
 * script). The plaintext key is shown EXACTLY ONCE after creation:
 * the page shows it in a highlighted box with a Copy button and a
 * clear warning, because it can never be retrieved again. The list
 * never contains a key value, and revoking a key kills it at once.
 * Session/login tokens are never listed or revoked here.
 *
 * The docs block at the bottom is the honest in-app API reference:
 * base URL, auth header, endpoints, rate limits, and a curl example
 * using the real base URL — no fake endpoints.
 */
import { useEffect, useState } from 'react'
import { Check, Copy, KeyRound } from 'lucide-react'
import { API_URL } from '../lib/api'
import {
  API_KEY_SCOPES,
  API_KEY_SCOPE_LABELS,
  createApiKey,
  listApiKeys,
  revokeApiKey,
  type ApiKey,
  type ApiKeyScope,
} from '../lib/apiKeys'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

function formatDate(value: string | null): string {
  if (!value) return 'Never used'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString()
}

export function ApiKeysForm() {
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<ApiKeyScope[]>(['jobs:read', 'clips:read', 'projects:read'])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [newKey, setNewKey] = useState<{ label: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null)
  const [revokeError, setRevokeError] = useState<string | null>(null)
  const [revokingId, setRevokingId] = useState<number | null>(null)

  async function refresh() {
    try {
      setKeys(await listApiKeys())
      setLoadError(null)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load API keys.')
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toggleScope(scope: ApiKeyScope) {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    )
  }

  async function create() {
    if (name.trim() === '' || scopes.length === 0) return
    setCreateError(null)
    setNewKey(null)
    setCopied(false)
    setCreating(true)
    const result = await createApiKey(name.trim(), scopes)
    setCreating(false)
    if (!result.ok || !result.plainTextToken || !result.key) {
      setCreateError(result.error ?? 'Could not create the API key.')
      return
    }
    setNewKey({ label: result.key.name, token: result.plainTextToken })
    setName('')
    void refresh()
  }

  async function revoke(id: number) {
    setRevokeError(null)
    setRevokingId(id)
    const result = await revokeApiKey(id)
    setRevokingId(null)
    setConfirmRevokeId(null)
    if (!result.ok) {
      setRevokeError(result.error ?? 'Could not revoke the key.')
      return
    }
    void refresh()
  }

  async function copyToken() {
    if (!newKey) return
    try {
      await navigator.clipboard.writeText(newKey.token)
      setCopied(true)
    } catch {
      // Clipboard unavailable — the key is still visible to copy by hand.
    }
  }

  if (!loaded) {
    return <p className="text-sm text-[var(--color-text-muted)]">Loading API keys…</p>
  }

  return (
    <div className="max-w-2xl">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
        <KeyRound className="h-5 w-5" />
        API Keys
      </h2>
      <p className="mt-1 text-sm text-[var(--color-text-muted)]">
        Use the public API to create jobs and read projects, jobs and clips from your own code,
        Zapier, Make or n8n. Each key has only the scopes you pick, and revoking a key stops it
        immediately. Your sign-in session is never an API key — keys are separate on purpose.
      </p>
      {loadError ? (
        <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {loadError}
        </p>
      ) : null}

      {newKey ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-3"
        >
          <p className="text-sm font-semibold text-amber-200">
            Copy your new key now — it will not be shown again.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-ink-panel2 px-3 py-2 text-xs text-white">
              {newKey.token}
            </code>
            <button
              type="button"
              onClick={() => void copyToken()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel2"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">
            Key “{newKey.label}” — store it in your script or automation. If you lose it, revoke
            this key and create a new one.
          </p>
          <button
            type="button"
            onClick={() => setNewKey(null)}
            className="mt-2 text-xs font-semibold text-white underline"
          >
            I have saved it — hide the key
          </button>
        </div>
      ) : null}

      <label className="mt-4 block text-sm font-medium text-white" htmlFor="api-key-name">
        Key name
        <input
          id="api-key-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Zapier automation"
          className={inputClass}
        />
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-white">Scopes — what this key can do</legend>
        <div className="mt-2 space-y-2">
          {API_KEY_SCOPES.map((scope) => (
            <label key={scope} className="flex cursor-pointer items-center gap-3 text-sm text-white">
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={() => toggleScope(scope)}
                className="h-4 w-4 accent-[var(--color-brand)]"
              />
              <span>
                <code className="rounded bg-ink-panel2 px-1.5 py-0.5 text-xs">{scope}</code>{' '}
                <span className="text-[var(--color-text-muted)]">{API_KEY_SCOPE_LABELS[scope]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {createError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{createError}</p>
      ) : null}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating || name.trim() === '' || scopes.length === 0}
          className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create API key'}
        </button>
      </div>

      <h3 className="mt-8 text-sm font-semibold text-white">Your keys</h3>
      {keys.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--color-text-muted)]">
          No API keys yet — create one above to use the public API.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {keys.map((key) => (
            <li key={key.id} className="rounded-xl bg-ink-panel2 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">{key.name}</p>
                  <p className="mt-1 flex flex-wrap gap-1">
                    {key.scopes.map((scope) => (
                      <code key={scope} className="rounded bg-ink-panel px-1.5 py-0.5 text-[11px] text-white">
                        {scope}
                      </code>
                    ))}
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Last used: {formatDate(key.last_used_at)} · Created{' '}
                    {formatDate(key.created_at)}
                  </p>
                </div>
                {confirmRevokeId === key.id ? (
                  <button
                    type="button"
                    onClick={() => void revoke(key.id)}
                    disabled={revokingId === key.id}
                    className="shrink-0 rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200"
                  >
                    {revokingId === key.id ? 'Revoking…' : 'Confirm revoke'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmRevokeId(key.id)}
                    className="shrink-0 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel"
                  >
                    Revoke
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {revokeError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{revokeError}</p>
      ) : null}

      <details className="mt-8 rounded-xl border border-ink-border bg-ink-panel2 p-4">
        <summary className="cursor-pointer text-sm font-semibold text-white">
          Public API docs — base URL, auth, endpoints
        </summary>
        <div className="mt-3 space-y-3 text-sm text-[var(--color-text-muted)]">
          <p>
            Base URL: <code className="break-all rounded bg-ink-panel px-1.5 py-0.5 text-xs text-white">{API_URL}/public</code>
          </p>
          <p>
            Auth: send the key as a Bearer token —{' '}
            <code className="break-all rounded bg-ink-panel px-1.5 py-0.5 text-xs text-white">
              Authorization: Bearer YOUR_API_KEY
            </code>
            . Session/login tokens do not work here.
          </p>
          <p>Endpoints (all JSON, all scoped to the key&apos;s owner):</p>
          <ul className="list-disc space-y-1 pl-5">
            <li><code className="text-xs text-white">GET /public/projects</code> — list my projects (projects:read)</li>
            <li><code className="text-xs text-white">GET /public/projects/:id</code> — one project (projects:read)</li>
            <li><code className="text-xs text-white">GET /public/jobs</code> — list my jobs (jobs:read)</li>
            <li><code className="text-xs text-white">GET /public/jobs/:id</code> — one job with clips (jobs:read)</li>
            <li><code className="text-xs text-white">POST /public/jobs</code> — create a job from a link or upload (jobs:create; same rules and limits as the panel)</li>
            <li><code className="text-xs text-white">GET /public/jobs/:id/edl</code> — CMX 3600 timeline, <code className="text-xs text-white">?format=fcpxml</code> for Final Cut XML (jobs:read)</li>
            <li><code className="text-xs text-white">GET /public/clips/:id</code> — one clip with its download URL (clips:read)</li>
          </ul>
          <p>
            Limits: 60 requests per minute on reads, 6 per minute on job creation. A key with
            the wrong scope gets 403; another user&apos;s records get 403; a revoked key gets 401.
          </p>
          <p>Example — list my jobs:</p>
          <pre className="overflow-x-auto rounded-lg bg-ink-panel p-3 text-xs text-white">{`curl ${API_URL}/public/jobs \\
  -H "Authorization: Bearer YOUR_API_KEY"`}</pre>
          <p>
            Completion webhooks (job.ready / job.failed / clip.ready) live under Settings →
            Webhooks — register a URL there and the Clipper POSTs a signed JSON payload when
            the event fires.
          </p>
        </div>
      </details>
    </div>
  )
}
