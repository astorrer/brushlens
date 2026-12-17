// The animated mouth map, the session progress bar and the week chart.
//
// Everything is drawn in display brightness (0 = off, 255 = full green); the
// renderer maps it to the panel's response curve before sending.
//
// The map is a mirror view: the user's right is on the right. Each arch is its
// own image, so only the arch being brushed is resent while it animates.

import { AREA_NAMES, TONGUE, UL, LR, type BrushType, type Step, type Surface } from './routines.ts'
import { sessionSteps, type Session } from './session.ts'
import type { DayCell } from './model.ts'
import { SLOTS } from './model.ts'

export const ARCH = { w: 256, h: 132 }
export const TEETH = 7
// Sizes follow real tooth proportions (about 3 units per mm), back to front:
// two molars, two premolars, the canine, two incisors.
type ToothType = 'molar' | 'premolar' | 'canine' | 'incisor'
const TYPES: ToothType[] = ['molar', 'molar', 'premolar', 'premolar', 'canine', 'incisor', 'incisor']
const WIDTHS = [29, 31, 21, 21, 22, 19, 25] // along the arch
const DEPTHS = [32, 33, 26, 27, 23, 15, 16] // cheek to tongue
const HEIGHTS = [12, 12, 11, 11, 12, 10, 10] // crown height: how much of the side shows
// The arch is a horseshoe: part of an ellipse, round at the front and still
// widening gently at the back.
const ARCH_W = 92 // the ellipse's half width
const ARCH_D = 150 // the ellipse's depth
const ARCH_END = (78 * Math.PI) / 180 // how far round it goes

const grey = (b: number) => `rgb(${b},${b},${b})`
const TODO = 160
const NEXT = 225
const DONE = 195
const HOT = 255
const PULSE = 150

export interface MouthView {
  cover: number[][] // per area, per band (outer, middle, inner): 0..1 brushed
  active?: { area: number; surface: Surface; at: number; phase: number } // at: 0..1 through the step
  brush: BrushType
  tongue: boolean
}

const BANDS: Record<Surface, number[]> = { outer: [0], chew: [1], inner: [2], all: [0, 1, 2] }

export function sessionView(s: Session, phase: number): MouthView {
  const steps = sessionSteps(s)
  const cover = AREA_NAMES.map(() => [0, 0, 0])
  steps.forEach((st: Step, i) => {
    for (const b of BANDS[st.surface]) cover[st.area][b] = Math.min(1, (s.did[i] ?? 0) / (st.secs * 1000))
  })
  const st = steps[s.step]
  return {
    cover, brush: s.brush, tongue: steps.some(x => x.area === TONGUE),
    active: st && { area: st.area, surface: st.surface, at: s.stepMs / (st.secs * 1000), phase },
  }
}

// Position of a tooth in its quadrant's brushing order. The path is one loop:
// up from the back on the right, across the front, and back along the bottom.
const order = (area: number, tooth: number) => (area === UL || area === LR ? TEETH - 1 - tooth : tooth)
const currentIndex = (at: number) => Math.min(TEETH - 1, Math.floor(at * TEETH))

// What an arch looks like, as a string: the image is resent only if it changes.
export function archKey(v: MouthView, upper: boolean): string {
  const areas = upper ? [0, 1] : [2, 3, 4]
  const a = v.active && areas.includes(v.active.area) ? v.active : undefined
  const steps = (area: number) => v.cover[area].map(c => Math.floor(c * (area === TONGUE ? 10 : TEETH) + 1e-6)).join('')
  return `${upper}|${areas.map(steps).join(',')}|${a ? `${a.area}${a.surface}${a.area === TONGUE ? Math.floor(a.at * 10) : currentIndex(a.at)}:${a.phase}` : ''}|${v.brush}${v.tongue}`
}

// ---------- a little 3D ----------
//
// The lower arch in world units: x to the user's right (a mirror view),
// y up from the gums, d from the front teeth back toward the throat. The
// camera looks at it from the front and above, so tops and outer sides show
// and back teeth come out smaller. The upper arch is the same picture flipped.

type V3 = [number, number, number] // x, y, d
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: V3): V3 => { const n = Math.hypot(...a); return [a[0] / n, a[1] / n, a[2] / n] }
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

