// Every glasses screen as plain data: text boxes, at most one list, and
// images. The glasses renderer and the phone's mirror both draw from this.
//
// Limits: 576x288, at most 8 text/list containers besides 4 images, and
// exactly one container that captures input.

import {
  BRUSH_NAMES, BRUSH_TYPES, AREA_NAMES, ROUTINE_NAMES, SURFACE_NAMES, TONGUE, stepsFor, tipFor, totalSecs,
  type BrushType, type Routine,
} from './routines.ts'
import { isDone, remainingMs, sessionSteps, type Session } from './session.ts'
import {
  SLOTS, SLOT_NAMES, brushDay, brushNoun, brushUse, clock, computeStats, counts, dayCell, duration, enabledSlots, plural, suggest, timeOfDay,
  type Entry, type Settings, type Slot, type SlotOrExtra,
} from './model.ts'
import { DAY, dayKey, drawDay, type DayMark } from './icons.ts'
import { ARCH, WEEK, drawArch, drawWeek, quadrantKey, sessionView, weekKey, type MouthView } from './mouth.ts'

export const SCREEN = { width: 576, height: 288 }
export const ROW_H = 40
export const LIST_Y = 44
const M = 12
const CELL_X = 300
const SIDE_X = 280

// The progress bar is text, which costs far less to send than an image: an
// outlined box, filled with "|" marks (4 px each in the glasses' font), with a
// space (5 px) between steps.
const BAR_W = 276
const MARK = 4
const GAP = 7
export function progressMarks(s: Session): string {
  const steps = sessionSteps(s)
  const total = steps.reduce((n, x) => n + x.secs, 0)
  const room = BAR_W - 20 - (steps.length - 1) * GAP
  const marks = steps.map(x => Math.max(1, Math.floor((x.secs / total) * room / MARK)))
  return steps.map((x, i) => {
    if (i > s.step) return ''
    const done = Math.min(1, (s.did[i] ?? 0) / (x.secs * 1000))
    return '|'.repeat(Math.round(done * marks[i])) + (i < s.step ? ' ' : '')
  }).join('').trimEnd() || ' '
}

export type Route =
  | { kind: 'setup' } | { kind: 'home' } | { kind: 'session' } | { kind: 'done'; entry: Entry; saved: boolean }
  | { kind: 'stats' } | { kind: 'brush' } | { kind: 'replace' } | { kind: 'settings' }

export type Action =
  | { do: 'go'; to: Route }
  | { do: 'choose-brush'; type: BrushType }
  | { do: 'start'; slot: SlotOrExtra; routine: Routine }
  | { do: 'cycle'; what: 'type' | 'remind' | 'routine' | Slot }
  | { do: 'replace' }
  | { do: 'session'; what: 'toggle' | 'next' | 'previous' | 'finish' }

export type Tone = 'bright' | 'dim'
export interface Box { x: number; y: number; w: number; h: number; text: string; tone?: Tone; capture?: boolean; rule?: boolean; frame?: boolean }
export interface Row { label: string; cell?: string; act: Action }
export interface Picture { x: number; y: number; w: number; h: number; key: string; draw: (ctx: CanvasRenderingContext2D) => void }
export interface Screen {
  title: string // for the phone page
  boxes: Box[]
  rows?: Row[]
  cards?: Row[] // big choices side by side; State.pick is the selected one
  menu?: Row[] // the glasses' hold-for-menu actions
  pictures: Picture[]
  back?: Route // missing on a root page, where a double tap exits
}

export interface State {
  settings: Settings
  log: Entry[]
  route: Route
  session?: Session
  now: Date
  phase: number // animation frame, 0..7
  pick: number // selected card
}

const go = (kind: 'home' | 'stats' | 'brush' | 'settings' | 'replace'): Action => ({ do: 'go', to: { kind } })
const HOME: Route = { kind: 'home' }

// Widths of printable ASCII in the glasses' font, measured with
// @evenrealities/pretext (too big to ship just for this).
const ASCII_W = [5,4,6,15,13,14,16,4,7,7,8,10,5,10,5,8,12,8,12,12,13,12,12,13,12,12,4,5,10,10,10,12,17,14,12,12,12,11,11,12,12,6,9,12,10,16,12,12,12,12,12,12,12,12,14,16,14,14,13,7,8,7,10,9,4,12,11,11,11,11,10,11,11,4,7,10,4,16,11,11,11,11,8,11,8,12,12,16,12,12,10,9,4,9,16]
export const textWidth = (t: string) => [...t].reduce((n, c) => n + (ASCII_W[c.charCodeAt(0) - 32] ?? 16), 0)
// Text is always left-aligned on the glasses, so pad with spaces (5 px each).
// Moving the box instead would rebuild the page whenever the width changed.
const alignRight = (t: string, w: number) => ' '.repeat(Math.max(0, Math.floor((w - 2 - textWidth(t)) / ASCII_W[0]))) + t

