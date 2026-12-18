// Settings, the brushing log and everything computed from them.

import { stepsFor, totalSecs, type BrushType, type Routine } from './routines.ts'
import { areaMs, brushedMs, isDone, type Session } from './session.ts'

export type Slot = 'morning' | 'midday' | 'evening'
export type SlotOrExtra = Slot | 'extra'
export const SLOTS: Slot[] = ['morning', 'midday', 'evening']
export const SLOT_NAMES: Record<SlotOrExtra, string> = {
  morning: 'Morning', midday: 'Midday', evening: 'Evening', extra: 'Extra',
}

export interface Brush { id: number; type: BrushType; since: string; remindDays: number } // since: YYYY-MM-DD
export interface Settings {
  routine: Routine
  slots: Record<Slot, { on: boolean; start: number }> // start: minutes after midnight
  brush?: Brush // missing until the first-run question is answered
}

export const defaults = (): Settings => ({
  routine: 'basic',
  slots: {
    morning: { on: true, start: 4 * 60 },
    midday: { on: false, start: 11 * 60 },
    evening: { on: true, start: 17 * 60 },
  },
})

// Allowed start times, in hours. They never overlap, so the order is fixed.
export const START_HOURS: Record<Slot, [number, number]> = { morning: [3, 10], midday: [11, 14], evening: [15, 22] }
export const REMIND_DAYS = [60, 90, 120, 0] // 0: no reminder

export interface Entry {
  id: number // start time
  day: string // the brushing day it counts for
  slot: SlotOrExtra
  goal: Slot[] // times of day switched on back then, so later changes don't rewrite streaks
  routine: Routine
  brush: BrushType
  brushId: number
  secs: number
  areas: number[] // seconds per area
  full: boolean // reached the end of the guide
  added?: boolean // logged by hand afterwards, not timed by the app
}

// Shorter sessions are kept in the log but don't tick off a time of day.
export const MIN_COUNT_SECS = 90
export const counts = (e: Entry) => e.secs >= MIN_COUNT_SECS

// ---------- days and times of day ----------

const pad = (n: number) => String(n).padStart(2, '0')
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseDay = (key: string) => {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(y, m - 1, d)
}
export function addDays(key: string, n: number): string {
  const d = parseDay(key)
  d.setDate(d.getDate() + n)
  return dateKey(d)
}
// Rounded, because a day can be 23 or 25 hours long.
export const daysBetween = (a: string, b: string) => Math.round((parseDay(b).getTime() - parseDay(a).getTime()) / 86_400_000)

const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes()

// A brushing day runs from morning start to morning start, so brushing at
// 00:30 still counts as last night.
export function brushDay(now: Date, s: Settings): string {
  const key = dateKey(now)
  return minutesOf(now) < s.slots.morning.start ? addDays(key, -1) : key
}

export const enabledSlots = (s: Settings) => SLOTS.filter(k => s.slots[k].on)

export function slotAt(now: Date, s: Settings): Slot {
  let m = minutesOf(now)
  if (m < s.slots.morning.start) m += 1440
  const on = enabledSlots(s)
  return on.filter(k => s.slots[k].start <= m).at(-1) ?? on[0] ?? 'morning'
}

const doneSlots = (log: Entry[], day: string) => new Set(log.filter(e => e.day === day && counts(e)).map(e => e.slot))

// The time of day to offer now, or 'extra' when it's already done.
export function suggest(log: Entry[], s: Settings, now: Date): SlotOrExtra {
  const slot = slotAt(now, s)
  return doneSlots(log, brushDay(now, s)).has(slot) ? 'extra' : slot
}

export function toEntry(x: Session, s: Settings): Entry {
  const sec = (ms: number) => Math.round(ms / 1000)
  return {
    id: x.startedAt, day: brushDay(new Date(x.startedAt), s), slot: x.slot, goal: enabledSlots(s),
    routine: x.routine, brush: x.brush, brushId: x.brushId,
    secs: sec(brushedMs(x)), areas: areaMs(x).map(sec), full: isDone(x),
  }
}

// A session done without the app, logged afterwards from the phone: a full
// run of the routine, at half an hour into that time of day.
export function addedEntry(s: Settings, log: Entry[], day: string, slot: Slot, routine: Routine, now: Date): Entry {
  const brush = s.brush!
  const at = parseDay(day)
  at.setMinutes(s.slots[slot].start + 30)
  let id = Math.min(at.getTime(), now.getTime())
  while (log.some(e => e.id === id)) id++
  const steps = stepsFor(routine, brush.type)
  const areas = [0, 0, 0, 0, 0]
  for (const st of steps) areas[st.area] += st.secs
  return {
    id, day, slot, goal: enabledSlots(s), routine, brush: brush.type, brushId: brush.id,
    secs: totalSecs(steps), areas, full: true, added: true,
  }
}