const CAMERA: V3 = [0, 250, -130]
const FORWARD = unit(sub([0, 0, 70], CAMERA))
const RIGHT: V3 = [1, 0, 0]
const UP = cross(FORWARD, RIGHT)
const LIGHT = unit([-0.35, 0.85, -0.6])

type P2 = [number, number]
const rawProject = (p: V3): [number, number, number] => {
  const r = sub(p, CAMERA)
  const z = dot(r, FORWARD)
  return [dot(r, RIGHT) / z, -dot(r, UP) / z, z]
}

type Kind = 'outer' | 'inner' | 'side'
interface Face { pts: V3[]; normal: V3; kind: Kind | 'top' }
interface Model {
  area: number; tooth: number; center: V3; out: V3; along: V3; height: number; half: number
  walls: Face[]; top: Face[]; rim: V3[]; grooves: [V3, V3][]; depth: number
}

const normalOf = (pts: V3[], inside: V3): V3 => {
  let n = unit(cross(sub(pts[1], pts[0]), sub(pts[2], pts[0])))
  const mid = pts.reduce((m, p) => [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length, m[2] + p[2] / pts.length] as V3, [0, 0, 0] as V3)
  if (dot(n, sub(mid, inside)) < 0) n = [-n[0], -n[1], -n[2]]
  return n
}

// The crown's outline seen from above, in (out, along) units around its centre.
function outline(type: ToothType, a: number, b: number): P2[] {
  const pts: P2[] = []
  const n = 28
  for (let k = 0; k < n; k++) {
    const t = (k / n) * Math.PI * 2
    const [c, s] = [Math.cos(t), Math.sin(t)]
    // A superellipse: squarer for molars, oval for premolars and canines,
    // and a flat-faced stadium for the incisors.
    const e = type === 'molar' ? 0.75 : type === 'incisor' ? 0.75 : 0.9
    const sx = Math.sign(c) * Math.abs(c) ** e
    const sy = Math.sign(s) * Math.abs(s) ** e
    // Canines come to a rounded point on the cheek side.
    const bulge = type === 'canine' && c > 0 ? 1 + 0.22 * c ** 4 : 1
    // Molars have four lobes, premolars two.
    const lobes = type === 'molar' ? 1 - 0.11 * Math.cos(4 * t) : type === 'premolar' ? 1 + 0.08 * Math.cos(2 * t) : 1
    // Incisors are wedges: wide at the lip, narrow on the tongue side.
    const wedge = type === 'incisor' ? 0.78 + 0.22 * sx : 1
    pts.push([a * sx * bulge * lobes, b * sy * lobes * wedge])
  }
  return pts
}

function toothModel(area: number, i: number, t: { x: number; d: number; nx: number; nd: number; w: number }): Model {
  const type = TYPES[i]
  const sign = area === 0 || area === 3 ? 1 : -1
  const center: V3 = [sign * (t.x + 0.5), 0, t.d]
  const out: V3 = [sign * t.nx, 0, t.nd]
  const along: V3 = [-out[2], 0, out[0]]
  const a = DEPTHS[i] / 2
  const b = t.w / 2
  const h = HEIGHTS[i]
  const at = ([r, s]: P2, y: number, k = 1): V3 => [center[0] + (out[0] * r + along[0] * s) * k, y, center[2] + (out[2] * r + along[2] * s) * k]
  const ring = outline(type, a, b)
  // The crown's side profile, gum to biting edge: [height, width]. Crowns
  // narrow at the gum, bulge, and round off toward the top.
  const profile: [number, number][] = {
    incisor: [[0, 0.72], [0.5, 0.96], [0.82, 1], [1, 0.9]],
    canine: [[0, 0.68], [0.5, 0.96], [0.82, 1], [1, 0.88]],
    premolar: [[0, 0.62], [0.5, 0.95], [0.82, 1], [1, 0.86]],
    molar: [[0, 0.74], [0.5, 0.96], [0.8, 1], [1, 0.88]],
  }[type] as [number, number][]
  const inside: V3 = [center[0], h / 2, center[2]]
  const walls: Face[] = []
  for (let j = 0; j < profile.length - 1; j++) {
    const [[y0, k0], [y1, k1]] = [profile[j], profile[j + 1]]
    ring.forEach((p, k) => {
      const q = ring[(k + 1) % ring.length]
      const pts: V3[] = [at(p, y0 * h, k0), at(q, y0 * h, k0), at(q, y1 * h, k1), at(p, y1 * h, k1)]
      const normal = normalOf(pts, inside)
      const nr = dot(normal, out) / Math.hypot(normal[0], normal[2])
      walls.push({ pts, normal, kind: nr > 0.55 ? 'outer' : nr < -0.55 ? 'inner' : 'side' })
    })
  }
  const topScale = profile.at(-1)![1]
  const rim = ring.map(p => at(p, h, topScale))
  // The biting surface: a cusp for the canine, a shallow bowl with grooves
  // for molars and premolars, a thin edge for incisors.
  const centre: V3 = at([0, 0], h - (type === 'incisor' ? 0.5 : 1.5))
  const top: Face[] = rim.map((p, k) => {
    const pts: V3[] = [p, rim[(k + 1) % rim.length], centre]
    const normal = normalOf(pts, [center[0], -100, center[2]])
    return { pts, normal, kind: 'top' as const }
  })
  const grooves: [V3, V3][] = []
  if (type === 'molar') grooves.push([at([0, -b * 0.55], h - 1), at([0, b * 0.55], h - 1)], [at([-a * 0.5, b * 0.1], h - 1), at([a * 0.5, -b * 0.1], h - 1)])
  if (type === 'premolar') grooves.push([at([0, -b * 0.5], h - 1), at([0, b * 0.5], h - 1)])
  return { area, tooth: i, center, out, along, height: h, half: a, walls, top, rim, grooves, depth: rawProject([center[0], h, center[2]])[2] }
}

