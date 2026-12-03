/**
 * Studio Editor — undo/redo history (round 4, item 1).
 *
 * The history is a plain past/future stack of whole edits. Edits are
 * plain JSON, so deep copies go through JSON. One `historyPush` per
 * USER GESTURE (split, delete, filter change committed on pointer-up /
 * select, text add, …), never per animation frame — the UI owns the
 * call sites. Pushes only when the new edit differs from the current
 * head (JSON compare), and the past is capped at 50 (oldest dropped).
 */

import type { EditorEdit } from './editor-model'

export interface EditHistory {
  past: EditorEdit[]
  future: EditorEdit[]
}

function cloneEdit(edit: EditorEdit): EditorEdit {
  return JSON.parse(JSON.stringify(edit)) as EditorEdit
}

export function createHistory(initial: EditorEdit): EditHistory {
  return { past: [cloneEdit(initial)], future: [] }
}

export function historyPush(h: EditHistory, edit: EditorEdit): EditHistory {
  const head = h.past[h.past.length - 1]
  if (head && JSON.stringify(head) === JSON.stringify(edit)) return h
  const past = [...h.past, cloneEdit(edit)]
  while (past.length > 50) past.shift()
  return { past, future: [] }
}

export function historyUndo(
  h: EditHistory,
  current: EditorEdit,
): { history: EditHistory; edit: EditorEdit | null } {
  // The head of `past` is the current edit; undo steps to the one before it.
  // If the caller passes an edit that is NOT the head (e.g. an un-pushed
  // in-progress drag), push it first so the undo lands on the true previous.
  let history = h
  const head = h.past[h.past.length - 1]
  if (!head || JSON.stringify(head) !== JSON.stringify(current)) {
    history = historyPush(h, current)
  }
  if (history.past.length < 2) return { history, edit: null }
  const past = history.past.slice(0, -1)
  const edit = cloneEdit(past[past.length - 1])
  const future = [cloneEdit(current), ...history.future]
  return { history: { past, future }, edit }
}

export function historyRedo(
  h: EditHistory,
  current: EditorEdit,
): { history: EditHistory; edit: EditorEdit | null } {
  if (h.future.length === 0) return { history: h, edit: null }
  const [next, ...rest] = h.future
  const past = [...h.past, cloneEdit(current)]
  while (past.length > 50) past.shift()
  return { history: { past, future: rest }, edit: cloneEdit(next) }
}

export function historyCanUndo(h: EditHistory): boolean {
  return h.past.length > 1
}

export function historyCanRedo(h: EditHistory): boolean {
  return h.future.length > 0
}
