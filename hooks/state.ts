import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { CaptureLog, Entry, ManagerView, Settings } from '../types'
import { activeEntries, buildMatcher, type Matcher } from './matcher'

export const DEFAULT_SETTINGS: Settings = {
  scope: 'all',
  enabled: true,
  capture: true,
  highlightUser: true,
  color: 0,
}

// Change a tag when that value's fields change: it declines what an earlier
// version stored, which outlives a reload.
export const entriesAtom = atom({ plugin: 'definitions', key: 'entries' } as const, [] as Entry[], { shape: 'entries-1' })
export const settingsAtom = atom({ plugin: 'definitions', key: 'prefs' } as const, DEFAULT_SETTINGS, { shape: 'prefs-1' })
export const logAtom = atom({ plugin: 'definitions', key: 'log' } as const, [] as CaptureLog[])
export const viewAtom = atom({ plugin: 'definitions', key: 'view' } as const, { editing: null, filter: '', isConfirmingClear: false } as ManagerView)
export const conversationAtom = atom({ plugin: 'definitions', key: 'conversationId' } as const, '')

const STORE_ENTRIES = 'entries-v1'
const STORE_SETTINGS = 'settings-v1'
const STORE_LOG = 'log-v1'

const isEntry = (v: unknown): v is Entry =>
  !!v && typeof v === 'object' && typeof (v as Entry).id === 'string' && ((v as Entry).kind === 'term' || (v as Entry).kind === 'formula')

export async function loadEntries($: EngineInterface): Promise<Entry[]> {
  const raw = await $.store.get(STORE_ENTRIES)
  return Array.isArray(raw) ? raw.filter(isEntry) : []
}

export async function loadSettings($: EngineInterface): Promise<Settings> {
  const raw = await $.store.get(STORE_SETTINGS)
  return { ...DEFAULT_SETTINGS, ...(raw && typeof raw === 'object' ? (raw as Partial<Settings>) : {}) }
}

/** Reads the saved entries and settings into the session's state. */
export async function hydrate($: EngineInterface) {
  const [entries, settings, log] = await Promise.all([loadEntries($), loadSettings($), $.store.get(STORE_LOG)])
  await update($, entriesAtom, () => entries)
  await update($, settingsAtom, () => settings)
  await update($, logAtom, () => (Array.isArray(log) ? (log as CaptureLog[]) : []))
}

/**
 * Changes the saved entries: reads the store first, so another open session's
 * captures are kept, then writes both the store and the session's state.
 */
export async function changeEntries($: EngineInterface, fn: (list: Entry[]) => Entry[]) {
  const next = fn(await loadEntries($))
  await $.store.set(STORE_ENTRIES, next)
  await update($, entriesAtom, () => next)
  return next
}

export async function changeSettings($: EngineInterface, fn: (s: Settings) => Settings) {
  const next = fn(await loadSettings($))
  await $.store.set(STORE_SETTINGS, next)
  await update($, settingsAtom, () => next)
  return next
}

export async function logQuietly($: EngineInterface, reason: string, sample: string) {
  const entry: CaptureLog = { at: new Date(await $.clock.now()).toISOString(), reason, sample: sample.slice(0, 200) }
  const list = [entry, ...((await read($, logAtom)) ?? [])].slice(0, 20)
  await $.store.set(STORE_LOG, list)
  await update($, logAtom, () => list)
  $.ui.log(`definitions: skipped a malformed entry (${reason})`, { to: 'debug' })
}

let cache: { key: string; m: Matcher } | undefined

/**
 * The matcher for this conversation under the current scope: rebuilt only
 * when the entries, the scope or the conversation change.
 */
export async function currentMatcher($: EngineInterface, settings: Settings): Promise<Matcher> {
  const held = await $.state.get({ plugin: 'definitions', key: 'entries' } as const)
  const conv = (await read($, conversationAtom)) || (await $.session.id())
  const key = `${held.version}|${settings.scope}|${conv}`
  if (cache?.key === key) return cache.m
  const entries = await read($, entriesAtom)
  const m = buildMatcher(activeEntries(entries, settings.scope, conv))
  cache = { key, m }
  return m
}

// Every read and write of the session's state goes through here, beside the
// atoms, so the engine's scan can follow each one.
export function getEntries($: EngineInterface) {
  return read($, entriesAtom)
}
export async function getSettings($: EngineInterface): Promise<Settings> {
  return { ...DEFAULT_SETTINGS, ...((await read($, settingsAtom)) as unknown as Partial<Settings>) }
}
export function getLog($: EngineInterface) {
  return read($, logAtom)
}
export function getView($: EngineInterface) {
  return read($, viewAtom)
}
export function getConversation($: EngineInterface) {
  return read($, conversationAtom)
}
export function setView($: EngineInterface, fn: (v: ManagerView) => ManagerView) {
  return update($, viewAtom, fn)
}
export function setConversation($: EngineInterface, id: string) {
  return update($, conversationAtom, () => id)
}