// Places the teeth along one half of the U, spaced by their widths.
const MODELS: Model[] = (() => {
  // The path from the midline at the front to the back, in (x, d).
  const path: P2[] = []
  for (let k = 0; k <= 200; k++) {
    const t = (k / 200) * ARCH_END
    path.push([ARCH_W * Math.sin(t), ARCH_D * (1 - Math.cos(t))])
  }
  const lens = [0]
  for (let k = 1; k < path.length; k++) lens.push(lens[k - 1] + Math.hypot(path[k][0] - path[k - 1][0], path[k][1] - path[k - 1][1]))
  const total = lens.at(-1)!
  const scale = total / WIDTHS.reduce((x, y) => x + y, 0)
  const pointAt = (len: number) => {
    const k = Math.max(1, lens.findIndex(l => l >= len))
    const [p, q] = [path[k - 1], path[k]]
    const tx = q[0] - p[0]
    const td = q[1] - p[1]
    const n = Math.hypot(tx, td)
    return { x: p[0], d: p[1], nx: td / n, nd: -tx / n } // outward: to the cheek and lips
  }
  // From the front: incisors first.
  let at = 0
  const quarter = [...WIDTHS].reverse().map(raw => {
    const w = raw * scale
    const p = pointAt(at + w / 2)
    at += w
    return { ...p, w: w - 1.5 }
  }).reverse()
  return [0, 1, 2, 3].flatMap(area => quarter.map((t, i) => toothModel(area, i, t)))
})()

// The tongue: a flat oval inside the lower arch, filled back to front in strips.
const TONGUE_STRIPS = 10
const TONGUE_D: [number, number] = [36, 112]
const tongueHalf = (d: number) => {
  const m = (TONGUE_D[0] + TONGUE_D[1]) / 2
  const r = (TONGUE_D[1] - TONGUE_D[0]) / 2
  return 23 * Math.sqrt(Math.max(0, 1 - ((d - m) / r) ** 2))
}
const tongueOutline = (): V3[] => {
  const left: V3[] = []
  const right: V3[] = []
  for (let k = 0; k <= 16; k++) {
    const d = TONGUE_D[0] + ((TONGUE_D[1] - TONGUE_D[0]) * k) / 16
    right.push([tongueHalf(d), 4, d])
    left.unshift([-tongueHalf(d), 4, d])
  }
  return [...right, ...left]
}
// Strip 0 is at the back.
const tongueStrip = (k: number): V3[] => {
  const span = (TONGUE_D[1] - TONGUE_D[0]) / TONGUE_STRIPS
  const d1 = TONGUE_D[1] - k * span
  const d0 = d1 - span
  const pts: V3[] = []
  for (let j = 0; j <= 4; j++) { const d = d0 + (span * j) / 4; pts.push([tongueHalf(d), 4, d]) }
  for (let j = 4; j >= 0; j--) { const d = d0 + (span * j) / 4; pts.push([-tongueHalf(d), 4, d]) }
  return pts
}