function header(left: string, right: string): Box[] {
  const rw = SCREEN.width - 384 - M
  return [
    { x: M, y: 6, w: 360, h: 32, text: left },
    { x: 384, y: 6, w: rw, h: 32, text: alignRight(right, rw), tone: 'dim' },
    { x: M, y: 38, w: SCREEN.width - 2 * M, h: 2, text: ' ', rule: true },
  ]
}

function listScreen(title: string, right: string, rows: Row[], back?: Route, footer?: string): Screen {
  const cells = rows.flatMap((r, i): Box[] => r.cell === undefined ? [] : [{
    x: CELL_X, y: LIST_Y + 6 + i * ROW_H, w: SCREEN.width - CELL_X - M, h: ROW_H - 6, text: r.cell, tone: 'dim',
  }])
  const foot: Box[] = footer ? [{ x: M + 8, y: 252, w: SCREEN.width - 2 * M - 8, h: 32, text: footer, tone: 'dim' }] : []
  return { title, boxes: [...header(title, right), ...cells, ...foot], rows, pictures: [], back }
}

const time = (now: Date) => now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const brushName = (slot: SlotOrExtra) => `${SLOT_NAMES[slot]} brush`

function setup(): Screen {
  return listScreen('Which brush do you use?', 'Brush Lens',
    BRUSH_TYPES.map(type => ({ label: BRUSH_NAMES[type], act: { do: 'choose-brush', type } })),
    undefined, 'Swipe to move, tap to choose. Change it any time.')
}

function todayMarks(s: State): DayMark[] {
  const goal = enabledSlots(s.settings)
  const cell = dayCell(s.log, brushDay(s.now, s.settings), goal)
  return goal.map(slot => ({ slot, done: cell.done.includes(slot) }))
}

function brushLine(s: State): string {
  const b = s.settings.brush!
  const use = brushUse(b, s.log, s.now)
  if (use.due) return 'Time to replace it'
  return b.remindDays ? `Day ${use.days + 1} of ${b.remindDays}` : `In use ${plural(use.days, 'day')}`
}

const ROUTINE_HINT: Record<Routine, string> = { basic: 'Each quarter, all sides', deep: 'Every surface, then tongue' }
const CARD = { y: 52, h: 138, w: 270 }

function home(s: State): Screen {
  const { settings, log, now } = s
  const brush = settings.brush!
  const slot = suggest(log, settings, now)
  const other: Routine = settings.routine === 'basic' ? 'deep' : 'basic'
  const cards: Row[] = [settings.routine, other].map(routine => ({
    label: ROUTINE_NAMES[routine], act: { do: 'start', slot, routine },
  }))
  const pick = Math.min(s.pick, cards.length - 1)
  const marks = todayMarks(s)
  const card = (i: number): Box => {
    const routine = i === 0 ? settings.routine : other
    return {
      x: M + i * (CARD.w + M), y: CARD.y, w: CARD.w, h: CARD.h, frame: true, tone: i === pick ? 'bright' : 'dim',
      text: `${ROUTINE_NAMES[routine]}\n${clock(totalSecs(stepsFor(routine, brush.type)))}\n${ROUTINE_HINT[routine]}\n${i === pick ? 'Tap to start' : ' '}`,
    }
  }
  return {
    title: brushName(slot),
    boxes: [
      // Swipes go to this empty box, so no visible line scrolls. It is far
      // taller than one line, so the glasses never show a scroll marker, and
      // it stays clear of the pictograms, which flicker when a box over them
      // takes a swipe.
      { x: 0, y: CARD.y, w: SCREEN.width, h: CARD.h, text: ' ', capture: true },
      ...header(brushName(slot), time(now)),
      card(0), card(1),
      { x: M + 8 + 3 * 84, y: 200, w: SCREEN.width - 2 * M - 8 - 3 * 84, h: 32, text: marks.every(m => m.done) ? 'All done. Nice work.' : ' ', tone: 'dim' },
      { x: M + 8, y: 242, w: SCREEN.width - 2 * M - 8, h: 32, text: 'Hold for stats, your brush and settings', tone: 'dim' },
    ],
    cards,
    menu: navMenu('home', s),
    pictures: [{ x: M + 8, y: 200, w: DAY.w, h: DAY.h, key: dayKey(marks), draw: ctx => drawDay(ctx, marks) }],
  }
}

