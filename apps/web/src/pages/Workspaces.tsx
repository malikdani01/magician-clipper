/**
 * Batch 23 (2026-11-30): Workspaces page (new).
 *
 * List my workspaces (with my role badge), create one, and manage
 * each workspace: its members (invite by email + role, change a
 * member's role, remove a member), rename, and delete. The server
 * enforces the honest guards on delete (owner only, and so on) —
 * a refusal comes back as the server's message, never a silent
 * success. An invite link (?invite=<token>) shows an Accept card.
 *
 * Honest empty states everywhere: no workspaces → "No workspaces
 * yet"; no members → "No members yet". A failed load is shown as
 * an error, never as an empty list.
 */
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ChevronDown, Loader2, Trash2, Users } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import {
  acceptInvitation,
  addWorkspaceMember,
  createWorkspace,
  deleteWorkspace,
  listWorkspaceMembers,
  listWorkspaces,
  removeWorkspaceMember,
  updateWorkspace,
  updateWorkspaceMemberRole,
  type Workspace,
  type WorkspaceMember,
} from '../lib/workspaces'
import { usePreferences } from '../state/preferences'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

const ROLES: { value: string; label: string }[] = [
  { value: 'admin', label: 'Admin' },
  { value: 'editor', label: 'Editor' },
  { value: 'member', label: 'Member' },
]

function roleBadgeClass(role: string | null): string {
  if (role === 'owner') return 'border-amber-500/40 bg-amber-500/10 text-amber-300'
  if (role === 'admin') return 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
  return 'border-ink-border bg-ink-panel2 text-[var(--color-text-muted)]'
}

function formatDate(value: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleDateString()
}