// Where the brush sits for each surface of a tooth.
function brushAnchor(m: Model, surface: Surface): V3 {
  const off = surface === 'chew' ? 0 : (surface === 'inner' ? -1 : 1) * (m.half + 8)
  const y = surface === 'chew' ? m.height + 7 : m.height * 0.55
  return [m.center[0] + m.out[0] * off, y, m.center[2] + m.out[2] * off]
}
const BRUSH_REACH = 10.5 // half the brush's length plus its stroke, in world units

// Scales the projection so the teeth fill the image, with room for the brush
// at every position it can take.
const FIT = (() => {
  const pts: V3[] = MODELS.flatMap(m => [
    ...[...m.walls, ...m.top].flatMap(f => f.pts),
    ...(['outer', 'inner', 'chew'] as Surface[]).flatMap(sf => {
      const a = brushAnchor(m, sf)
      return [-1, 1].map((k): V3 => [a[0] + m.along[0] * BRUSH_REACH * k, a[1], a[2] + m.along[2] * BRUSH_REACH * k])
    }),
  ])
  const all = pts.map(rawProject)
  const xs = all.map(p => p[0])
  const ys = all.map(p => p[1])
  const pad = 7 // the brush's line width and dark halo
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
  const k = Math.min((ARCH.w - 2 * pad) / (x1 - x0), (ARCH.h - 2 * pad) / (y1 - y0))
  return { k, x: ARCH.w / 2 - ((x0 + x1) / 2) * k, y: ARCH.h / 2 - ((y0 + y1) / 2) * k }
})()

function project(p: V3, upper: boolean): P2 {
  const [x, y] = rawProject(p)
  const sy = FIT.y + y * FIT.k
  return [FIT.x + x * FIT.k, upper ? ARCH.h - sy : sy]
}

function polygon(ctx: CanvasRenderingContext2D, pts: V3[], upper: boolean) {
  ctx.beginPath()
  pts.forEach((p, i) => { const [x, y] = project(p, upper); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y) })
  ctx.closePath()
}

const shade = (level: number, normal: V3) => grey(Math.round(level * (0.5 + 0.5 * Math.max(0, dot(normal, LIGHT)))))
const facing = (f: Face) => dot(f.normal, sub(CAMERA, f.pts[0])) > 0

const FACE_BAND: Record<Face['kind'], number> = { outer: 0, top: 1, inner: 2, side: -1 }

// Line art: unbrushed surfaces are outlines, and brushing fills them in.
// levels: per band (outer, top, inner), 0 for not brushed yet.
function drawTooth(ctx: CanvasRenderingContext2D, m: Model, levels: number[], line: number, upper: boolean, mark?: Surface) {
  const lit = Math.max(...levels)
  const walls = m.walls.filter(facing)
  const level = (f: Face) => (FACE_BAND[f.kind] < 0 ? Math.min(lit, DONE) * 0.85 : levels[FACE_BAND[f.kind]])
  const near = (f: Face) => -rawProject(f.pts[2])[2]
  const all = [...walls, ...[...m.top].sort((x, y) => near(x) - near(y))]
  const stroke = (pts: V3[], width: number, b: number) => {
    polygon(ctx, pts, upper)
    ctx.lineWidth = width
    ctx.strokeStyle = grey(b)
    ctx.stroke()
  }
  ctx.lineJoin = ctx.lineCap = 'round'
  // A dark margin keeps it apart from the tooth behind it, then every face is
  // stroked and filled over, which leaves only the outline of the whole tooth.
  for (const f of all) stroke(f.pts, 5, 0)
  for (const f of all) stroke(f.pts, 2.6, line)
  for (const f of all) {
    const l = level(f)
    polygon(ctx, f.pts, upper)
    ctx.fillStyle = ctx.strokeStyle = l ? shade(l, f.normal) : grey(0)
    ctx.lineWidth = 1
    ctx.fill()
    ctx.stroke() // hides seams between faces
  }
  // The edge of the biting surface, and the grooves as narrow slots.
  if (m.rim.length) stroke(m.rim, 1.4, levels[1] ? Math.round(levels[1] * 0.4) : line)
  for (const [p, q] of m.grooves) {
    const seg = () => { ctx.beginPath(); ctx.moveTo(...project(p, upper)); ctx.lineTo(...project(q, upper)) }
    seg()
    ctx.lineWidth = 4.2
    ctx.strokeStyle = grey(levels[1] ? Math.round(levels[1] * 0.4) : line)
    ctx.stroke()
    seg()
    ctx.lineWidth = 1.8
    ctx.strokeStyle = levels[1] ? shade(levels[1], [0, 1, 0]) : grey(0)
    ctx.stroke()
  }
  // The side being brushed gets a bright rim, even where it faces away.
  if (mark === 'outer' || mark === 'inner') {
    ctx.lineWidth = 3
    ctx.strokeStyle = grey(HOT)
    for (const f of m.walls.filter(w => w.kind === mark)) {
      ctx.beginPath()
      ctx.moveTo(...project(f.pts[3], upper))
      ctx.lineTo(...project(f.pts[2], upper))
      ctx.stroke()
    }
  }
}

