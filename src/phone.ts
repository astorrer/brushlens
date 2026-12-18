// The page in the Even app on the phone: a mirror of the glasses, the stats,
// and the settings.

import {
  REMIND_DAYS, SLOTS, SLOT_NAMES, START_HOURS, addDays, addedEntry, brushDay, brushUse, enabledSlots, slotDone, clock, computeStats, dateKey, duration, parseDay, plural, timeOfDay,
  type Entry, type Settings, type Slot,
} from './model.ts'
import { AREA_NAMES, BRUSH_NAMES, BRUSH_TYPES, ROUTINE_NAMES, type BrushType, type Routine } from './routines.ts'
import { drawMirror } from './render.ts'
import { LIST_Y, ROW_H, SCREEN, type Action, type Route, type Screen, type State } from './screens.ts'
import { exportBackup, importBackup } from './store.ts'
import type { Input } from './main.ts'

interface App {
  state: State
  connected: boolean
  current(): Screen
  input(kind: Input): void
  select(index: number): void
  act(a: Action): void
  go(r: Route): void
  problem(): string
  canEdit(): boolean // false while the saved log couldn't be read
  saveSettings(): void
  replaceBrush(): void
  noun(): string
  setLog(log: Entry[], settings?: Settings): Promise<boolean>
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

function el(tag: string, cls = '', text = ''): HTMLElement {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text) e.textContent = text
  return e
}

function fill(select: HTMLSelectElement, options: [string, string][]) {
  select.replaceChildren(...options.map(([value, text]) => new Option(text, value)))
}

// Asks once more before doing something that can't be undone.
function confirmTap(button: HTMLButtonElement, run: () => void, again = 'Tap again to confirm') {
  const label = button.textContent!
  let timer: ReturnType<typeof setTimeout> | undefined
  button.addEventListener('click', () => {
    if (timer) {
      clearTimeout(timer)
      timer = undefined
      button.textContent = label
      run()
    } else {
      button.textContent = again
      timer = setTimeout(() => { timer = undefined; button.textContent = label }, 3000)
    }
  })
}

export class Phone {
  private app: App
  private statsFor = ''
  private showing = 8 // recent sessions listed
  private undo?: { settings: Settings; log: Entry[]; done: string }

  constructor(app: App) {
    this.app = app
    this.bind()
  }

