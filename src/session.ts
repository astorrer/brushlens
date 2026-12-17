// A brushing session as plain data, moved forward by elapsed time. Nothing
// here uses timers, so a throttled or locked phone only delays the drawing:
// the next advance() catches up.

import { stepsFor, totalSecs, type BrushType, type Routine, type Step } from './routines.ts'
import type { SlotOrExtra } from './model.ts'

export const LEAD_IN_MS = 5000
// A longer silence than this means the app was asleep, not that someone was
// still brushing. The session pauses where it was.
export const MAX_GAP_MS = 5 * 60_000

export interface Session {
  startedAt: number
  slot: SlotOrExtra
  routine: Routine
  brush: BrushType
  brushId: number
  leadMs: number // left before the first step starts
  step: number // equals the number of steps when finished
  stepMs: number // elapsed in this step
  did: number[] // ms brushed in each step
  running: boolean
  at: number // time of the last advance
}

export function startSession(o: Pick<Session, 'slot' | 'routine' | 'brush' | 'brushId'>, now: number): Session {
  return { ...o, startedAt: now, leadMs: LEAD_IN_MS, step: 0, stepMs: 0, did: stepsFor(o.routine, o.brush).map(() => 0), running: true, at: now }
}

export const sessionSteps = (s: Session): Step[] => stepsFor(s.routine, s.brush)
export const isDone = (s: Session) => s.step >= sessionSteps(s).length
export const brushedMs = (s: Session) => s.did.reduce((a, b) => a + b, 0)
export const areaMs = (s: Session) =>
  sessionSteps(s).reduce((out, { area }, i) => { out[area] += s.did[i] ?? 0; return out }, [0, 0, 0, 0, 0])

export function advance(s: Session, now: number): Session {
  let left = Math.max(0, now - s.at)
  if (!s.running || isDone(s)) return { ...s, at: now }
  if (left > MAX_GAP_MS) return { ...s, running: false, at: now }
  const steps = sessionSteps(s)
  const next = { ...s, did: [...s.did], at: now }
  const lead = Math.min(left, next.leadMs)
  next.leadMs -= lead
  left -= lead
  while (left > 0 && next.step < steps.length) {
    const { secs } = steps[next.step]
    const used = Math.min(left, secs * 1000 - next.stepMs)
    next.stepMs += used
    next.did[next.step] += used
    left -= used
    if (next.stepMs >= secs * 1000) { next.step++; next.stepMs = 0 }
  }
  return next
}

export const pause = (s: Session, now: number): Session => ({ ...advance(s, now), running: false })
export const resume = (s: Session, now: number): Session => ({ ...s, running: true, at: now })

export const skipLead = (s: Session, now: number): Session => ({ ...s, leadMs: 0, at: now })
export const skipStep = (s: Session): Session => ({ ...s, leadMs: 0, step: s.step + 1, stepMs: 0 })
// Restarts the step, or goes to the one before if it only just began.
export function previousStep(s: Session): Session {
  return { ...s, step: s.stepMs > 3000 ? s.step : Math.max(0, s.step - 1), stepMs: 0 }
}

// Guide time still to come, in ms.
export function remainingMs(s: Session): number {
  const steps = sessionSteps(s)
  return totalSecs(steps.slice(s.step)) * 1000 - s.stepMs
}
