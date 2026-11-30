/**
 * Batch 23 (2026-11-30): workspaces client.
 * GET/POST /api/v1/workspaces, GET/PATCH/DELETE /api/v1/workspaces/{id},
 * GET/POST/DELETE /api/v1/workspaces/{id}/members,
 * PATCH /api/v1/workspaces/{id}/members/{user},
 * POST /api/v1/invitations/{token}/accept.
 *
 * A workspace is a shared team space: the owner invites members by
 * email, each member has a role (owner / admin / member), and the
 * role badge on the list is the role the server reports — never
 * guessed here. Response envelopes are read tolerantly
 * (`workspaces` / `data` / a bare array; `workspace` / the body
 * itself for one item) because the list and single-item shapes
 * differ; a failed load throws instead of showing an empty list.
 */
import { API_URL, getToken } from './api'

export type WorkspaceRole = 'owner' | 'admin' | 'editor' | 'member'

export interface WorkspaceMember {
  /** The user's id — the {user} segment for role changes / removal. */
  user_id: number | string
  name: string | null
  email: string | null
  role: WorkspaceRole | string
}

export interface Workspace {
  id: number | string
  name: string
  role: WorkspaceRole | string | null
  members_count?: number | null
  members?: WorkspaceMember[]
  created_at: string | null
}

function authHeaders(): Record<string, string> {
  const token = getToken()
  return token ? { Authorization: `Bearer ${token}` } : {}
}

async function authed(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...authHeaders(),
      ...(init?.headers ?? {}),
    },
  })
}

function serverMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const b = body as Record<string, unknown>
    if (typeof b.message === 'string' && b.message) return b.message
    if (b.errors && typeof b.errors === 'object') {
      const first = Object.values(b.errors as Record<string, unknown>)[0]
      if (Array.isArray(first) && typeof first[0] === 'string') return first[0]
    }
  }
  return fallback
}

function asWorkspace(raw: unknown): Workspace | null {
  if (!raw || typeof raw !== 'object') return null
  const w = raw as Record<string, unknown>
  if ((typeof w.id !== 'number' && typeof w.id !== 'string') || typeof w.name !== 'string') {
    return null
  }
  return {
    id: w.id,
    name: w.name,
    role:
      typeof w.role === 'string'
        ? w.role
        : typeof w.my_role === 'string'
          ? w.my_role
          : null,
    members_count: typeof w.members_count === 'number' ? w.members_count : null,
    members: Array.isArray(w.members)
      ? (w.members.map(asMember).filter((m): m is WorkspaceMember => m !== null))
      : undefined,
    created_at: typeof w.created_at === 'string' ? w.created_at : null,
  }
}

function asMember(raw: unknown): WorkspaceMember | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const userId = m.user_id ?? m.id
  if (typeof userId !== 'number' && typeof userId !== 'string') return null
  const user = m.user && typeof m.user === 'object' ? (m.user as Record<string, unknown>) : null
  return {
    user_id: userId,
    name:
      typeof m.name === 'string'
        ? m.name
        : typeof user?.name === 'string'
          ? user.name
          : null,
    email:
      typeof m.email === 'string'
        ? m.email
        : typeof user?.email === 'string'
          ? user.email
          : null,
    role: typeof m.role === 'string' ? m.role : 'member',
  }
}