// Whether a time of day already counts as brushed on that day.
export const slotDone = (log: Entry[], day: string, slot: Slot) =>
  log.some(e => e.day === day && e.slot === slot && e.secs >= MIN_COUNT_SECS)

// ---------- stats ----------

export interface DayCell { day: string; goal: Slot[]; done: Slot[]; extra: number }
export interface Stats {
  streak: number
  best: number
  week: DayCell[] // the last 7 days, today last
  weekDone: number
  weekGoal: number
  avgSecs: number // last 30 days
  total: number
  totalSecs: number
  least?: number // quadrant that got clearly less time than the others
}

export function dayCell(log: Entry[], day: string, fallback: Slot[]): DayCell {
  const entries = log.filter(e => e.day === day)
  const goal = entries.at(-1)?.goal ?? fallback
  const done = doneSlots(entries, day)
  return {
    day, goal,
    done: SLOTS.filter(k => done.has(k)),
    extra: entries.filter(e => e.slot === 'extra').length,
  }
}
const complete = (c: DayCell) => c.goal.length > 0 && c.goal.every(k => c.done.includes(k))

export function computeStats(log: Entry[], s: Settings, now: Date): Stats {
  const today = brushDay(now, s)
  const goal = enabledSlots(s)
  const byDay = new Map<string, Entry[]>()
  for (const e of log) byDay.set(e.day, [...(byDay.get(e.day) ?? []), e])
  const cell = (day: string) => dayCell(byDay.get(day) ?? [], day, goal)

  let best = 0
  let run = 0
  let streak = 0
  const first = [...byDay.keys()].sort()[0]
  if (first) {
    for (let day = first; day <= today; day = addDays(day, 1)) {
      if (complete(cell(day))) run++
      else if (day !== today) run = 0 // today isn't over yet
      best = Math.max(best, run)
    }
    streak = run
  }

  const week = Array.from({ length: 7 }, (_, i) => cell(addDays(today, i - 6)))
  // Don't count days before the first session as missed.
  const tracked = week.filter(c => first && c.day >= first)
  const since = addDays(today, -29)
  const recent = log.filter(e => e.day >= since)
  const quads = [0, 1, 2, 3].map(q => recent.reduce((n, e) => n + (e.areas[q] ?? 0), 0))
  const min = Math.min(...quads)
  return {
    streak, best, week,
    weekDone: tracked.reduce((n, c) => n + c.done.filter(k => c.goal.includes(k)).length, 0),
    weekGoal: tracked.reduce((n, c) => n + c.goal.length, 0),
    avgSecs: recent.length ? Math.round(recent.reduce((n, e) => n + e.secs, 0) / recent.length) : 0,
    total: log.length,
    totalSecs: log.reduce((n, e) => n + e.secs, 0),
    least: min < Math.max(...quads) * 0.9 ? quads.indexOf(min) : undefined,
  }
}

// ---------- the brush ----------

export interface BrushUse { days: number; uses: number; secs: number; due: boolean; left: number }
export function brushUse(b: Brush, log: Entry[], now: Date): BrushUse {
  const mine = log.filter(e => e.brushId === b.id)
  const days = Math.max(0, daysBetween(b.since, dateKey(now)))
  return {
    days, uses: mine.length, secs: mine.reduce((n, e) => n + e.secs, 0),
    due: b.remindDays > 0 && days >= b.remindDays,
    left: b.remindDays - days,
  }
}

export const newBrush = (type: BrushType, now: Date, remindDays = 90): Brush =>
  ({ id: now.getTime(), type, since: dateKey(now), remindDays })

// "Brush" for a manual one, "brush head" for an electric one.
export const brushNoun = (t: BrushType) => (t === 'manual' ? 'brush' : 'brush head')

// ---------- formatting ----------

export const clock = (secs: number) => `${Math.floor(secs / 60)}:${pad(secs % 60)}`
export const duration = (secs: number) => {
  const m = Math.round(secs / 60)
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`
}
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
export const timeOfDay = (minutes: number) =>
  new Date(2026, 0, 1, Math.floor(minutes / 60), minutes % 60).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