// The brush, beside the tooth being brushed. Its movement shows the technique:
// short strokes (manual), a spinning head that stays put (round), or a glide.
function brushMark(ctx: CanvasRenderingContext2D, anchor: V3, along: V3, upper: boolean, brush: BrushType, phase: number) {
  const ends = [-1, 1].map(s => project([anchor[0] + along[0] * 7 * s, anchor[1], anchor[2] + along[2] * 7 * s], upper))
  let [dx, dy] = [ends[1][0] - ends[0][0], ends[1][1] - ends[0][1]]
  const len = Math.max(6, Math.hypot(dx, dy) / 2)
  const n = Math.hypot(dx, dy) || 1
  dx /= n
  dy /= n
  const [cx, cy] = project(anchor, upper)
  const halo = (draw: () => void, width: number) => {
    ctx.lineCap = 'round'
    ctx.strokeStyle = grey(0)
    ctx.lineWidth = width + 4
    draw()
    ctx.stroke()
    ctx.strokeStyle = grey(HOT)
    ctx.lineWidth = width
    draw()
    ctx.stroke()
  }
  if (brush === 'round') {
    const r = len * 0.7
    halo(() => { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2) }, 2)
    const a = (phase * Math.PI) / 4
    halo(() => { ctx.beginPath(); ctx.moveTo(cx - r * Math.cos(a), cy - r * Math.sin(a)); ctx.lineTo(cx + r * Math.cos(a), cy + r * Math.sin(a)) }, 2)
    return
  }
  const shift = brush === 'manual' ? (phase % 2 ? 0.45 : -0.45) * len : 0
  const [mx, my] = [cx + dx * shift, cy + dy * shift]
  halo(() => { ctx.beginPath(); ctx.moveTo(mx - dx * len, my - dy * len); ctx.lineTo(mx + dx * len, my + dy * len) }, 5)
  if (brush === 'sonic' && phase % 2) {
    // Short ticks across the head for the vibration.
    for (const s of [-0.6, 0, 0.6]) {
      const [px, py] = [mx + dx * len * s, my + dy * len * s]
      halo(() => { ctx.beginPath(); ctx.moveTo(px - dy * 5, py + dx * 5); ctx.lineTo(px + dy * 5, py - dx * 5) }, 1.5)
    }
  }
}

export function drawArch(ctx: CanvasRenderingContext2D, v: MouthView, upper: boolean) {
  ctx.lineJoin = 'round'
  const areas = upper ? [0, 1] : [2, 3]
  if (!upper && v.tongue) drawTongue(ctx, v)
  const models = MODELS.filter(m => areas.includes(m.area)).sort((a, b) => b.depth - a.depth)
  let brush: (() => void) | undefined
  for (const m of models) {
    const a = v.active?.area === m.area ? v.active : undefined
    const idx = order(m.area, m.tooth)
    const levels: number[] = v.cover[m.area].map(c => (idx < Math.floor(c * TEETH + 1e-6) ? DONE : 0))
    const now = a && idx === currentIndex(a.at)
    if (now) for (const b of BANDS[a.surface]) levels[b] = a.phase % 2 ? HOT : PULSE
        drawTooth(ctx, m, levels, now ? HOT : a ? NEXT : TODO, upper, now ? a.surface : undefined)
    if (now) {
      const anchor = brushAnchor(m, a.surface)
      brush = () => brushMark(ctx, anchor, m.along, upper, v.brush, a.phase)
    }
  }
  brush?.() // on top of everything
}

