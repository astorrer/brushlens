// Saves to the Even app's own key-value storage on the phone (or the browser's
// when there are no glasses). The log is split into one key per month, so a
// save only rewrites a few kilobytes however long the history gets.

import { SLOTS, defaults, type Entry, type Settings } from './model.ts'
import type { Session } from './session.ts'

export interface KeyValue {
  get(key: string): Promise<string>
  set(key: string, value: string): Promise<boolean>
}

const K = {
  settings: 'bl.settings', months: 'bl.months', active: 'bl.active',
  log: (m: string) => `bl.log.${m}`,
  damaged: (m: string) => `bl.damaged.${m}`, // a month that couldn't be read, kept as it was
}
const monthOf = (e: Entry) => e.day.slice(0, 7)

function parse<T>(raw: string, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
}

// A month's entries, or undefined if what's stored can't be read.
function readMonth(raw: string): Entry[] | undefined {
  if (!raw) return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter(validEntry) : undefined
  } catch { return undefined }
}

export function validEntry(e: unknown): e is Entry {
  const x = e as Entry
  return !!x && Number.isFinite(x.id) && /^\d{4}-\d\d-\d\d$/.test(x.day) && Number.isFinite(x.secs) && Number.isFinite(x.brushId)
    && [...SLOTS, 'extra'].includes(x.slot) && ['basic', 'deep'].includes(x.routine) && ['manual', 'round', 'sonic'].includes(x.brush)
    && Array.isArray(x.goal) && x.goal.every(k => SLOTS.includes(k)) && Array.isArray(x.areas) && x.areas.every(Number.isFinite)
}

// Fills in anything missing or out of shape with the defaults.
export function cleanSettings(raw: Partial<Settings> | undefined): Settings {
  const d = defaults()
  const out: Settings = { ...d, routine: raw?.routine === 'deep' ? 'deep' : 'basic' }
  for (const k of SLOTS) {
    const v = raw?.slots?.[k]
    if (v && typeof v.on === 'boolean' && Number.isFinite(v.start)) out.slots[k] = { on: v.on, start: v.start }
  }
  if (!SLOTS.some(k => out.slots[k].on)) out.slots.morning.on = true
  const b = raw?.brush
  if (b && ['manual', 'round', 'sonic'].includes(b.type) && Number.isFinite(b.id) && /^\d{4}-\d\d-\d\d$/.test(b.since) && Number.isFinite(b.remindDays)) {
    out.brush = { id: b.id, type: b.type, since: b.since, remindDays: b.remindDays }
  }
  return out
}

export interface Saved { settings: Settings; log: Entry[]; damaged: string[]; active?: Session }

export class Store {
  private kv: KeyValue
  constructor(kv: KeyValue) { this.kv = kv }

  async load(): Promise<Saved> {
    const settings = cleanSettings(parse<Partial<Settings> | undefined>(await this.kv.get(K.settings), undefined))
    const months = parse<string[]>(await this.kv.get(K.months), [])
    const log: Entry[] = []
    const damaged: string[] = []
    for (const m of months) {
      const entries = readMonth(await this.kv.get(K.log(m)))
      if (entries) log.push(...entries)
      else damaged.push(m)
    }
    log.sort((a, b) => a.id - b.id)
    const active = parse<Session | undefined>(await this.kv.get(K.active), undefined)
    return { settings, log, damaged, active: active && Array.isArray(active.did) ? active : undefined }
  }

  saveSettings(s: Settings) { return this.kv.set(K.settings, JSON.stringify(s)) }
  saveActive(s: Session | undefined) { return this.kv.set(K.active, s ? JSON.stringify(s) : '') }

  // Before a month that can't be read is written over, keep what was there.
  private async keepDamaged(month: string, raw: string) {
    if (!(await this.kv.get(K.damaged(month)))) await this.kv.set(K.damaged(month), raw)
  }

  // Adds a month's entries to what's stored. Merging, rather than writing the
  // app's copy over it, means a log that failed to load can't wipe the month.
  async saveMonth(log: Entry[], month: string): Promise<boolean> {
    const months = parse<string[]>(await this.kv.get(K.months), [])
    const raw = await this.kv.get(K.log(month))
    const stored = readMonth(raw)
    if (!stored) await this.keepDamaged(month, raw)
    const merged = new Map((stored ?? []).map(e => [e.id, e]))
    for (const e of log) if (monthOf(e) === month) merged.set(e.id, e)
    const ok = await this.kv.set(K.log(month), JSON.stringify([...merged.values()].sort((a, b) => a.id - b.id)))
    if (!months.includes(month)) return (await this.kv.set(K.months, JSON.stringify([...months, month].sort()))) && ok
    return ok
  }

  // Makes the stored log exactly this one: for deleting, restoring, erasing.
  async replaceLog(log: Entry[]): Promise<boolean> {
    const old = parse<string[]>(await this.kv.get(K.months), [])
    const months = [...new Set(log.map(monthOf))].sort()
    for (const m of new Set([...old, ...months])) {
      const raw = await this.kv.get(K.log(m))
      if (!readMonth(raw)) await this.keepDamaged(m, raw)
    }
    let ok = true
    for (const m of months) ok = (await this.kv.set(K.log(m), JSON.stringify(log.filter(e => monthOf(e) === m)))) && ok
    ok = (await this.kv.set(K.months, JSON.stringify(months))) && ok
    for (const m of old) if (!months.includes(m)) ok = (await this.kv.set(K.log(m), '')) && ok
    return ok
  }
}

// ---------- backup text ----------

export const exportBackup = (settings: Settings, log: Entry[]) => JSON.stringify({ app: 'brushlens', format: 1, settings, log })

// Forgiving about what surrounds a backup (a note's title, curly quotes from a
// notes app), strict about what's inside: damaged sessions are left out and
// counted, duplicates merged, and a backup with none intact changes nothing.
export function importBackup(text: string): { settings: Settings; log: Entry[]; skipped: number } {
  const t = text.replace(/[\u201c\u201d\u201e\u201f]/g, '"').trim()
  if (!t) throw new Error('Paste a backup into the box first.')
  const start = t.indexOf('{')
  const end = t.lastIndexOf('}')
  if (start < 0 || !t.includes('brushlens')) throw new Error("That isn't a Brush Lens backup.")
  let raw: { app?: string; format?: number; settings?: Partial<Settings>; log?: unknown[] }
  try { raw = JSON.parse(t.slice(start, end + 1)) } catch {
    throw new Error('That backup is cut off or damaged, so nothing was changed. Copy the whole backup and try again.')
  }
  if (raw?.app !== 'brushlens' || !Array.isArray(raw.log)) throw new Error("That isn't a Brush Lens backup.")
  if (raw.format !== 1) throw new Error('That backup is from a newer Brush Lens. Update the app, then try again.')
  const byId = new Map<number, Entry>()
  for (const e of raw.log) if (validEntry(e)) byId.set(e.id, e)
  if (raw.log.length && !byId.size) throw new Error('Every session in that backup is damaged, so nothing was changed.')
  return { settings: cleanSettings(raw.settings), log: [...byId.values()].sort((a, b) => a.id - b.id), skipped: raw.log.filter(e => !validEntry(e)).length }
}
