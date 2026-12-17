// Draws a Screen on the glasses, and on a canvas for the phone's mirror.

import {
  CreateStartUpPageContainer, ImageContainerProperty, ImageRawDataUpdate, ListContainerProperty, ListItemContainerProperty,
  MenuContainerProperty, MenuItemProperty,
  RebuildPageContainer, TextContainerProperty, TextContainerUpgrade, type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'
import { LIST_Y, ROW_H, SCREEN, type Box, type Picture, type Screen } from './screens.ts'

// Grey sent -> brightness shown, measured in evenhub-simulator 0.9.5.
const RESPONSE = [[0, 0], [17, 96], [34, 131], [51, 157], [68, 179], [85, 197], [102, 214], [119, 230], [136, 244], [153, 255]]
const PANEL_LUT = Uint8Array.from({ length: 256 }, (_, want) => {
  const i = Math.max(1, RESPONSE.findIndex(([, b]) => b >= want))
  const [g0, b0] = RESPONSE[i - 1]
  const [g1, b1] = RESPONSE[i]
  return Math.round(g0 + ((want - b0) / (b1 - b0)) * (g1 - g0))
})

function paintPicture(p: Picture) {
  const canvas = document.createElement('canvas')
  canvas.width = p.w
  canvas.height = p.h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, p.w, p.h)
  p.draw(ctx)
  return { canvas, ctx }
}

function toPng(p: Picture): Uint8Array {
  const { canvas, ctx } = paintPicture(p)
  const img = ctx.getImageData(0, 0, p.w, p.h)
  for (let i = 0; i < img.data.length; i += 4) img.data[i] = img.data[i + 1] = img.data[i + 2] = PANEL_LUT[img.data[i + 1]]
  ctx.putImageData(img, 0, 0)
  const bin = atob(canvas.toDataURL('image/png').split(',')[1])
  return Uint8Array.from(bin, c => c.charCodeAt(0))
}

const LIST_ID = 1
const textId = (i: number) => 2 + i
const imageId = (i: number) => 20 + i
// textColor: 4 is full brightness, 0 the dimmest readable level.
const color = (b: Box) => (b.tone === 'dim' ? 0 : 4)

// Two screens with the same structure differ only in text and pixels.
// A frame's brightness can only change with a rebuild, so it is structure.
const structureOf = (s: Screen) => JSON.stringify([
  s.boxes.map(b => [b.x, b.y, b.w, b.h, b.frame && b.tone]), s.rows?.map(r => r.label), s.menu?.map(r => r.label),
  s.pictures.map(p => [p.x, p.y, p.w, p.h]),
])
// Borders can only change with a rebuild, which blanks every picture on the
// page, so a frame looks the same whatever its text's tone.
const borderOf = (b: Box) => (b.rule || b.frame ? 4 : 0)

