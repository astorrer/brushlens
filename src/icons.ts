// Today's times of day as little pictures: a sunrise, a full sun and a moon,
// each with a tick when brushed or a cross when not. Line art, like the mouth.

import type { Slot } from './model.ts'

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
