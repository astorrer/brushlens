// Saves to the Even app's own key-value storage on the phone (or the browser's
// when there are no glasses). The log is split into one key per month, so a
// save only rewrites a few kilobytes however long the history gets.

import { SLOTS, defaults, type Entry, type Settings } from './model.ts'
import type { Session } from './session.ts'

export interface KeyValue {
  get(key: string): Promise<string>
  set(key: string, value: string): Promise<boolean>
}

const K = { settings: 'bl.settings', months: 'bl.months', active: 'bl.active', log: (m: string) => `bl.log.${m}` }
const monthOf = (e: Entry) => e.day.slice(0, 7)

function parse<T>(raw: string, fallback: T): T {
  if (!raw) return fallback
  try { return JSON.parse(raw) as T } catch { return fallback }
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

export interface Saved { settings: Settings; log: Entry[]; active?: Session }

export class Store {
  private kv: KeyValue
  constructor(kv: KeyValue) { this.kv = kv }

  async load(): Promise<Saved> {
    const settings = cleanSettings(parse<Partial<Settings> | undefined>(await this.kv.get(K.settings), undefined))
    const months = parse<string[]>(await this.kv.get(K.months), [])
    const log: Entry[] = []
    for (const m of months) log.push(...parse<unknown[]>(await this.kv.get(K.log(m)), []).filter(validEntry))
    log.sort((a, b) => a.id - b.id)
    const active = parse<Session | undefined>(await this.kv.get(K.active), undefined)
    return { settings, log, active: active && Array.isArray(active.did) ? active : undefined }
  }

  saveSettings(s: Settings) { return this.kv.set(K.settings, JSON.stringify(s)) }
  saveActive(s: Session | undefined) { return this.kv.set(K.active, s ? JSON.stringify(s) : '') }

  // Rewrites one month of the log.
  async saveMonth(log: Entry[], month: string): Promise<boolean> {
    const months = parse<string[]>(await this.kv.get(K.months), [])
    const ok = await this.kv.set(K.log(month), JSON.stringify(log.filter(e => monthOf(e) === month)))
    if (!months.includes(month)) return (await this.kv.set(K.months, JSON.stringify([...months, month].sort()))) && ok
    return ok
  }

  async replaceLog(log: Entry[]): Promise<boolean> {
    const old = parse<string[]>(await this.kv.get(K.months), [])
    const months = [...new Set(log.map(monthOf))].sort()
    let ok = true
    for (const m of months) ok = (await this.kv.set(K.log(m), JSON.stringify(log.filter(e => monthOf(e) === m)))) && ok
    ok = (await this.kv.set(K.months, JSON.stringify(months))) && ok
    for (const m of old) if (!months.includes(m)) ok = (await this.kv.set(K.log(m), '')) && ok
    return ok
  }
}

// ---------- backup text ----------

export const exportBackup = (settings: Settings, log: Entry[]) => JSON.stringify({ app: 'brushlens', format: 1, settings, log })

export function importBackup(text: string): { settings: Settings; log: Entry[] } {
  let raw: { app?: string; format?: number; settings?: Partial<Settings>; log?: unknown[] }
  try { raw = JSON.parse(text) } catch { throw new Error("That isn't a complete Brush Lens backup.") }
  if (raw?.app !== 'brushlens' || raw.format !== 1 || !Array.isArray(raw.log)) throw new Error("That isn't a Brush Lens backup.")
  if (!raw.log.every(validEntry)) throw new Error('That backup has damaged entries, so nothing was changed.')
  return { settings: cleanSettings(raw.settings), log: [...raw.log].sort((a, b) => a.id - b.id) }
}