/** GET /api/v1/workspaces — my workspaces, with my role on each. */
export async function listWorkspaces(): Promise<Workspace[]> {
  const res = await authed('/workspaces')
  if (!res.ok) throw new Error(`Workspaces could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as {
    workspaces?: unknown[]
    data?: unknown[]
  } | unknown[]
  const rows = Array.isArray(body) ? body : (body.workspaces ?? body.data ?? [])
  return rows.map(asWorkspace).filter((w): w is Workspace => w !== null)
}

export interface CreateWorkspaceResult {
  ok: boolean
  workspace?: Workspace
  error?: string
}

/** POST /api/v1/workspaces — create one; the creator is its owner. */
export async function createWorkspace(name: string): Promise<CreateWorkspaceResult> {
  try {
    const res = await authed('/workspaces', {
      method: 'POST',
      body: JSON.stringify({ name }),
    })
    const body = (await res.json().catch(() => null)) as {
      workspace?: unknown
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    const workspace = asWorkspace(body?.workspace ?? body)
    return workspace ? { ok: true, workspace } : { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** GET /api/v1/workspaces/{id} — one workspace with its members. */
export async function getWorkspace(id: number | string): Promise<Workspace> {
  const res = await authed(`/workspaces/${encodeURIComponent(String(id))}`)
  if (!res.ok) throw new Error(`Workspace could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { workspace?: unknown }
  const workspace = asWorkspace(body.workspace ?? body)
  if (!workspace) throw new Error('Workspace could not be loaded — the server returned an unusable response.')
  return workspace
}

export interface WorkspaceActionResult {
  ok: boolean
  workspace?: Workspace
  error?: string
}

/** PATCH /api/v1/workspaces/{id} — rename (owner/admin only). */
export async function updateWorkspace(
  id: number | string,
  patch: { name: string },
): Promise<WorkspaceActionResult> {
  try {
    const res = await authed(`/workspaces/${encodeURIComponent(String(id))}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    const body = (await res.json().catch(() => null)) as {
      workspace?: unknown
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true, workspace: asWorkspace(body?.workspace ?? body) ?? undefined }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * DELETE /api/v1/workspaces/{id} — the server enforces the honest
 * guards (owner only, no members left, and so on); a refusal comes
 * back as the server's message, never a silent success.
 */
export async function deleteWorkspace(
  id: number | string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(`/workspaces/${encodeURIComponent(String(id))}`, {
      method: 'DELETE',
    })
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** GET /api/v1/workspaces/{id}/members — the workspace's members. */
export async function listWorkspaceMembers(
  id: number | string,
): Promise<WorkspaceMember[]> {
  const res = await authed(`/workspaces/${encodeURIComponent(String(id))}/members`)
  if (!res.ok) throw new Error(`Members could not be loaded (HTTP ${res.status}).`)
  const body = (await res.json()) as { members?: unknown[]; data?: unknown[] } | unknown[]
  const rows = Array.isArray(body) ? body : (body.members ?? body.data ?? [])
  return rows.map(asMember).filter((m): m is WorkspaceMember => m !== null)
}

export interface AddMemberResult {
  ok: boolean
  member?: WorkspaceMember
  error?: string
}

/**
 * POST /api/v1/workspaces/{id}/members — invite a member by email
 * (the server sends the invite; an unknown email is refused by
 * the server, never invented here as a member).
 */
export async function addWorkspaceMember(
  id: number | string,
  email: string,
  role: string,
): Promise<AddMemberResult> {
  try {
    const res = await authed(`/workspaces/${encodeURIComponent(String(id))}/members`, {
      method: 'POST',
      body: JSON.stringify({ email, role }),
    })
    const body = (await res.json().catch(() => null)) as {
      member?: unknown
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true, member: asMember(body?.member ?? body) ?? undefined }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** PATCH /api/v1/workspaces/{id}/members/{user} — change a member's role. */
export async function updateWorkspaceMemberRole(
  id: number | string,
  userId: number | string,
  role: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(
      `/workspaces/${encodeURIComponent(String(id))}/members/${encodeURIComponent(String(userId))}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
    )
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/** DELETE /api/v1/workspaces/{id}/members — remove a member. */
export async function removeWorkspaceMember(
  id: number | string,
  userId: number | string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await authed(
      `/workspaces/${encodeURIComponent(String(id))}/members/${encodeURIComponent(String(userId))}`,
      { method: 'DELETE' },
    )
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { message?: string } | null
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}

/**
 * POST /api/v1/invitations/{token}/accept — accept a workspace
 * invite from its token (the link in the invite email).
 */
export async function acceptInvitation(
  token: string,
): Promise<{ ok: boolean; workspace?: Workspace; error?: string }> {
  try {
    const res = await authed(`/invitations/${encodeURIComponent(token)}/accept`, {
      method: 'POST',
      body: '{}',
    })
    const body = (await res.json().catch(() => null)) as {
      workspace?: unknown
      message?: string
    } | null
    if (!res.ok) {
      return { ok: false, error: serverMessage(body, `HTTP ${res.status}`) }
    }
    return { ok: true, workspace: asWorkspace(body?.workspace ?? body) ?? undefined }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Could not reach the backend.' }
  }
}
