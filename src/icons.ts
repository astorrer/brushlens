// Today's times of day as little pictures: a sunrise, a full sun and a moon,
// each with a tick when brushed or a cross when not. Line art, like the mouth.

import type { Slot } from './model.ts'
import type { BrushType } from './routines.ts'

export const DAY = { w: 288, h: 32 }
const SLOT_W = 84 // icon, mark and the space before the next one

export interface DayMark { slot: Slot; done: boolean }

const BRIGHT = '#fff'
const DIM = '#9a9a9a'

export const dayKey = (marks: DayMark[]) => marks.map(m => `${m.slot}${+m.done}`).join(',')

function sunrise(ctx: CanvasRenderingContext2D) {
  // A half sun on the horizon, with rays.
  ctx.beginPath()
  ctx.arc(14, 22, 7, Math.PI, 0)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(1, 22.5)
  ctx.lineTo(27, 22.5)
  for (const a of [180, 225, 270, 315, 360]) {
    const r = (a * Math.PI) / 180
    ctx.moveTo(14 + Math.cos(r) * 10.5, 22 + Math.sin(r) * 10.5)
    ctx.lineTo(14 + Math.cos(r) * 14, 22 + Math.sin(r) * 14)
  }
  ctx.stroke()
}

function sun(ctx: CanvasRenderingContext2D) {
  ctx.beginPath()
  ctx.arc(14, 16, 6, 0, Math.PI * 2)
  ctx.stroke()
  ctx.beginPath()
  for (let i = 0; i < 8; i++) {
    const r = (i * Math.PI) / 4
    ctx.moveTo(14 + Math.cos(r) * 9.5, 16 + Math.sin(r) * 9.5)
    ctx.lineTo(14 + Math.cos(r) * 13, 16 + Math.sin(r) * 13)
  }
  ctx.stroke()
}

function crescent(ctx: CanvasRenderingContext2D) {
  // Drawn as a filled shape on black, then hollowed, so it stays line art.
  const fill = ctx.strokeStyle as string
  ctx.save()
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(13, 16, 11, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.arc(19, 11, 10, 0, Math.PI * 2)
  ctx.fill()
  // Hollow it out: the same two circles, each shrunk by the line width.
  ctx.beginPath()
  ctx.arc(13, 16, 11 - ctx.lineWidth, 0, Math.PI * 2)
  ctx.save()
  ctx.clip()
  ctx.beginPath()
  ctx.rect(0, 0, 40, 40)
  ctx.arc(19, 11, 10 + ctx.lineWidth, 0, Math.PI * 2, true)
  ctx.clip()
  ctx.fillRect(0, 0, 40, 40)
  ctx.restore()
  ctx.restore()
}
function tick(ctx: CanvasRenderingContext2D) {
  ctx.beginPath()
  ctx.moveTo(35, 16)
  ctx.lineTo(41, 23)
  ctx.lineTo(53, 8)
  ctx.stroke()
}

function cross(ctx: CanvasRenderingContext2D) {
  ctx.beginPath()
  ctx.moveTo(37, 10)
  ctx.lineTo(49, 22)
  ctx.moveTo(49, 10)
  ctx.lineTo(37, 22)
  ctx.stroke()
}

const ICONS: Record<Slot, (ctx: CanvasRenderingContext2D) => void> = { morning: sunrise, midday: sun, evening: crescent }

export function drawDay(ctx: CanvasRenderingContext2D, marks: DayMark[]) {
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  marks.forEach((m, i) => {
    ctx.save()
    ctx.translate(i * SLOT_W + 1, 0)
    ctx.strokeStyle = m.done ? BRIGHT : DIM
    ctx.lineWidth = 2
    ICONS[m.slot](ctx)
    ctx.lineWidth = 3
    ;(m.done ? tick : cross)(ctx)
    ctx.restore()
  })
}

// The user's toothbrush, lying at a slight angle, bristles up.
export const BRUSH_PIC = { w: 256, h: 144 }

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
  ctx.stroke()
}

export function drawBrush(ctx: CanvasRenderingContext2D, type: BrushType) {
  const place = new DOMMatrix().translate(BRUSH_PIC.w / 2 - 12, BRUSH_PIC.h / 2 + 22).rotate(-34).scale(0.64)
  ctx.save()
  ctx.transform(place.a, place.b, place.c, place.d, place.e, place.f)
  ctx.lineWidth = 2.5
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.strokeStyle = BRIGHT
  ctx.fillStyle = '#000'
  if (type === 'manual') {
    roundRect(ctx, -112, -7, 150, 16, 8) // handle
    ctx.beginPath() // neck, narrowing toward the head
    ctx.moveTo(36, -5); ctx.lineTo(66, -3); ctx.lineTo(66, 5); ctx.lineTo(36, 7)
    ctx.stroke()
    roundRect(ctx, 64, -6, 48, 12, 6) // head
    ctx.strokeStyle = DIM
    roundRect(ctx, -96, -2, 60, 6, 3) // grip
    ctx.strokeStyle = BRIGHT
    for (let i = 0; i < 5; i++) roundRect(ctx, 68 + i * 8.6, -24, 5.5, 17, 2) // tufts
  } else {
    roundRect(ctx, -112, -16, 118, 34, 15) // body
    ctx.beginPath() // power button
    ctx.arc(-30, 1, 6, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = DIM
    ctx.beginPath() // charge light
    ctx.arc(-62, 1, 2.5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = BRIGHT
    roundRect(ctx, 4, -6, 66, 12, 6) // neck
    if (type === 'round') {
      ctx.beginPath() // round head, seen from the side, bristles up
      ctx.ellipse(86, 0, 18, 8, 0, 0, Math.PI * 2)
      ctx.fill(); ctx.stroke()
      for (let i = 0; i < 4; i++) roundRect(ctx, 73 + i * 7.5, -24, 4.5, 16, 2)
    } else {
      roundRect(ctx, 66, -6, 44, 12, 6) // slim sonic head
      for (let i = 0; i < 5; i++) roundRect(ctx, 69 + i * 8, -23, 5, 16, 2)
    }
  }
  ctx.restore()
  const tip = place.transformPoint(new DOMPoint(90, -26)) // above the bristles
  bubbles(ctx, tip.x, tip.y)
}

// Foam rising off the bristles. Each bubble has a highlight, so it reads as a
// sphere; nearer (bigger) ones are brighter.
// Offsets from the top of the bristles, in pixels; they rise straight up
// whatever the brush's angle.
const BUBBLES: [number, number, number][] = [
  [-2, -8, 6], [13, -15, 4.5], [-14, -14, 3.5], [24, -4, 3.5],
  [3, -27, 3], [21, -30, 5], [-9, -32, 2], [10, -40, 2.5], [33, -20, 2],
]

function bubbles(ctx: CanvasRenderingContext2D, x0: number, y0: number) {
  ctx.lineCap = 'round'
  for (const [dx, dy, r] of BUBBLES) {
    const x = x0 + dx
    const y = y0 + dy
    const near = r / 6
    ctx.lineWidth = 1 + near
    ctx.strokeStyle = `rgb(${Array(3).fill(Math.round(130 + 125 * near)).join(',')})`
    ctx.fillStyle = '#000'
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    if (r >= 3) {
      ctx.strokeStyle = BRIGHT
      ctx.lineWidth = 1.2
      ctx.beginPath() // the shine, up and to the left
      ctx.arc(x, y, r * 0.55, Math.PI * 1.1, Math.PI * 1.45)
      ctx.stroke()
    }
  }
}