  private bind() {
    const { app } = this
    const { state } = app
    $('version').textContent = `Brush Lens ${__APP_VERSION__}`

    const mirror = $<HTMLCanvasElement>('mirror')
    mirror.addEventListener('click', e => {
      const rows = app.current().rows
      if (!rows) return app.input('tap')
      const box = mirror.getBoundingClientRect()
      const row = Math.floor((((e.clientY - box.top) / box.height) * SCREEN.height - (app.current().listY ?? LIST_Y)) / ROW_H)
      if (row >= 0 && row < rows.length) app.select(row)
    })
    $('back').addEventListener('click', () => app.input('double'))
    $('pause').addEventListener('click', () => app.input('tap'))
    $('previous').addEventListener('click', () => app.input('previous'))
    $('next').addEventListener('click', () => app.input('next'))
    $('finish').addEventListener('click', () => {
      if (state.session?.running) app.input('double') // pause first
      app.input('double')
    })

    // Brush
    const type = $<HTMLSelectElement>('brush-type')
    fill(type, BRUSH_TYPES.map(t => [t, BRUSH_NAMES[t]]))
    type.addEventListener('change', () => { state.settings.brush!.type = type.value as BrushType; app.saveSettings() })
    const since = $<HTMLInputElement>('brush-since')
    since.addEventListener('change', () => {
      if (since.value && since.value <= dateKey(new Date())) state.settings.brush!.since = since.value
      app.saveSettings()
    })
    const remind = $<HTMLSelectElement>('brush-remind')
    fill(remind, REMIND_DAYS.map(d => [String(d), d ? `After ${d} days` : 'Off']))
    remind.addEventListener('change', () => { state.settings.brush!.remindDays = Number(remind.value); app.saveSettings() })
    confirmTap($<HTMLButtonElement>('brush-replace'), () => app.replaceBrush())

    // History
    $('more').addEventListener('click', () => { this.showing += 20; this.updateDetails() })
    const addDay = $<HTMLSelectElement>('add-day')
    const addSlot = $<HTMLSelectElement>('add-slot')
    const addRoutine = $<HTMLSelectElement>('add-routine')
    fill(addRoutine, (['basic', 'deep'] as Routine[]).map(r => [r, ROUTINE_NAMES[r]]))
    const addCheck = () => {
      const done = addDay.value && addSlot.value && slotDone(state.log, addDay.value, addSlot.value as Slot)
      const locked = !app.canEdit()
      $('add-note').textContent = locked ? "Your saved log couldn't be read, so adding is paused. Close the app and open it again."
        : done ? 'That one is already logged.' : 'Logged as a full session of the routine. It counts for your streak and your brush.'
      $<HTMLButtonElement>('add-go').disabled = locked || !!done
    }
    $('add').addEventListener('toggle', () => {
      const today = brushDay(new Date(), state.settings)
      fill(addDay, Array.from({ length: 7 }, (_, i) => {
        const key = addDays(today, -i)
        return [key, i === 0 ? 'Today' : i === 1 ? 'Yesterday' : parseDay(key).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })]
      }))
      fill(addSlot, enabledSlots(state.settings).map(k => [k, SLOT_NAMES[k]]))
      addRoutine.value = state.settings.routine
      addCheck()
    })
    addDay.addEventListener('change', addCheck)
    addSlot.addEventListener('change', addCheck)
    $('add-go').addEventListener('click', async () => {
      const entry = addedEntry(state.settings, state.log, addDay.value, addSlot.value as Slot, addRoutine.value as Routine, new Date())
      const ok = await app.setLog([...state.log, entry].sort((a, b) => a.id - b.id))
      $('add-note').textContent = ok ? `Added: ${SLOT_NAMES[entry.slot].toLowerCase()}, ${addDay.selectedOptions[0].text.toLowerCase()}.` : "Couldn't save it. Try again."
      $<HTMLButtonElement>('add-go').disabled = ok
    })

    // Schedule
    const routine = $<HTMLSelectElement>('routine')
    fill(routine, (['basic', 'deep'] as Routine[]).map(r => [r, ROUTINE_NAMES[r]]))
    routine.addEventListener('change', () => { state.settings.routine = routine.value as Routine; app.saveSettings() })
    for (const k of SLOTS) {
      const row = el('label', 'field')
      const select = el('select') as HTMLSelectElement
      select.id = `slot-${k}`
      const [from, to] = START_HOURS[k]
      const hours = Array.from({ length: to - from + 1 }, (_, i) => (from + i) * 60)
      fill(select, [['off', 'Off'], ...hours.map((m): [string, string] => [String(m), `From ${timeOfDay(m)}`])])
      select.addEventListener('change', () => this.setSlot(k, select.value))
      row.append(el('span', '', SLOT_NAMES[k]), select)
      $('slots').append(row)
    }

    // Data
    const say = (text: string) => { $('data-note').textContent = text }
    const box = $<HTMLTextAreaElement>('backup')
    $('copy').addEventListener('click', async () => {
      box.value = exportBackup(state.settings, state.log)
      let ok = false
      try { await navigator.clipboard.writeText(box.value); ok = true } catch {
        box.select()
        try { ok = document.execCommand('copy') } catch { /* stays selected */ }
      }
      say(ok ? 'Backup copied. Paste it somewhere safe, such as a note.' : 'Copy the selected text and keep it somewhere safe.')
    })
    const undoButton = $<HTMLButtonElement>('undo')
    // Restore and Delete log can be taken back until the page closes.
    const replace = async (log: Entry[], settings: Settings | undefined, done: string, failed: string) => {
      const before = { settings: structuredClone(state.settings), log: state.log }
      const ok = await app.setLog(log, settings)
      this.undo = ok ? { ...before, done } : undefined
      undoButton.hidden = !ok
      say(ok ? done : failed)
    }
    confirmTap($<HTMLButtonElement>('restore'), async () => {
      try {
        const { settings, log, skipped } = importBackup(box.value)
        const note = skipped ? ` ${plural(skipped, 'damaged session')} left out.` : ''
        await replace(log, settings, `Restored ${plural(log.length, 'session')}.${note}`, "Couldn't save the restored log. Try again.")
      } catch (e) { say((e as Error).message) }
    }, 'Tap again to replace your log')
    confirmTap($<HTMLButtonElement>('erase'), async () => {
      box.value = ''
      await replace([], undefined, 'Your brushing log is deleted.', "Couldn't delete the log. Try again.")
    }, 'Tap again to delete')
    undoButton.addEventListener('click', async () => {
      const u = this.undo
      if (!u) return
      const ok = await app.setLog(u.log, u.settings)
      if (ok) { this.undo = undefined; undoButton.hidden = true }
      say(ok ? 'Undone. Your log is back as it was.' : "Couldn't undo. Try again.")
    })
  }

  private setSlot(k: Slot, value: string) {
    const { slots } = this.app.state.settings
    if (value === 'off') {
      if (SLOTS.some(o => o !== k && slots[o].on)) slots[k].on = false
    } else slots[k] = { on: true, start: Number(value) }
    this.app.saveSettings()
  }

  // Called on every frame; the stats are rebuilt only when they change.
  update() {
    const { app } = this
    const { state } = app
    const sc = app.current()
    drawMirror($<HTMLCanvasElement>('mirror'), sc)
    $('title').textContent = sc.title
    const x = state.route.kind === 'session' ? state.session : undefined
    $('controls').hidden = !x
    $('back').hidden = !sc.back
    if (x) $('pause').textContent = !x.running ? 'Resume' : x.leadMs > 0 ? 'Start now' : 'Pause'

    const problem = app.problem()
    $('status').textContent = problem || (app.connected ? 'On your glasses' : 'Preview, no glasses connected')
    $('status').classList.toggle('error', !!problem)

    const ready = !!state.settings.brush
    $('details').hidden = !ready
    $('welcome').hidden = ready
    const key = JSON.stringify([state.settings, state.log.length, state.log.at(-1)?.id, dateKey(state.now), state.now.getHours()])
    if (ready && key !== this.statsFor) {
      this.statsFor = key
      this.updateDetails()
    }
  }

  private updateDetails() {
    const { settings, log, now } = this.app.state
    const brush = settings.brush!
    const t = computeStats(log, settings, now)
    const tiles: [string, string][] = [
      [String(t.streak), 'day streak'],
      [t.weekGoal ? `${t.weekDone}/${t.weekGoal}` : '-', 'last 7 days'],
      [t.avgSecs ? clock(t.avgSecs) : '-', 'average'],
      [String(t.total), t.total === 1 ? 'session' : 'sessions'],
    ]
    $('tiles').replaceChildren(...tiles.map(([value, label]) => {
      const d = el('div', 'tile')
      d.append(el('b', '', value), el('span', '', label))
      return d
    }))
    const rows = SLOTS.filter(k => t.week.some(c => c.goal.includes(k) || c.done.includes(k)))
    const week = $('week')
    week.replaceChildren(el('span'), ...t.week.map(c => el('span', 'day', parseDay(c.day).toLocaleDateString([], { weekday: 'narrow' }))))
    for (const k of rows) {
      week.append(el('span', 'slot', SLOT_NAMES[k]))
      for (const c of t.week) {
        const on = c.done.includes(k)
        const dot = el('span', `dot${on ? ' on' : c.goal.includes(k) ? '' : ' none'}`)
        dot.title = `${c.day}: ${on ? 'done' : 'not done'}`
        week.append(dot)
      }
    }
    $('least').textContent = t.least === undefined ? '' : `${AREA_NAMES[t.least]} got the least time over the last 30 days.`

    const recent = log.slice(-this.showing).reverse()
    $('recent').replaceChildren(...recent.map(e => {
      const li = el('li')
      const when = new Date(e.id).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
      const text = el('div')
      const day = e.added ? parseDay(e.day).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }) : when
      text.append(el('b', '', `${SLOT_NAMES[e.slot]}, ${clock(e.secs)}`), el('span', '', `${day}, ${ROUTINE_NAMES[e.routine].toLowerCase()}${e.added ? ', added by hand' : ''}`))
      const del = el('button', 'link', 'Delete') as HTMLButtonElement
      del.type = 'button'
      del.disabled = !this.app.canEdit()
      confirmTap(del, () => void this.app.setLog(log.filter(o => o.id !== e.id)), 'Sure?')
      li.append(text, del)
      return li
    }))
    $('no-recent').hidden = recent.length > 0
    $('recent-count').textContent = log.length > 8 ? `Showing ${recent.length} of ${log.length}` : ''
    $('more').hidden = recent.length >= log.length

    const use = brushUse(brush, log, now)
    const noun = this.app.noun()
    $('brush-use').textContent = `Used for ${plural(use.uses, 'session')} (${duration(use.secs)}) over ${plural(use.days, 'day')}.`
    $('brush-due').textContent = use.due ? `Time for a new ${noun}.` : brush.remindDays ? `${plural(use.left, 'day')} until you're reminded to replace it.` : ''
    $('brush-due').classList.toggle('due', use.due)
    $<HTMLSelectElement>('brush-type').value = brush.type
    $<HTMLInputElement>('brush-since').value = brush.since
    $<HTMLInputElement>('brush-since').max = dateKey(now)
    $<HTMLSelectElement>('brush-remind').value = String(brush.remindDays)
    $<HTMLSelectElement>('routine').value = settings.routine
    for (const k of SLOTS) $<HTMLSelectElement>(`slot-${k}`).value = settings.slots[k].on ? String(settings.slots[k].start) : 'off'
  }
}
