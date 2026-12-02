/**
 * Campaign brief file attach (2026-12-02).
 * POST /api/v1/campaign-brief/extract — read the text of an attached
 * .pdf / .docx / .txt campaign brief and return it, so the wizard
 * can fill the Campaign informations textarea with it. The file
 * itself is never stored — the textarea content is what gets parsed
 * and saved as settings.campaign_brief, exactly as if the user had
 * pasted it.
 *
 * Honest by design: the server rejects an unreadable file, an
 * unsupported format or an empty file with the exact reason — the
 * UI shows that reason, never made-up text.
 */
import { API_URL, getToken } from './api'

export interface CampaignBriefExtract {
  text: string
  characters: number
  truncated: boolean
  format: string
  filename: string
}

export type CampaignBriefExtractResult =
  | { ok: true; text: string; characters: number; truncated: boolean; format: string; filename: string }
  | { ok: false; error: string }

export const BRIEF_FILE_MAX_BYTES = 10 * 1024 * 1024
export const BRIEF_FILE_EXTENSIONS = ['pdf', 'docx', 'txt']

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' }
  const token = getToken()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

function serverMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const message = (body as { message?: unknown }).message
    if (typeof message === 'string' && message.trim() !== '') return message
  }
  return fallback
}

/** POST /api/v1/campaign-brief/extract — extract a brief file's text. */
export async function extractCampaignBriefFile(file: File): Promise<CampaignBriefExtractResult> {
  if (!getToken()) return { ok: false, error: 'Sign in to attach a brief file.' }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (ext === 'doc') {
    return {
      ok: false,
      error: 'Old .doc files are not supported — save the brief as .docx or .pdf and attach that instead.',
    }
  }
  if (!BRIEF_FILE_EXTENSIONS.includes(ext)) {
    return { ok: false, error: 'Only .pdf, .docx or .txt files can be read as a campaign brief.' }
  }
  if (file.size > BRIEF_FILE_MAX_BYTES) {
    return { ok: false, error: 'That file is larger than 10 MB.' }
  }
  try {
    const form = new FormData()
    form.append('file', file)
    const res = await fetch(`${API_URL}/campaign-brief/extract`, {
      method: 'POST',
      headers: authHeaders(),
      body: form,
    })
    const body: unknown = await res.json().catch(() => null)
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `Could not read the file (HTTP ${res.status})`) }
    }
    const data = body as { text?: unknown; characters?: unknown; truncated?: unknown; format?: unknown; filename?: unknown }
    if (typeof data.text !== 'string') {
      return { ok: false, error: 'The server did not return the extracted text.' }
    }
    return {
      ok: true,
      text: data.text,
      characters: typeof data.characters === 'number' ? data.characters : data.text.length,
      truncated: data.truncated === true,
      format: typeof data.format === 'string' ? data.format : ext,
      filename: typeof data.filename === 'string' ? data.filename : file.name,
    }
  } catch {
    return { ok: false, error: 'Backend is not reachable.' }
  }
}
