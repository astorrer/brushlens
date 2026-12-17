// Every screen must fit the glasses: container limits, bounds and text width.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getTextWidth } from '@evenrealities/pretext'
import { defaults, newBrush, toEntry, type Entry } from '../src/model.ts'
import { BRUSH_TYPES, stepsFor, totalSecs } from '../src/routines.ts'
import { SCREEN, screenFor, type Route, type Screen, type State } from '../src/screens.ts'
import { LEAD_IN_MS, advance, pause, startSession } from '../src/session.ts'

function check(s: Screen, name: string) {
  assert.ok(s.boxes.length + (s.rows ? 1 : 0) <= 8 + (s.rows ? 1 : 0) && s.boxes.length <= 8, `${name}: ${s.boxes.length} text boxes`)
  assert.ok(s.pictures.length <= 4, name)
  assert.equal(s.boxes.filter(b => b.capture).length + (s.rows ? 1 : 0), 1, `${name}: one input container`)
  for (const b of [...s.boxes, ...s.pictures]) {
    assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= SCREEN.width && b.y + b.h <= SCREEN.height, `${name}: out of bounds ${JSON.stringify(b)}`)
  }
  for (const p of s.pictures) assert.ok(p.w >= 20 && p.w <= 288 && p.h >= 20 && p.h <= 144, name)
  for (const b of s.boxes) {
    const lines = b.text.split('\n')
    const pad = b.frame && b.tone ? 20 : 0
    if (pad) assert.ok(lines.length * 27 + pad <= b.h, `${name}: ${lines.length} lines in card ${b.h}px`)
    for (const l of lines) assert.ok(getTextWidth(l) < b.w - pad, `${name}: "${l}" is ${getTextWidth(l)}px in ${b.w}`)
    if (!b.rule && !b.frame) assert.ok(lines.length * 27 <= b.h, `${name}: ${lines.length} lines in ${b.h}px: ${b.text}`)
  }
  assert.ok((s.menu?.length ?? 0) <= 10, `${name}: menu too long`)
  s.menu?.forEach(r => assert.ok(new TextEncoder().encode(r.label).length <= 32, `${name}: menu "${r.label}" over 32 bytes`))
  s.rows?.forEach(r => {
    const room = r.cell === undefined ? 520 : 270
    assert.ok(getTextWidth(r.label) < room, `${name}: row "${r.label}"`)
  })
}

const now = new Date('2026-12-23T23:59:00')
const base = (): State => ({ settings: defaults(), log: [], route: { kind: 'home' }, now, phase: 1, pick: 0 })
const long: Entry[] = Array.from({ length: 2200 }, (_, i) => ({
  id: new Date(2023, 11, 25 + Math.floor(i / 2), i % 2 ? 21 : 7).getTime(), day: '', slot: i % 2 ? 'evening' as const : 'morning' as const,
  goal: ['morning' as const, 'evening' as const], routine: 'deep' as const, brush: 'sonic' as const, brushId: 1, secs: 180, areas: [40, 40, 20, 40, 20], full: true,
})).map(e => { const d = new Date(e.id); return { ...e, day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` } })

test('setup shows first', () => check(screenFor(base()), 'setup'))

test('menus and stats fit, empty and after three years', () => {
  for (const log of [[], long]) for (const type of BRUSH_TYPES) for (const allOn of [false, true]) {
    const s = base()
    s.log = log
    s.settings.brush = { ...newBrush(type, new Date('2023-12-25T08:00:00')), id: 1, remindDays: allOn ? 0 : 90 }
    if (allOn) s.settings.slots.midday.on = true
    for (const kind of ['home', 'stats', 'brush', 'replace', 'settings'] as const) check(screenFor({ ...s, route: { kind } as Route }), `${type} ${kind}`)
  }
})

test('every moment of every routine fits', () => {
  for (const brush of BRUSH_TYPES) for (const routine of ['basic', 'deep'] as const) {
    const s = base()
    s.settings.brush = newBrush(brush, now)
    s.route = { kind: 'session' }
    const start = startSession({ slot: 'evening', routine, brush, brushId: 1 }, 0)
    for (let t = 0; t < LEAD_IN_MS + totalSecs(stepsFor(routine, brush)) * 1000; t += 1000) {
      s.session = advance(start, t)
      check(screenFor(s), `${brush} ${routine} ${t}`)
      s.session = pause(start, t)
      check(screenFor(s), `${brush} ${routine} ${t} paused`)
    }
    for (const t of [45_000, 200_000]) for (const saved of [true, false]) {
      const entry = toEntry(advance(start, t), s.settings)
      s.settings.slots.midday.on = true
      check(screenFor({ ...s, session: undefined, log: [entry], route: { kind: 'done', entry, saved } }), 'done')
    }
  }
})
