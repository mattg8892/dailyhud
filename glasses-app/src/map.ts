// Draws one sheet of the mini map: streets dim and thin, the route bright and thick.
import { PathBuilder, type Canvas } from 'rapp'
import { inks, MARKER, plainView, WINDOW, ZOOM } from './trip'

const ROUTE = 0xff44ff66
// By size of road, biggest first: how wide on the lens, and how bright.
const ROADS = [{ px: 2.4, color: 0xff1f8036 }, { px: 2, color: 0xff1c7331 }, { px: 1.6, color: 0xff19662b }, { px: 1.2, color: 0xff165a26 }]

export function drawSheet(canvas: Canvas, rect: { x: number; y: number; width: number; height: number }, i: number): void {
  const ink = inks[i]
  const x = rect.x + rect.width / 2
  const y = rect.y + rect.height / 2
  // Side streets first, so the bigger roads lie over them. Each size is one shape: quick to draw.
  for (let rank = ROADS.length - 1; rank >= 0; rank--) {
    const path = new PathBuilder()
    let any = false
    for (const r of ink.roads) {
      if (r[0] !== rank) continue
      any = true
      for (let k = 1; k + 1 < r.length; k += 2) {
        if (k === 1) path.moveTo(x + r[k], y + r[k + 1])
        else path.lineTo(x + r[k], y + r[k + 1])
      }
    }
    if (any) canvas.drawPath({ color: ROADS[rank].color, style: 'stroke', strokeWidth: ROADS[rank].px / ZOOM, strokeCap: 'round', strokeJoin: 'round', antiAlias: true }, path.build())
  }
  if (ink.route.length < 4) return
  const path = new PathBuilder()
  for (let k = 0; k + 1 < ink.route.length; k += 2) {
    if (k === 0) path.moveTo(x + ink.route[k], y + ink.route[k + 1])
    else path.lineTo(x + ink.route[k], y + ink.route[k + 1])
  }
  const shape = path.build()
  // On a one-color lens only width, brightness and black space tell the route from a street. So streets are
  // thin and dim, and a wide dark edge clears them away from beside it.
  canvas.drawPath({ color: 0xff000000, style: 'stroke', strokeWidth: 17 / ZOOM, strokeCap: 'round', strokeJoin: 'round', antiAlias: true }, shape)
  canvas.drawPath({ color: ROUTE, style: 'stroke', strokeWidth: 9 / ZOOM, strokeCap: 'round', strokeJoin: 'round', antiAlias: true }, shape)
}

/** The plain map: the same sheet, turned and moved into the window here instead of by the glasses. */
export function drawPlain(canvas: Canvas, rect: { x: number; y: number; width: number; height: number }): void {
  const v = plainView()
  canvas.save()
  canvas.clipRect(rect.x, rect.y, rect.width, rect.height)
  canvas.translate(rect.x + MARKER.x - WINDOW.x, rect.y + MARKER.y - WINDOW.y)
  canvas.scale(ZOOM, ZOOM)
  canvas.rotate(v.turn)
  canvas.translate(v.x, v.y)
  drawSheet(canvas, { x: 0, y: 0, width: 0, height: 0 }, v.sheet)
  canvas.restore()
}