// One image per quadrant (the user's right is on the right), so a frame only
// resends the quarter being brushed.
function mouth(view: MouthView): Picture[] {
  const half = ARCH.w / 2
  return [0, 1, 2, 3].map(area => {
    const upper = area < 2
    const left = area === 1 || area === 2
    return {
      x: 12 + (left ? 0 : half), y: upper ? 4 : 152, w: half, h: ARCH.h, key: quadrantKey(view, area),
      draw: (ctx: CanvasRenderingContext2D) => {
        ctx.translate(left ? 0 : -half, 0)
        drawArch(ctx, view, upper)
      },
    }
  })
}

function session(s: State): Screen {
  const x = s.session!
  const steps = sessionSteps(x)
  const step = steps[Math.min(x.step, steps.length - 1)]
  const upcoming = steps[x.step + 1]
  const left = Math.ceil((step.secs * 1000 - x.stepMs) / 1000)
  const lead = x.leadMs > 0
  const name = (i: typeof step) => AREA_NAMES[i.area]
  const side = (y: number, h: number, text: string, tone?: Tone, capture = false): Box => ({ x: SIDE_X, y, w: SCREEN.width - SIDE_X - 4, h, text, tone, capture })
  const surface = step.area === TONGUE ? 'Last step' : SURFACE_NAMES[step.surface]
  // In 5-second steps: each change is one more send to the glasses.
  let status = `${clock(Math.ceil(remainingMs(x) / 5000) * 5)} to go`
  if (!x.running) status = 'Tap to resume\nDouble-tap to finish'
  else if (lead) status = 'Tap to start now'
  else if (left <= 5 && upcoming) {
    status = upcoming.area === step.area ? `Next: ${SURFACE_NAMES[upcoming.surface].toLowerCase()}` : `Next: ${name(upcoming).toLowerCase()}`
  } else if (left <= 5) status = 'Almost done'
  return {
    title: `${brushName(x.slot)}, ${ROUTINE_NAMES[x.routine].toLowerCase()}`,
    boxes: [
      side(10, 32, name(step)),
      side(38, 32, surface, 'dim'),
      side(62, 32, !x.running ? 'Paused' : lead ? `Starts in ${Math.ceil(x.leadMs / 1000)}` : clock(left), 'bright', true),
      { x: SIDE_X, y: 94, w: BAR_W, h: 32, text: ' ', frame: true },
      { x: SIDE_X + 6, y: 96, w: BAR_W - 8, h: 28, text: progressMarks(x) },
      side(136, 82, tipFor(step, x.brush), 'dim'),
      side(222, 54, status),
    ],
    pictures: [
      ...mouth(sessionView(x, x.running && !lead ? s.phase : 0)),
    ],
  }
}

function done(s: State, e: Entry, saved: boolean): Screen {
  const steps = stepsFor(e.routine, e.brush)
  const planned = [0, 0, 0, 0, 0]
  for (const st of steps) planned[st.area] += st.secs
  const cover = planned.map((p, i) => Array(3).fill(p ? Math.min(1, (e.areas[i] ?? 0) / p) : 0) as number[])
  const stats = computeStats(s.log, s.settings, s.now)
  const lines = !counts(e)
    ? ['Saved to your log.', 'It needs 1:30 to count', 'for your streak.']
    : [stats.streak ? `${stats.streak}-day streak` : '', todayShort(s), e.full ? '' : 'Stopped early'].filter(Boolean)
  if (!saved) lines.splice(0, 3, 'Could not save this', 'session on the phone.')
  const side = (y: number, h: number, text: string, tone?: Tone, capture = false): Box => ({ x: SIDE_X, y, w: SCREEN.width - SIDE_X - 4, h, text, tone, capture })
  return {
    title: 'Session saved',
    boxes: [
      side(16, 32, counts(e) ? `${brushName(e.slot)} done` : 'Short session'),
      side(52, 32, `${clock(e.secs)} brushed`),
      side(100, 90, lines.join('\n') || ' ', 'dim'),
      side(246, 32, 'Tap to continue', 'bright', true),
    ],
    pictures: mouth({ cover, brush: e.brush, tongue: planned[TONGUE] > 0 }),
    back: HOME,
  }
}

function todayShort(s: State): string {
  const goal = enabledSlots(s.settings)
  const cell = dayCell(s.log, brushDay(s.now, s.settings), goal)
  const todo = goal.filter(k => !cell.done.includes(k))
  return todo.length ? `To do: ${todo.map(k => SLOT_NAMES[k].toLowerCase()).join(', ')}` : 'All done for today'
}

