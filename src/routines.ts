// What to brush, in what order and for how long, per brush type.
//
// Both routines give the teeth at least the two minutes dentists recommend.
// - Manual, in-depth: one surface at a time around the whole mouth.
// - Electric, in-depth: one quadrant at a time, 30 s each, so the steps line
//   up with the 30-second pacer and 2-minute auto-off most electric brushes have.

export type BrushType = 'manual' | 'round' | 'sonic'
export type Routine = 'basic' | 'deep'
export type Surface = 'outer' | 'inner' | 'chew' | 'all'

// Quadrants in brushing order, named from the user's own point of view.
// 4 is the tongue.
export const UR = 0, UL = 1, LL = 2, LR = 3, TONGUE = 4
export type Area = 0 | 1 | 2 | 3 | 4
export const AREA_NAMES = ['Upper right', 'Upper left', 'Lower left', 'Lower right', 'Tongue'] as const

export interface Step { area: Area; surface: Surface; secs: number }

export const BRUSH_TYPES: BrushType[] = ['manual', 'round', 'sonic']
export const BRUSH_NAMES: Record<BrushType, string> = {
  manual: 'Manual',
  round: 'Electric, round',
  sonic: 'Electric, sonic',
}
export const ROUTINE_NAMES: Record<Routine, string> = { basic: 'Basic', deep: 'In-depth' }
export const SURFACE_NAMES: Record<Surface, string> = {
  outer: 'Outer sides', inner: 'Inner sides', chew: 'Chewing tops', all: 'All sides',
}

const QUADS: Area[] = [UR, UL, LL, LR]

export function stepsFor(routine: Routine, brush: BrushType): Step[] {
  if (routine === 'basic') return QUADS.map(area => ({ area, surface: 'all', secs: 30 }))
  const tongue: Step = { area: TONGUE, surface: 'all', secs: 20 }
  if (brush === 'manual') {
    const round = (surface: Surface, secs: number) => QUADS.map((area): Step => ({ area, surface, secs }))
    return [...round('outer', 15), ...round('inner', 15), ...round('chew', 10), tongue]
  }
  return [
    ...QUADS.flatMap((area): Step[] => [
      { area, surface: 'outer', secs: 12 },
      { area, surface: 'inner', secs: 12 },
      { area, surface: 'chew', secs: 6 },
    ]),
    tongue,
  ]
}

export const totalSecs = (steps: Step[]) => steps.reduce((n, s) => n + s.secs, 0)

// At most three short lines beside the mouth map.
export function tipFor(step: Step, brush: BrushType): string {
  if (step.area === TONGUE) {
    return brush === 'manual' ? 'Brush gently,\nback to front.' : 'Brush off.\nSweep gently,\nback to front.'
  }
  if (brush === 'manual') {
    switch (step.surface) {
      case 'outer': return 'Tilt toward the gums.\nShort, gentle strokes.'
      case 'inner': return 'Tilt toward the gums.\nHold it upright behind\nthe front teeth.'
      case 'chew': return 'Brush flat on top,\nback and forth.'
      case 'all': return 'Tilt toward the gums.\nShort, gentle strokes,\nthen inside and on top.'
    }
  }
  if (brush === 'round') {
    switch (step.surface) {
      case 'chew': return 'Rest on top of each\ntooth. No scrubbing.'
      case 'all': return 'Hold on each tooth:\noutside, inside, top.\nNo scrubbing.'
      default: return 'Hold on each tooth,\nfollow the gum line.\nNo scrubbing.'
    }
  }
  switch (step.surface) {
    case 'chew': return 'Glide slowly along\nthe tops. Light touch.'
    case 'all': return 'Tilt toward the gums.\nGlide slowly: outside,\ninside, then on top.'
    default: return 'Tilt toward the gums.\nGlide slowly.\nLight touch.'
  }
}
