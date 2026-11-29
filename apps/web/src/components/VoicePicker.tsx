/**
 * Batch 22 (2026-11-29): voice pickers for the wizard (Step 2
 * "Voice & background") — thin views over lib/voices.ts, which
 * Agent 1 owns. No fetching here except through those wrappers;
 * no voice is ever invented — an empty list is shown honestly
 * as empty, with a link to the Voices page for clones.
 */
import { Link } from 'react-router-dom'
import { Dropdown } from './Dropdown'
import type { ClonedVoice, TtsVoiceOption } from '../lib/voices'

/**
 * TTS voice picker (voiceover). The empty value means "Default
 * (Kore)" — the backend's default when a job sends no
 * voiceover_voice (see JobController). Cloned voices ride in the
 * same list with their own name as the label.
 */
export function VoicePicker({
  value,
  onChange,
  voices,
  disabled = false,
}: {
  value: string
  onChange: (value: string) => void
  voices: TtsVoiceOption[]
  disabled?: boolean
}) {
  return (
    <Dropdown
      value={value}
      ariaLabel="Voiceover voice"
      disabled={disabled}
      options={[
        { value: '', label: 'Default voice (Kore)' },
        ...voices.map((v) => ({ value: v.id, label: v.label })),
      ]}
      onChange={onChange}
    />
  )
}

/**
 * Voice-clone picker (overdub). The value sent with the job is the
 * clone's provider voice_id — that is what a job's voice_clone_id
 * carries (see ClonedVoiceController::ttsOptions); the row id is
 * only a fallback when a clone has no provider id yet.
 */
export function VoiceClonePicker({
  value,
  onChange,
  voices,
  loading,
  error,
}: {
  value: string
  onChange: (value: string) => void
  voices: ClonedVoice[]
  loading: boolean
  error: string | null
}) {
  if (loading) {
    return (
      <p className="text-xs text-[var(--color-text-muted)]">Loading cloned voices…</p>
    )
  }
  if (error) {
    return (
      <p role="alert" className="text-xs text-red-400">
        {error}
      </p>
    )
  }
  if (voices.length === 0) {
    return (
      <p className="text-xs text-[var(--color-text-muted)]">
        No cloned voices yet — add one on the{' '}
        <Link to="/voices" className="font-medium text-white underline">
          Voices page
        </Link>
        .
      </p>
    )
  }
  return (
    <Dropdown
      value={value}
      ariaLabel="Voice clone for overdub"
      options={[
        { value: '', label: 'No voice clone' },
        ...voices.map((v) => ({
          value: v.voice_id ?? String(v.id),
          label: v.name,
        })),
      ]}
      onChange={onChange}
    />
  )
}