function page(s: Screen) {
  // Once one container sets zOrderIndex all must, with unique values.
  const textObject = s.boxes.map((b, i) => new TextContainerProperty({
    xPosition: b.x, yPosition: b.y, width: b.w, height: b.h,
    borderWidth: b.rule || b.frame ? 1 : 0, borderColor: borderOf(b), borderRadius: b.frame && b.tone ? 6 : 0,
    paddingLength: b.frame && b.tone ? 8 : 0,
    containerID: textId(i), containerName: `text${i}`, content: b.text || ' ', textColor: color(b),
    isEventCapture: b.capture ? 1 : 0, zOrderIndex: 20 + i,
  }))
  const listObject = s.rows ? [new ListContainerProperty({
    // Exactly as tall as its rows: the firmware centres a list in spare space.
    xPosition: 12, yPosition: LIST_Y, width: 552, height: s.rows.length * ROW_H,
    borderWidth: 0, borderColor: 0, paddingLength: 0, containerID: LIST_ID, containerName: 'list',
    isEventCapture: 1, zOrderIndex: 10,
    itemContainer: new ListItemContainerProperty({
      itemCount: s.rows.length, itemWidth: 548, isItemSelectBorderEn: 1, itemName: s.rows.map(r => r.label),
    }),
  })] : []
  const imageObject = s.pictures.map((p, i) => new ImageContainerProperty({
    xPosition: p.x, yPosition: p.y, width: p.w, height: p.h,
    containerID: imageId(i), containerName: `image${i}`, zOrderIndex: 1 + i,
  }))
  // Omitting the menu on a rebuild clears the previous page's menu.
  const menuObject = s.menu ? new MenuContainerProperty({
    menuItems: s.menu.map((r, i) => new MenuItemProperty({ itemName: r.label, itemID: i + 1 })),
  }) : undefined
  return { containerTotalNum: textObject.length + listObject.length + imageObject.length, textObject, listObject, imageObject, menuObject }
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export class Glasses {
  private shown?: { structure: string; texts: string[]; pictures: string[] }
  private created = false
  private busy = false
  private dirty = false
  private bridge: EvenAppBridge
  private current: () => Screen

  constructor(bridge: EvenAppBridge, current: () => Screen) {
    this.bridge = bridge
    this.current = current
  }

  // True while the glasses show the same layout the app is on. Input that
  // arrives in between was meant for the old screen.
  inSync = () => this.shown?.structure === structureOf(this.current())

  // Frames never queue up: while one is being sent, later calls only mark the
  // screen dirty, and the newest state is drawn when the link is free again.
  async paint(): Promise<void> {
    this.dirty = true
    if (this.busy) return
    this.busy = true
    let failures = 0
    try {
      while (this.dirty) {
        this.dirty = false
        let ok = false
        try { ok = await this.send(this.current()) } catch (e) { console.warn('paint failed', e) }
        if (ok) failures = 0
        else if (++failures <= 5) { this.dirty = true; await sleep(400) } // e.g. the system menu is closing
      }
    } finally { this.busy = false }
  }

  private async send(s: Screen): Promise<boolean> {
    const structure = structureOf(s)
    const key = (b: Box) => `${color(b)}|${b.text}`
    if (this.shown?.structure !== structure) {
      this.shown = undefined
      const p = page(s)
      let ok = !this.created && (await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer(p))) === 0
      // A page already exists if the web view reloaded; then rebuild it.
      if (!ok) ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer(p))
      if (!ok) return false
      this.created = true
      this.shown = { structure, texts: s.boxes.map(key), pictures: s.pictures.map(() => '') }
    }
    const shown = this.shown!
    for (const [i, b] of s.boxes.entries()) {
      if (shown.texts[i] === key(b)) continue
      if (!(await this.bridge.textContainerUpgrade(new TextContainerUpgrade({
        containerID: textId(i), containerName: `text${i}`, content: b.text || ' ', textColor: color(b),
      })))) return false
      shown.texts[i] = key(b)
    }
    for (const [i, p] of s.pictures.entries()) {
      if (shown.pictures[i] === p.key) continue
      const r = await this.bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: imageId(i), containerName: `image${i}`, imageData: toPng(p) }))
      if (r !== 'success') { console.warn('image failed', r); return false }
      shown.pictures[i] = p.key
    }
    return true
  }
}

// ---------- phone mirror ----------

const INK = { bright: '#4ade80', dim: '#2f9a55' }

export function drawMirror(canvas: HTMLCanvasElement, s: Screen) {
  const ctx = canvas.getContext('2d')!
  ctx.globalCompositeOperation = 'source-over'
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, SCREEN.width, SCREEN.height)
  for (const p of s.pictures) ctx.drawImage(paintPicture(p).canvas, p.x, p.y)
  ctx.globalCompositeOperation = 'multiply'
  ctx.fillStyle = INK.bright
  ctx.fillRect(0, 0, SCREEN.width, SCREEN.height)
  ctx.globalCompositeOperation = 'source-over'
  ctx.font = '19px -apple-system, Roboto, system-ui, sans-serif'
  ctx.textBaseline = 'middle'
  for (const b of s.boxes) {
    ctx.fillStyle = INK[b.tone ?? 'bright']
    if (b.rule) ctx.fillRect(b.x, b.y, b.w, 1)
    if (b.rule) continue
    const pad = b.frame && b.tone ? 8 : 0
    if (b.frame) {
      ctx.strokeStyle = INK.dim
      ctx.lineWidth = 1
      ctx.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1)
    }
    b.text.split('\n').forEach((line, i) => ctx.fillText(line, b.x + pad, b.y + pad + 14 + i * 27))
  }
  ctx.fillStyle = INK.bright
  s.rows?.forEach((r, i) => ctx.fillText(r.label, 22, LIST_Y + i * ROW_H + ROW_H / 2))
}
