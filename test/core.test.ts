import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addDays, addedEntry, brushDay, brushUse, computeStats, defaults, newBrush, slotAt, slotDone, suggest, toEntry, type Entry, type Settings } from '../src/model.ts'
import { BRUSH_TYPES, stepsFor, totalSecs } from '../src/routines.ts'
import { LEAD_IN_MS, advance, areaMs, brushedMs, isDone, pause, previousStep, resume, skipStep, startSession } from '../src/session.ts'
import { Store, cleanSettings, exportBackup, importBackup } from '../src/store.ts'

const at = (d: string) => new Date(d)
const entry = (day: string, slot: Entry['slot'], over: Partial<Entry> = {}): Entry => ({
  id: at(`${day}T${slot === 'morning' ? '07' : slot === 'evening' ? '21' : '13'}:00:00`).getTime(), day, slot, goal: ['morning', 'evening'],
  routine: 'basic', brush: 'manual', brushId: 1, secs: 120, areas: [30, 30, 30, 30, 0], full: true, ...over,
})
const begin = (routine: 'basic' | 'deep' = 'basic', now = 0) => startSession({ slot: 'morning', routine, brush: 'manual', brushId: 1 }, now)

test('routines give the teeth two minutes or more, evenly', () => {
  for (const brush of BRUSH_TYPES) for (const routine of ['basic', 'deep'] as const) {
    const per = [0, 0, 0, 0, 0]
    for (const s of stepsFor(routine, brush)) per[s.area] += s.secs
    assert.ok(totalSecs(stepsFor(routine, brush)) - per[4] >= 120)
    assert.equal(new Set(per.slice(0, 4)).size, 1)
  }
})

test('electric in-depth follows the 30-second pacer', () => {
  let t = 0
  for (const s of stepsFor('deep', 'sonic')) {
    if (t % 30 === 0 && t < 120) assert.equal(s.area, t / 30)
    t += s.secs
  }
})

test('a session runs to the end, also when ticks are late', () => {
  let s = begin()
  for (let t = 0; t <= 125_000; t += 500) s = advance(s, t)
  assert.ok(isDone(s))
  assert.deepEqual(areaMs(s), [30000, 30000, 30000, 30000, 0])
  const late = advance(begin(), LEAD_IN_MS + 45_000)
  assert.equal(late.step, 1)
  assert.equal(late.stepMs, 15_000)
})

test('pausing stops the clock, and a long sleep pauses', () => {
  let s = pause(begin(), LEAD_IN_MS + 10_000)
  s = advance(s, 200_000)
  assert.equal(brushedMs(s), 10_000)
  s = advance(resume(s, 200_000), 205_000)
  assert.equal(brushedMs(s), 15_000)
  const slept = advance(s, 205_000 + 3_600_000)
  assert.equal(slept.running, false)
  assert.equal(brushedMs(slept), 15_000)
})

test('skipped steps are not credited', () => {
  let s = advance(begin(), LEAD_IN_MS + 5_000)
  s = skipStep(s)
  assert.equal(s.step, 1)
  assert.deepEqual(areaMs(s), [5000, 0, 0, 0, 0])
  s = previousStep(s)
  assert.equal(s.step, 0)
  for (let i = 0; i < 4; i++) s = skipStep(s)
  assert.ok(isDone(s))
  assert.equal(brushedMs(s), 5000)
})

test('time of day, with the day turning over at morning start', () => {
  const s = defaults()
  assert.equal(slotAt(at('2026-12-18T07:00:00'), s), 'morning')
  assert.equal(slotAt(at('2026-12-18T16:59:00'), s), 'morning')
  assert.equal(slotAt(at('2026-12-18T17:00:00'), s), 'evening')
  assert.equal(slotAt(at('2026-12-19T00:30:00'), s), 'evening')
  assert.equal(brushDay(at('2026-12-19T00:30:00'), s), '2026-12-18')
  assert.equal(brushDay(at('2027-01-01T00:30:00'), s), '2026-12-31')
  s.slots.midday.on = true
  assert.equal(slotAt(at('2026-12-18T12:00:00'), s), 'midday')
  s.slots.morning.on = s.slots.midday.on = false
  assert.equal(slotAt(at('2026-12-18T07:00:00'), s), 'evening')
})

