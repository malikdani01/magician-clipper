#!/usr/bin/env node
/**
 * Tests for the first-visit notification popup gating logic
 * (src/lib/notifPromptGate.ts + the component's wiring).
 *
 * Run: `node scripts/test-notif-gate.mjs` from apps/web.
 * No test runner in this repo — plain node:assert, exit code 0 =
 * all pass, non-zero = failure. Node >= 22.18 runs the .ts gate
 * module directly (type stripping, erasable syntax only).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const webRoot = join(here, '..')

// ---- Minimal browser fakes (the gate module only touches these) ----
const store = new Map()
let standaloneMatches = false
let iosStandalone = false
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  matchMedia: (query) => ({
    matches: query === '(display-mode: standalone)' && standaloneMatches,
    media: query,
  }),
  navigator: {},
}
Object.defineProperty(globalThis.window, 'navigator', {
  get: () => ({ standalone: iosStandalone || undefined }),
})

const gate = await import('../src/lib/notifPromptGate.ts')
const {
  NOTIF_PROMPT_FLAG_KEY,
  isStandaloneApp,
  readNotifPromptFlag,
  writeNotifPromptFlag,
  clearNotifPromptFlag,
  shouldShowNotifPrompt,
} = gate

let passed = 0
function check(name, fn) {
  fn()
  passed++
  console.log(`ok - ${name}`)
}

const base = () => ({
  standalone: true,
  signedIn: true,
  pushSupported: true,
  permission: 'default',
  flag: null,
  hasSubscription: false,
  vapidConfigured: true,
})

// ---- shouldShowNotifPrompt: the happy path ----
check('standalone + signed-in + undecided + no flag -> shows', () => {
  assert.equal(shouldShowNotifPrompt(base()), true)
})

// ---- The user rule: NEVER on a plain website visit ----
check('website (not standalone) -> never shows, even with flag absent', () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), standalone: false }), false)
})

// ---- One answer, never again ----
check("flag 'allowed' -> never shows", () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), flag: 'allowed' }), false)
})
check("flag 'declined' -> never shows", () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), flag: 'declined' }), false)
})

// ---- The rest of the gate ----
check("permission 'granted' -> never shows", () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), permission: 'granted' }), false)
})
check("permission 'denied' -> never shows", () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), permission: 'denied' }), false)
})
check('signed out -> never shows', () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), signedIn: false }), false)
})
check('push unsupported -> never shows', () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), pushSupported: false }), false)
})
check('already subscribed -> never shows', () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), hasSubscription: true }), false)
})
check('VAPID not configured -> never shows', () => {
  assert.equal(shouldShowNotifPrompt({ ...base(), vapidConfigured: false }), false)
})

// ---- isStandaloneApp ----
check('display-mode standalone -> true', () => {
  standaloneMatches = true
  assert.equal(isStandaloneApp(), true)
  standaloneMatches = false
})
check('iOS navigator.standalone -> true', () => {
  iosStandalone = true
  assert.equal(isStandaloneApp(), true)
  iosStandalone = false
})
check('plain browser tab -> false', () => {
  assert.equal(isStandaloneApp(), false)
})

// ---- Flag storage round-trip ----
check('flag write/read/clear round-trip', () => {
  assert.equal(readNotifPromptFlag(), null)
  writeNotifPromptFlag('allowed')
  assert.equal(readNotifPromptFlag(), 'allowed')
  assert.equal(store.get(NOTIF_PROMPT_FLAG_KEY), 'allowed')
  writeNotifPromptFlag('declined')
  assert.equal(readNotifPromptFlag(), 'declined')
  clearNotifPromptFlag()
  assert.equal(readNotifPromptFlag(), null)
  assert.equal(store.has(NOTIF_PROMPT_FLAG_KEY), false)
})
check('unknown stored value reads as null (never crashes)', () => {
  store.set(NOTIF_PROMPT_FLAG_KEY, 'someday')
  assert.equal(readNotifPromptFlag(), null)
  store.delete(NOTIF_PROMPT_FLAG_KEY)
})

// ---- Component wiring (source-level: no test runner for React) ----
const component = readFileSync(
  join(webRoot, 'src/components/NotificationPrompt.tsx'),
  'utf8',
)
check('component gates on standalone + listens for appinstalled', () => {
  assert.ok(component.includes('isStandaloneApp()'), 'uses isStandaloneApp()')
  assert.ok(component.includes("'appinstalled'"), 'appinstalled listener')
  assert.ok(component.includes('clearNotifPromptFlag()'), 'clears flag on install')
  assert.ok(component.includes('writeNotifPromptFlag('), 'records the answer')
})
check('component has no re-ask cooldown (decline is permanent)', () => {
  assert.ok(!component.includes('DISMISS_COOLDOWN'), 'no cooldown constant')
  assert.ok(!component.includes('dismissedRecently'), 'no dismissedRecently()')
  assert.ok(!component.includes('7 * 24'), 'no 7-day window')
})
check('component reuses the existing push flow (no second system)', () => {
  assert.ok(component.includes('enablePush()'), 'calls enablePush()')
  assert.ok(!component.includes('pushManager.subscribe'), 'no direct subscribe')
})
check('component renders the reference popup (bell, blue Allow, grey deny)', () => {
  assert.ok(component.includes('notifPromptTitle'), 'title key')
  assert.ok(component.includes('notifPromptAllow'), 'Allow key')
  assert.ok(component.includes('notifPromptDeny'), "Don't allow key")
  assert.ok(component.includes('bg-blue-600'), 'blue Allow button')
  assert.ok(component.includes('BellRing'), 'bell icon')
})

console.log(`\n${passed} passed, 0 failed`)
