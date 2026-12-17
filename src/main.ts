import { OsEventTypeList, waitForEvenAppBridge, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import {
  REMIND_DAYS, START_HOURS, brushNoun, defaults, enabledSlots, newBrush, toEntry,
  type Entry, type Slot,
} from './model.ts'
import { BRUSH_TYPES } from './routines.ts'
import { Glasses } from './render.ts'
import { screenFor, type Action, type Route, type State } from './screens.ts'
import { advance, brushedMs, isDone, pause, previousStep, resume, skipLead, skipStep, startSession } from './session.ts'
import { Store, type KeyValue } from './store.ts'
import { Phone } from './phone.ts'

const FRAME_MS = 500
const MIN_LOG_MS = 10_000 // less than this was a false start
const RESUME_WITHIN_MS = 10 * 60_000

const HOME: Route = { kind: 'home' }
const state: State = { settings: defaults(), log: [], route: HOME, now: new Date(), phase: 0, pick: 0 }
let bridge: EvenAppBridge | undefined
let glasses: Glasses | undefined
let store: Store
let phone: Phone
let saveError = false

const current = () => screenFor(state)

function paint() {
  state.now = new Date()
  void glasses?.paint()
  phone.update()
}

async function keep(write: Promise<boolean>): Promise<boolean> {
  let ok = false
  try { ok = await write } catch (e) { console.error('save failed', e) }
  saveError = !ok
  return ok
}

// ---------- actions ----------

function go(route: Route) {
  if (route.kind === 'home' && state.route.kind !== 'home') state.pick = 0
  state.route = route
  paint()
}

function saveSettings() {
  void keep(store.saveSettings(state.settings)).then(() => phone.update())
  paint()
}

function replaceBrush() {
  const b = state.settings.brush!
  state.settings.brush = newBrush(b.type, new Date(), b.remindDays)
  saveSettings()
}

const nextOf = <T>(list: T[], v: T) => list[(list.indexOf(v) + 1) % list.length]

function cycleSlot(k: Slot) {
  const slot = state.settings.slots[k]
  const [from, to] = START_HOURS[k]
  const hour = Math.floor(slot.start / 60)
  const onlyOne = enabledSlots(state.settings).length === 1
  if (!slot.on) state.settings.slots[k] = { on: true, start: from * 60 }
  else if (hour < to) slot.start = (hour + 1) * 60
  else if (onlyOne) slot.start = from * 60 // at least one stays on
  else slot.on = false
}

function act(a: Action): void {
  const { settings } = state
  switch (a.do) {
    case 'go': return go(a.to)
    case 'choose-brush':
      settings.brush = newBrush(a.type, new Date())
      state.route = HOME
      return saveSettings()
    case 'start':
      state.session = startSession({ slot: a.slot, routine: a.routine, brush: settings.brush!.type, brushId: settings.brush!.id }, Date.now())
      void store.saveActive(state.session)
      return go({ kind: 'session' })
    case 'replace':
      state.route = { kind: 'brush' }
      return replaceBrush()
    case 'session':
      if (a.what === 'toggle') return input('tap')
      if (a.what === 'finish') {
        if (state.session?.running) input('double') // pauses first
        return input('double')
      }
      return input(a.what)
    case 'cycle':
      if (a.what === 'routine') settings.routine = settings.routine === 'basic' ? 'deep' : 'basic'
      else if (a.what === 'type') settings.brush!.type = nextOf(BRUSH_TYPES, settings.brush!.type)
      else if (a.what === 'remind') settings.brush!.remindDays = nextOf(REMIND_DAYS, settings.brush!.remindDays)
      else cycleSlot(a.what)
      return saveSettings()
  }
}

// ---------- the session ----------

const inSession = () => state.route.kind === 'session' && !!state.session

async function finish() {
  const x = state.session
  if (!x) return
  state.session = undefined
  if (brushedMs(x) < MIN_LOG_MS) {
    void store.saveActive(undefined)
    return go(HOME)
  }
  const entry = await logSession(x)
  go({ kind: 'done', entry, saved: !saveError })
}

async function logSession(x: NonNullable<State['session']>): Promise<Entry> {
  const entry = toEntry(x, state.settings)
  // The same session can't be logged twice, e.g. after a restart mid-save.
  state.log = [...state.log.filter(e => e.id !== entry.id), entry].sort((a, b) => a.id - b.id)
  const ok = await keep(store.saveMonth(state.log, entry.day.slice(0, 7)))
  if (ok) await store.saveActive(undefined).catch(() => false)
  return entry
}

function setSession(x: NonNullable<State['session']>) {
  state.session = x
  if (isDone(x)) return void finish()
  void store.saveActive(x)
  paint()
}

function tick() {
  state.phase = (state.phase + 1) % 8
  const x = state.session
  if (x && inSession() && x.running) {
    const next = advance(x, Date.now())
    const step = next.step !== x.step || !next.running
    state.session = next
    if (isDone(next)) return void finish()
    if (step) void store.saveActive(next)
    paint()
  } else if (state.phase === 0) paint() // keeps the clock right
}

// ---------- input, from the glasses, the ring or the phone ----------

export type Input = 'tap' | 'double' | 'next' | 'previous'

function input(kind: Input): void {
  const now = Date.now()
  const x = state.session
  if (x && inSession()) {
    if (kind === 'tap') setSession(!x.running ? resume(x, now) : x.leadMs > 0 ? skipLead(x, now) : pause(x, now))
    else if (kind === 'double') x.running ? setSession(pause(x, now)) : void finish()
    else if (kind === 'next') setSession(skipStep(advance(x, now)))
    else setSession(previousStep(advance(x, now)))
    return
  }
  const cards = current().cards
  if (cards) {
    if (kind === 'tap') return act(cards[Math.min(state.pick, cards.length - 1)].act)
    if (kind === 'next' || kind === 'previous') {
      const pick = Math.max(0, Math.min(cards.length - 1, state.pick + (kind === 'next' ? 1 : -1)))
      if (pick !== state.pick) { state.pick = pick; paint() }
      return
    }
  }
  if (kind === 'double') {
    const back = current().back
    if (back) go(back)
    else void bridge?.shutDownPageContainer(1) // root page: the system exit dialog
  } else if (kind === 'tap' && state.route.kind === 'done') go(HOME)
}

function select(index: number) {
  const row = current().rows?.[index]
  if (row) act(row.act)
}

function listen(b: EvenAppBridge) {
  // A tap is event type 0, which arrives as undefined.
  const typeOf = (e?: { eventType?: OsEventTypeList }) => (e ? e.eventType ?? OsEventTypeList.CLICK_EVENT : undefined)
  const stop = b.onEvenHubEvent(event => {
    const list = typeOf(event.listEvent)
    const types = [list, typeOf(event.textEvent), typeOf(event.sysEvent)]
    const has = (t: OsEventTypeList) => types.includes(t)
    if (has(OsEventTypeList.SYSTEM_EXIT_EVENT) || has(OsEventTypeList.ABNORMAL_EXIT_EVENT)) {
      if (state.session) void store.saveActive(pause(state.session, Date.now()))
      clearInterval(timer)
      stop()
      return
    }
    if (!glasses!.inSync()) return // meant for the screen before this one
    const picked = event.menuItemClickEvent?.itemID
    if (picked) {
      const item = current().menu?.[picked - 1]
      if (item) act(item.act)
      return
    }
    if (has(OsEventTypeList.DOUBLE_CLICK_EVENT)) input('double')
    else if (list === OsEventTypeList.CLICK_EVENT) select(event.listEvent?.currentSelectItemIndex ?? 0)
    else if (has(OsEventTypeList.CLICK_EVENT)) input('tap')
    else if (has(OsEventTypeList.SCROLL_BOTTOM_EVENT)) input('next')
    else if (has(OsEventTypeList.SCROLL_TOP_EVENT)) input('previous')
  })
}

// ---------- start ----------

const browserStorage: KeyValue = {
  async get(k) { try { return localStorage.getItem(k) ?? '' } catch { return '' } },
  async set(k, v) { try { localStorage.setItem(k, v); return true } catch { return false } },
}

async function restore() {
  const saved = await store.load()
  state.settings = saved.settings
  state.log = saved.log
  const x = saved.active
  if (!x || !state.settings.brush) return
  if (state.log.some(e => e.id === x.startedAt)) return void store.saveActive(undefined)
  if (Date.now() - x.at < RESUME_WITHIN_MS && !isDone(x)) {
    // Closed mid-session: pick up where it stopped, paused.
    state.session = { ...x, running: false, at: Date.now() }
    state.route = { kind: 'session' }
  } else if (brushedMs(x) >= MIN_LOG_MS) await logSession(x)
  else await store.saveActive(undefined)
}

let timer: ReturnType<typeof setInterval>

// The SDK's bridge object exists in any browser, so look for the app's own
// handler. Waiting generously matters: giving up too early on a slow phone
// would read the wrong storage and look like an empty log.
async function connect(): Promise<EvenAppBridge | undefined> {
  const inApp = () => !!(window as { flutter_inappwebview?: { callHandler?: unknown } }).flutter_inappwebview?.callHandler
  const giveUp = Date.now() + 5000 // by the clock: hidden pages run timers slowly
  while (!inApp()) {
    if (Date.now() > giveUp) return undefined
    await new Promise(r => setTimeout(r, 100))
  }
  return waitForEvenAppBridge()
}

async function main() {
  bridge = await connect()
  const b = bridge
  store = new Store(b
    ? { get: async k => (await b.getLocalStorage(k)) ?? '', set: (k, v) => b.setLocalStorage(k, v) }
    : browserStorage)
  let loadError = false
  try { await restore() } catch (e) { loadError = true; console.error('load failed', e) }
  phone = new Phone({
    state, current, input, select, act, go,
    connected: !!b,
    problem: () => loadError ? "Couldn't read your saved log. Close the app and open it again." : saveError ? "Couldn't save to this phone. Your last change may be lost." : '',
    saveSettings,
    replaceBrush,
    noun: () => brushNoun(state.settings.brush?.type ?? 'manual'),
    async setLog(log, settings) {
      state.log = log
      if (settings) state.settings = settings
      const ok = await keep(store.replaceLog(log))
      if (settings) await keep(store.saveSettings(settings))
      if (inSession()) paint()
      else go(HOME)
      return ok && !saveError
    },
  })
  if (b) {
    glasses = new Glasses(b, current)
    listen(b)
  }
  paint()
  timer = setInterval(tick, FRAME_MS)
}

void main()