test('once a time of day is done, more brushing is extra', () => {
  const s = defaults()
  const now = at('2026-12-18T08:00:00')
  assert.equal(suggest([], s, now), 'morning')
  assert.equal(suggest([entry('2026-12-18', 'morning', { secs: 40 })], s, now), 'morning')
  assert.equal(suggest([entry('2026-12-18', 'morning')], s, now), 'extra')
  assert.equal(suggest([entry('2026-12-18', 'morning')], s, at('2026-12-18T21:00:00')), 'evening')
})

test('streaks: today can be unfinished, a missed day ends them, old goals stand', () => {
  const s = defaults()
  const log: Entry[] = []
  for (let i = 5; i >= 1; i--) if (i !== 4) log.push(entry(addDays('2026-12-18', -i), 'morning'), entry(addDays('2026-12-18', -i), 'evening'))
  const now = at('2026-12-18T08:00:00')
  assert.equal(computeStats(log, s, now).streak, 3)
  log.push(entry('2026-12-18', 'morning'), entry('2026-12-18', 'evening'))
  assert.equal(computeStats(log, s, now).streak, 4)
  s.slots.midday.on = true
  assert.equal(computeStats(log, s, now).streak, 4)
  const t = computeStats(log, defaults(), now)
  assert.equal(t.weekDone, 10)
  assert.equal(t.weekGoal, 12) // the day before the first session isn't counted as missed
  assert.equal(computeStats([], s, now).streak, 0)
})

test('streaks survive daylight saving changes', () => {
  assert.equal(addDays('2026-03-07', 2), '2026-03-09')
  assert.equal(addDays('2026-10-31', 2), '2026-11-02')
})

test('the neglected quadrant is named only when clearly behind', () => {
  const s = defaults()
  const now = at('2026-12-18T22:00:00')
  assert.equal(computeStats([entry('2026-12-18', 'evening')], s, now).least, undefined)
  assert.equal(computeStats([entry('2026-12-18', 'evening', { areas: [30, 30, 12, 30, 0] })], s, now).least, 2)
})

test('brush use counts only the current brush, and comes due', () => {
  const b = { ...newBrush('round', at('2026-09-19T08:00:00')), id: 2 }
  const log = [entry('2026-09-18', 'evening'), entry('2026-09-20', 'morning', { brushId: 2 })]
  const use = brushUse(b, log, at('2026-12-18T08:00:00'))
  assert.deepEqual([use.uses, use.secs, use.days, use.due], [1, 120, 90, true])
  assert.equal(brushUse({ ...b, remindDays: 0 }, log, at('2027-12-18T08:00:00')).due, false)
})

function memory() {
  const data = new Map<string, string>()
  return { data, get: async (k: string) => data.get(k) ?? '', set: async (k: string, v: string) => { data.set(k, v); return true } }
}

test('the store round-trips months, and replacing drops old ones', async () => {
  const kv = memory()
  const store = new Store(kv)
  const log = [entry('2026-11-30', 'evening'), entry('2026-12-01', 'morning')]
  await store.saveMonth(log, '2026-11')
  await store.saveMonth(log, '2026-12')
  const x = begin('deep', 5)
  await store.saveActive(x)
  const back = await store.load()
  assert.deepEqual(back.log, log)
  assert.deepEqual(back.active, x)
  await store.replaceLog([log[1]])
  assert.deepEqual((await store.load()).log, [log[1]])
  kv.data.set('bl.log.2026-12', '{broken')
  const damaged = await store.load()
  assert.deepEqual(damaged.log, [])
  assert.deepEqual(damaged.damaged, ['2026-12'])
})