function WorkspaceCard({
  workspace,
  onChanged,
}: {
  workspace: Workspace
  onChanged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [members, setMembers] = useState<WorkspaceMember[]>([])
  const [membersLoaded, setMembersLoaded] = useState(false)
  const [membersError, setMembersError] = useState<string | null>(null)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('member')
  const [inviting, setInviting] = useState(false)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [inviteMessage, setInviteMessage] = useState<string | null>(null)
  const [renameName, setRenameName] = useState(workspace.name)
  const [renaming, setRenaming] = useState(false)
  const [renameError, setRenameError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [memberError, setMemberError] = useState<string | null>(null)
  const [updatingRoleId, setUpdatingRoleId] = useState<number | string | null>(null)
  const [removingId, setRemovingId] = useState<number | string | null>(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState<number | string | null>(null)

  async function refreshMembers() {
    try {
      setMembers(await listWorkspaceMembers(workspace.id))
      setMembersError(null)
    } catch (e) {
      setMembersError(e instanceof Error ? e.message : 'Members could not be loaded.')
    } finally {
      setMembersLoaded(true)
    }
  }

  function toggleOpen() {
    const next = !open
    setOpen(next)
    if (next && !membersLoaded) void refreshMembers()
  }

  async function invite() {
    const email = inviteEmail.trim()
    if (!email) return
    setInviteError(null)
    setInviteMessage(null)
    setInviting(true)
    const result = await addWorkspaceMember(workspace.id, email, inviteRole)
    setInviting(false)
    if (!result.ok) {
      setInviteError(result.error ?? 'Could not invite that member.')
      return
    }
    setInviteEmail('')
    setInviteMessage(
      result.member
        ? `${result.member.email ?? email} invited as ${result.member.role}.`
        : `${email} invited.`,
    )
    void refreshMembers()
  }

  async function changeRole(member: WorkspaceMember, role: string) {
    if (role === member.role) return
    setMemberError(null)
    setUpdatingRoleId(member.user_id)
    const result = await updateWorkspaceMemberRole(workspace.id, member.user_id, role)
    setUpdatingRoleId(null)
    if (!result.ok) {
      setMemberError(result.error ?? 'Could not change that role.')
      return
    }
    void refreshMembers()
  }

  async function removeMember(member: WorkspaceMember) {
    setMemberError(null)
    setRemovingId(member.user_id)
    const result = await removeWorkspaceMember(workspace.id, member.user_id)
    setRemovingId(null)
    setConfirmRemoveId(null)
    if (!result.ok) {
      setMemberError(result.error ?? 'Could not remove that member.')
      return
    }
    void refreshMembers()
  }

  async function rename() {
    const name = renameName.trim()
    if (!name || name === workspace.name) return
    setRenameError(null)
    setRenaming(true)
    const result = await updateWorkspace(workspace.id, { name })
    setRenaming(false)
    if (!result.ok) {
      setRenameError(result.error ?? 'Could not rename the workspace.')
      return
    }
    onChanged()
  }

  async function remove() {
    setDeleteError(null)
    setDeleting(true)
    const result = await deleteWorkspace(workspace.id)
    setDeleting(false)
    setConfirmDelete(false)
    if (!result.ok) {
      setDeleteError(result.error ?? 'Could not delete the workspace.')
      return
    }
    onChanged()
  }

  return (
    <li className="rounded-2xl border border-ink-border bg-ink-panel p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <button type="button" onClick={toggleOpen} aria-expanded={open} className="min-w-0 flex-1 text-left">
          <span className="flex flex-wrap items-center gap-2">
            <span className="truncate text-base font-semibold text-white">{workspace.name}</span>
            {workspace.role ? (
              <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold capitalize ${roleBadgeClass(workspace.role)}`}>
                {workspace.role}
              </span>
            ) : null}
            <ChevronDown
              aria-hidden="true"
              className={`h-4 w-4 shrink-0 text-[var(--color-text-muted)] transition-transform ${open ? 'rotate-180' : ''}`}
            />
          </span>
          <span className="mt-0.5 block text-xs text-[var(--color-text-muted)]">
            {workspace.members_count != null
              ? `${workspace.members_count} member${workspace.members_count === 1 ? '' : 's'}`
              : 'Members — open to see them'}
            {` · Created ${formatDate(workspace.created_at)}`}
          </span>
        </button>
        {confirmDelete ? (
          <button
            type="button"
            onClick={() => void remove()}
            disabled={deleting}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting ? 'Deleting…' : 'Confirm delete'}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setConfirmDelete(true)}
            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        )}
      </div>
      {deleteError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{deleteError}</p>
      ) : null}

      {open ? (
        <div className="mt-4 border-t border-ink-border/60 pt-4">
          {/* Rename */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1 text-sm font-medium text-white" htmlFor={`rename-${workspace.id}`}>
              Workspace name
              <input
                id={`rename-${workspace.id}`}
                type="text"
                value={renameName}
                onChange={(e) => setRenameName(e.target.value)}
                className={inputClass}
              />
            </label>
            <button
              type="button"
              onClick={() => void rename()}
              disabled={renaming || renameName.trim() === '' || renameName.trim() === workspace.name}
              className="rounded-xl border border-ink-border bg-ink-panel2 px-4 py-2.5 text-sm font-semibold text-white hover:bg-ink-border disabled:cursor-not-allowed disabled:opacity-50"
            >
              {renaming ? 'Renaming…' : 'Rename'}
            </button>
          </div>
          {renameError ? (
            <p role="alert" className="mt-2 text-sm text-red-300">{renameError}</p>
          ) : null}

          {/* Members */}
          <h3 className="mt-5 text-sm font-semibold text-white">Members</h3>
          {!membersLoaded ? (
            <p className="mt-2 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading members…
            </p>
          ) : membersError ? (
            <p role="alert" className="mt-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
              {membersError}
            </p>
          ) : members.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--color-text-muted)]">No members yet.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {members.map((member) => (
                <li key={String(member.user_id)} className="flex flex-wrap items-center gap-3 rounded-xl bg-ink-panel2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">
                      {member.name ?? member.email ?? `User ${member.user_id}`}
                    </p>
                    {member.email && member.name ? (
                      <p className="truncate text-xs text-[var(--color-text-muted)]">{member.email}</p>
                    ) : null}
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--color-text-muted)]">
                    Role
                    <select
                      value={member.role}
                      disabled={updatingRoleId === member.user_id || member.role === 'owner'}
                      onChange={(e) => void changeRole(member, e.target.value)}
                      aria-label={`Role for ${member.email ?? member.name ?? member.user_id}`}
                      className="rounded-lg border border-ink-border bg-ink-panel px-2 py-1.5 text-xs text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <option value="owner" disabled>Owner</option>
                      {ROLES.map((r) => (
                        <option key={r.value} value={r.value}>{r.label}</option>
                      ))}
                    </select>
                  </label>
                  {member.role === 'owner' ? (
                    <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${roleBadgeClass('owner')}`}>
                      Owner
                    </span>
                  ) : confirmRemoveId === member.user_id ? (
                    <button
                      type="button"
                      onClick={() => void removeMember(member)}
                      disabled={removingId === member.user_id}
                      className="rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {removingId === member.user_id ? 'Removing…' : 'Confirm remove'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmRemoveId(member.user_id)}
                      className="rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel"
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {memberError ? (
            <p role="alert" className="mt-2 text-sm text-red-300">{memberError}</p>
          ) : null}

          {/* Invite by email */}
          <h3 className="mt-5 text-sm font-semibold text-white">Invite a member</h3>
          <p className="mt-1 text-xs text-[var(--color-text-muted)]">
            Invite by email — the server sends the invite; the new member joins from the link in it.
          </p>
          <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block flex-1 text-sm font-medium text-white" htmlFor={`invite-${workspace.id}`}>
              Email
              <input
                id={`invite-${workspace.id}`}
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="teammate@example.com"
                className={inputClass}
              />
            </label>
            <label className="block text-sm font-medium text-white" htmlFor={`invite-role-${workspace.id}`}>
              Role
              <select
                id={`invite-role-${workspace.id}`}
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value)}
                className="mt-2 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white"
              >
                {ROLES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </label>
            <button
              type="button"
              onClick={() => void invite()}
              disabled={inviting || inviteEmail.trim() === ''}
              className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {inviting ? 'Inviting…' : 'Invite'}
            </button>
          </div>
          {inviteError ? (
            <p role="alert" className="mt-2 text-sm text-red-300">{inviteError}</p>
          ) : null}
          {inviteMessage ? (
            <p className="mt-2 text-sm text-emerald-300">{inviteMessage}</p>
          ) : null}
        </div>
      ) : null}
    </li>
  )
}

export function WorkspacesPage() {
  const { t } = usePreferences()
  const [searchParams, setSearchParams] = useSearchParams()
  const inviteToken = searchParams.get('invite') ?? ''

  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createMessage, setCreateMessage] = useState<string | null>(null)

  const [accepting, setAccepting] = useState(false)
  const [acceptError, setAcceptError] = useState<string | null>(null)
  const [acceptMessage, setAcceptMessage] = useState<string | null>(null)

  async function refresh() {
    try {
      setWorkspaces(await listWorkspaces())
      setLoadError(null)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Workspaces could not be loaded.')
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function create() {
    const trimmed = name.trim()
    if (!trimmed) return
    setCreateError(null)
    setCreateMessage(null)
    setCreating(true)
    const result = await createWorkspace(trimmed)
    setCreating(false)
    if (!result.ok) {
      setCreateError(result.error ?? 'Could not create the workspace.')
      return
    }
    setName('')
    setCreateMessage(
      result.workspace ? `Workspace “${result.workspace.name}” created.` : 'Workspace created.',
    )
    void refresh()
  }

  async function accept() {
    if (!inviteToken) return
    setAcceptError(null)
    setAcceptMessage(null)
    setAccepting(true)
    const result = await acceptInvitation(inviteToken)
    setAccepting(false)
    if (!result.ok) {
      setAcceptError(result.error ?? 'Could not accept that invite.')
      return
    }
    setAcceptMessage(
      result.workspace
        ? `Invite accepted — you joined “${result.workspace.name}”.`
        : 'Invite accepted — the workspace is in the list below.',
    )
    setSearchParams({}, { replace: true })
    void refresh()
  }

  return (
    <div>
      <PageHeader
        title={t('workspacesTitle')}
        subtitle={t('workspacesSubtitle')}
        icon={<Users className="h-5 w-5" />}
      />

      {inviteToken ? (
        <section className="mb-4 rounded-2xl border border-ink-border bg-ink-panel p-6">
          <h2 className="text-lg font-semibold text-white">Workspace invite</h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">
            You were invited to join a workspace. Accept it to see it in the list below.
          </p>
          {acceptError ? (
            <p role="alert" className="mt-3 text-sm text-red-300">{acceptError}</p>
          ) : null}
          {acceptMessage ? (
            <p className="mt-3 text-sm text-emerald-300">{acceptMessage}</p>
          ) : null}
          <button
            type="button"
            onClick={() => void accept()}
            disabled={accepting || acceptMessage !== null}
            className="mt-4 rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {accepting ? 'Accepting…' : 'Accept invite'}
          </button>
        </section>
      ) : null}

      {/* Create a workspace. */}
      <section className="rounded-2xl border border-ink-border bg-ink-panel p-6">
        <h2 className="text-lg font-semibold text-white">Create a workspace</h2>
        <p className="mt-1 text-sm text-[var(--color-text-muted)]">
          Give the workspace a name — you become its owner and can invite members below.
        </p>
        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end">
          <label className="block flex-1 text-sm font-medium text-white" htmlFor="workspace-name">
            Workspace name
            <input
              id="workspace-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. My team"
              className={inputClass}
            />
          </label>
          <button
            type="button"
            onClick={() => void create()}
            disabled={creating || name.trim() === ''}
            className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {creating ? 'Creating…' : 'Create workspace'}
          </button>
        </div>
        {createError ? (
          <p role="alert" className="mt-3 text-sm text-red-300">{createError}</p>
        ) : null}
        {createMessage ? (
          <p className="mt-3 text-sm text-emerald-300">{createMessage}</p>
        ) : null}
      </section>

      {/* My workspaces. */}
      <section className="mt-4">
        <h2 className="text-lg font-semibold text-white">My workspaces</h2>
        {!loaded ? (
          <p className="mt-3 flex items-center gap-2 text-sm text-[var(--color-text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading workspaces…
          </p>
        ) : loadError ? (
          <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-300">
            {loadError}
          </p>
        ) : workspaces.length === 0 ? (
          <p className="mt-3 rounded-2xl border border-ink-border bg-ink-panel p-6 text-sm text-[var(--color-text-muted)]">
            No workspaces yet — create one above, or accept an invite link to join a team&apos;s workspace.
          </p>
        ) : (
          <ul className="mt-3 space-y-4">
            {workspaces.map((workspace) => (
              <WorkspaceCard key={String(workspace.id)} workspace={workspace} onChanged={() => void refresh()} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