function stats(s: State): Screen {
  const t = computeStats(s.log, s.settings, s.now)
  const lines: [string, string][] = [
    ['Streak', plural(t.streak, 'day')],
    ['Best', plural(t.best, 'day')],
    ['7 days', t.weekGoal ? `${t.weekDone} of ${t.weekGoal}` : '-'],
    ['Average', t.avgSecs ? clock(t.avgSecs) : '-'],
    ['Sessions', String(t.total)],
    ['Total', duration(t.totalSecs)],
    ['Least time', t.least === undefined ? (t.total ? 'Even' : '-') : AREA_NAMES[t.least]],
  ]
  return {
    title: 'Stats',
    boxes: [
      ...header('Stats', time(s.now)),
      { x: M, y: 52, w: 116, h: 226, text: lines.map(l => l[0]).join('\n'), tone: 'dim', capture: true },
      { x: 132, y: 52, w: 160, h: 226, text: lines.map(l => l[1]).join('\n') },
      { x: 326, y: 52, w: 230, h: 32, text: 'Last 7 days', tone: 'dim' },
      { x: 326, y: 210, w: 238, h: 60, text: 'Double-tap to go back', tone: 'dim' },
    ],
    pictures: [{ x: 322, y: 90, w: WEEK.w, h: WEEK.h, key: weekKey(t.week), draw: ctx => drawWeek(ctx, t.week) }],
    back: HOME,
  }
}

function brush(s: State): Screen {
  const b = s.settings.brush!
  const use = brushUse(b, s.log, s.now)
  const noun = brushNoun(b.type)
  return listScreen('My brush', time(s.now), [
    { label: 'Type', cell: BRUSH_NAMES[b.type], act: { do: 'cycle', what: 'type' } },
    { label: 'Remind me after', cell: b.remindDays ? `${b.remindDays} days` : 'Off', act: { do: 'cycle', what: 'remind' } },
    { label: 'I replaced it', cell: brushLine(s), act: go('replace') },
  ], HOME, `This ${noun}: ${plural(use.uses, 'session')}, ${duration(use.secs)}`)
}

function replace(s: State): Screen {
  const noun = brushNoun(s.settings.brush!.type)
  return listScreen(`New ${noun}?`, time(s.now), [
    { label: 'Yes, start counting from today', act: { do: 'replace' } },
    { label: 'No, go back', act: go('brush') },
  ], { kind: 'brush' }, 'Your brushing log is kept.')
}

function settings(s: State): Screen {
  const { routine, slots } = s.settings
  return listScreen('Settings', time(s.now), [
    { label: 'Usual routine', cell: ROUTINE_NAMES[routine], act: { do: 'cycle', what: 'routine' } },
    ...SLOTS.map((k): Row => ({
      label: SLOT_NAMES[k], cell: slots[k].on ? `From ${timeOfDay(slots[k].start)}` : 'Off', act: { do: 'cycle', what: k },
    })),
  ], HOME, 'Tap to change')
}

// The hold menu: the other places to go. Labels should rarely change, since a
// new label means rebuilding the page.
function navMenu(here: Route['kind'], s: State): Row[] {
  const { settings, log, now } = s
  const streak = computeStats(log, settings, now).streak
  const items: [Route['kind'], Row][] = [
    ['home', { label: 'Home', act: { do: 'go', to: HOME } }],
    ['stats', { label: streak ? `Stats (${streak}-day streak)` : 'Stats', act: go('stats') }],
    ['brush', { label: brushUse(settings.brush!, log, now).due ? 'My brush (replace it)' : 'My brush', act: go('brush') }],
    ['settings', { label: 'Settings', act: go('settings') }],
  ]
  return items.filter(([k]) => k !== here && !(here === 'replace' && k === 'brush')).map(([, r]) => r)
}

const SESSION_MENU: Row[] = [
  { label: 'Pause or resume', act: { do: 'session', what: 'toggle' } },
  { label: 'Next step', act: { do: 'session', what: 'next' } },
  { label: 'Previous step', act: { do: 'session', what: 'previous' } },
  { label: 'Finish and save', act: { do: 'session', what: 'finish' } },
]

export function screenFor(s: State): Screen {
  const screen = screenOf(s)
  if (!s.settings.brush || screen.menu) return screen
  const here = s.route.kind === 'session' && !s.session ? 'home' : s.route.kind
  return { ...screen, menu: here === 'session' ? SESSION_MENU : navMenu(here, s) }
}

function screenOf(s: State): Screen {
  const r = s.route
  if (!s.settings.brush) return setup()
  switch (r.kind) {
    case 'session': return s.session && !isDone(s.session) ? session(s) : home(s)
    case 'done': return done(s, r.entry, r.saved)
    case 'stats': return stats(s)
    case 'brush': return brush(s)
    case 'replace': return replace(s)
    case 'settings': return settings(s)
    default: return home(s)
  }
}