test('a log that failed to load, or a damaged month, is never written over', async () => {
  const kv = memory()
  const store = new Store(kv)
  const log = [entry('2026-12-01', 'morning'), entry('2026-12-01', 'evening')]
  await store.saveMonth(log, '2026-12')
  // The app started with an empty log (say the read failed), then logged one.
  const later = entry('2026-12-02', 'morning')
  await store.saveMonth([later], '2026-12')
  assert.deepEqual((await store.load()).log, [...log, later])
  // A month that can't be read is kept aside before anything replaces it.
  kv.data.set('bl.log.2026-12', '[{"id":1,')
  await store.saveMonth([later], '2026-12')
  assert.equal(kv.data.get('bl.damaged.2026-12'), '[{"id":1,')
  assert.deepEqual((await store.load()).log, [later])
  await store.replaceLog([])
  assert.equal(kv.data.get('bl.damaged.2026-12'), '[{"id":1,') // the first copy stays
})

test('backups restore exactly and bad ones are refused', () => {
  const settings: Settings = { ...defaults(), brush: newBrush('sonic', at('2026-12-01T08:00:00')) }
  const log = [entry('2026-12-01', 'morning')]
  const text = exportBackup(settings, log)
  assert.deepEqual(importBackup(text), { settings, log, skipped: 0 })
  const refused = (t: string, why: RegExp) => assert.throws(() => importBackup(t), why)
  refused('', /Paste a backup/)
  refused('   ', /Paste a backup/)
  refused('hello', /isn't a Brush Lens backup/)
  refused('null', /isn't a Brush Lens backup/)
  refused('{"app":"other","format":1,"log":[]}', /isn't a Brush Lens backup/)
  refused(text.slice(0, -40), /cut off or damaged/)
  refused(text.slice(0, 60), /cut off or damaged/)
  refused(text.replace('"format":1', '"format":2'), /newer Brush Lens/)
  refused('{"app":"brushlens","format":1,"log":[{"id":1}]}', /Every session/)
  // What a notes app or a chat does to pasted text is forgiven.
  assert.deepEqual(importBackup(`My backup:\n${text}\nthanks`).log, log)
  assert.deepEqual(importBackup(text.replace(/"/g, (_, i) => (i % 2 ? '\u201c' : '\u201d'))).log, log)
  // Damaged sessions are left out and counted; duplicates count once.
  const mixed = JSON.stringify({ app: 'brushlens', format: 1, settings, log: [log[0], { id: 5 }, log[0]] })
  assert.deepEqual(importBackup(mixed), { settings, log, skipped: 1 })
  assert.equal(cleanSettings({ slots: { morning: { on: false, start: 240 }, midday: { on: false, start: 660 }, evening: { on: false, start: 1020 } } }).slots.morning.on, true)
})

test('an entry keeps the plan of its day', () => {
  let s = startSession({ slot: 'evening', routine: 'deep', brush: 'round', brushId: 3 }, at('2026-12-19T00:30:00').getTime())
  s = advance(s, s.at + LEAD_IN_MS + 150_000)
  const e = toEntry(s, defaults())
  assert.deepEqual([e.day, e.secs, e.full, e.areas], ['2026-12-18', 140, true, [30, 30, 30, 30, 20]])
})

test('a session added by hand counts for its day, once', () => {
  const s = defaults()
  s.brush = { ...newBrush('sonic', at('2026-12-01T08:00:00')), id: 7 }
  const now = at('2026-12-17T08:00:00')
  const log = [entry('2026-12-16', 'morning')]
  const e = addedEntry(s, log, '2026-12-16', 'evening', 'deep', now)
  assert.equal(e.day, '2026-12-16')
  assert.equal(brushDay(new Date(e.id), s), '2026-12-16') // its time falls in that day
  assert.equal(e.secs, totalSecs(stepsFor('deep', 'sonic')))
  assert.equal(e.brushId, 7)
  assert.ok(e.added && e.full)
  assert.ok(slotDone([...log, e], '2026-12-16', 'evening'))
  assert.equal(computeStats([...log, e], s, now).streak, 1)
  // Never in the future, and never on top of another entry's id.
  const today = addedEntry(s, log, '2026-12-17', 'evening', 'basic', now)
  assert.ok(today.id <= now.getTime())
  const twin = addedEntry(s, [e], '2026-12-16', 'evening', 'deep', now)
  assert.notEqual(twin.id, e.id)
})