function drawTongue(ctx: CanvasRenderingContext2D, v: MouthView) {
  const a = v.active?.area === TONGUE ? v.active : undefined
  const done = Math.floor(v.cover[TONGUE][0] * TONGUE_STRIPS + 1e-6)
  const now = a ? Math.min(TONGUE_STRIPS - 1, Math.floor(a.at * TONGUE_STRIPS)) : -1
  for (let k = 0; k < TONGUE_STRIPS; k++) {
    const level = k === now ? (a!.phase % 2 ? HOT : PULSE) : k < done ? DONE : 0
    polygon(ctx, tongueStrip(k), false)
    ctx.fillStyle = grey(level)
    ctx.fill()
    ctx.strokeStyle = ctx.fillStyle
    ctx.lineWidth = 1
    ctx.stroke()
  }
  polygon(ctx, tongueOutline(), false)
  ctx.lineWidth = 1.5
  ctx.strokeStyle = grey(a ? HOT : TODO)
  ctx.stroke()
  if (a) {
    const span = (TONGUE_D[1] - TONGUE_D[0]) / TONGUE_STRIPS
    const d = TONGUE_D[1] - (now + 0.5) * span
    brushMark(ctx, [0, 12, d], [1, 0, 0], false, v.brush, a.phase)
  }
}

// ---------- session progress ----------

export const BAR = { w: 280, h: 20 }
const barFill = (s: Session, i: number, secs: number, w: number) => Math.round(Math.min(1, (s.did[i] ?? 0) / (secs * 1000)) * w)

function segments(s: Session) {
  const steps = sessionSteps(s)
  const total = steps.reduce((n, x) => n + x.secs, 0)
  const gap = 3
  const room = BAR.w - gap * (steps.length - 1)
  let x = 0
  return steps.map((st, i) => {
    const w = Math.floor((st.secs / total) * room)
    const seg = { x, w, fill: barFill(s, i, st.secs, w), on: i === s.step }
    x += w + gap
    return seg
  })
}
export const barKey = (s: Session) => segments(s).map(g => g.fill).join(',') + '@' + s.step

export function drawBar(ctx: CanvasRenderingContext2D, s: Session) {
  for (const g of segments(s)) {
    ctx.fillStyle = grey(g.on ? 110 : 70)
    ctx.fillRect(g.x, 6, g.w, 8)
    ctx.fillStyle = grey(g.on ? HOT : DONE)
    ctx.fillRect(g.x, 6, g.fill, 8)
  }
}

// ---------- week chart ----------

export const WEEK = { w: 224, h: 108 }
export const weekKey = (week: DayCell[]) => week.map(c => `${c.goal}:${c.done}:${c.extra}`).join('|')

// One column per day, one row per time of day: a disc for done, a small ring
// for not done. Today is underlined.
export function drawWeek(ctx: CanvasRenderingContext2D, week: DayCell[]) {
  const rows = SLOTS.filter(k => week.some(c => c.goal.includes(k) || c.done.includes(k)))
  const rowH = 96 / Math.max(2, rows.length)
  week.forEach((c, i) => {
    const x = 16 + i * 32
    rows.forEach((k, r) => {
      const y = rowH / 2 + r * rowH
      ctx.beginPath()
      if (c.done.includes(k)) {
        ctx.fillStyle = grey(235)
        ctx.arc(x, y, 11, 0, Math.PI * 2)
        ctx.fill()
      } else if (c.goal.includes(k)) {
        ctx.strokeStyle = grey(95)
        ctx.lineWidth = 2
        ctx.arc(x, y, 8, 0, Math.PI * 2)
        ctx.stroke()
      }
    })
    if (i === week.length - 1) {
      ctx.fillStyle = grey(150)
      ctx.fillRect(x - 11, 101, 22, 3)
    }
  })
}
