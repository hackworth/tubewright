/** Pictures of a bought bend with the cuts marked on it, seen side on. x runs across and y runs down, in mm. */
import { degrees, girth, length, type Units } from '../core/format'
import type { BoughtBend, Layout } from '../core/weld'
import { DEG } from '../core/vec'
import { fitText, type Pen, type Pt } from './drawing'

/**
 * A point on the bend. The bend is centered on (0, 0), starts at the left heading up and turns to the right, so a U-bend
 * stands on its two legs. `past` runs along the leg, away from the bend, at whichever end `deg` is nearer.
 */
export function onBend(kind: BoughtBend, deg: number, radius: number, past = 0): Pt {
  const a = deg * DEG
  const way = deg > kind.angle / 2 ? 1 : -1
  return [-radius * Math.cos(a) + past * way * Math.sin(a), -radius * Math.sin(a) - past * way * Math.cos(a)]
}

/** The outline of the part of a bend between two angles, with some of each leg if it reaches that far. */
export function band(kind: BoughtBend, from: number, to: number, legStart = 0, legEnd = 0): Pt[] {
  const n = Math.max(2, Math.ceil((to - from) / 2))
  const side = (r: number): Pt[] => [
    ...(legStart ? [onBend(kind, 0, r, legStart)] : []),
    ...Array.from({ length: n + 1 }, (_, i) => onBend(kind, from + ((to - from) * i) / n, r)),
    ...(legEnd ? [onBend(kind, kind.angle, r, legEnd)] : []),
  ]
  return [...side(kind.clr + kind.od / 2), ...side(kind.clr - kind.od / 2).reverse()]
}

export interface Line {
  a: Pt
  b: Pt
}
/** Every cut in a layout, as lines across the tube that reach a little past it. */
export function cutLines(l: Layout, over = 0): Line[] {
  const { kind } = l
  const [ri, ro] = [kind.clr - kind.od / 2 - over, kind.clr + kind.od / 2 + over]
  const across = (deg: number, past = 0): Line => ({ a: onBend(kind, deg, ri, past), b: onBend(kind, deg, ro, past) })
  return l.cuts.flatMap((c) => [across(c.from, c.legStart), across(c.to, c.legEnd)])
}

export const kindName = (k: BoughtBend, u: Units): string =>
  `${k.angle >= 179 && k.angle <= 181 ? 'U-bend' : `${degrees(k.angle)} bend`}, ${k.legs[0] === k.legs[1] ? `${length(k.legs[0], u)} legs` : `${length(k.legs[0], u)} and ${length(k.legs[1], u)} legs`}`

export interface Look {
  /** Letter height for the names on the pieces. */
  text: number
  /** How much of each leg to draw. */
  legs: [number, number]
  /** Only draw this part of the bend, in degrees. */
  part?: [number, number]
}

export function drawLayout(pen: Pen, l: Layout, map: (p: Pt) => Pt, scale: number, look: Look): void {
  const { kind } = l
  const [lo, hi] = look.part ?? [0, kind.angle]
  const legs: [number, number] = [lo <= 0 ? look.legs[0] : 0, hi >= kind.angle ? look.legs[1] : 0]
  const poly = (pts: Pt[]): Pt[] => pts.map(map)
  // Everything starts out as scrap, and the pieces are drawn over it.
  pen.poly(poly(band(kind, lo, hi, ...legs)), { closed: true, width: 0.25, gray: 0.45, fill: 0.86 })
  for (const c of l.cuts) {
    const [from, to] = [Math.max(lo, c.from), Math.min(hi, c.to)]
    if (to - from < 1e-6) continue
    const [s, e] = [from === c.from ? Math.min(c.legStart, legs[0]) : 0, to === c.to ? Math.min(c.legEnd, legs[1]) : 0]
    pen.poly(poly(band(kind, from, to, s, e)), { closed: true, width: 0, fill: 1 })
  }
  pen.poly(poly(band(kind, lo, hi, ...legs)), { closed: true, width: 0.3 })
  const over = Math.min(3, kind.od * scale * 0.08) / scale
  const [ri, ro] = [kind.clr - kind.od / 2, kind.clr + kind.od / 2]
  // Where the bend starts and stops, which is what everything is measured from.
  for (const [deg, on] of [[0, lo <= 0], [kind.angle, hi >= kind.angle]] as const)
    if (on) pen.poly(poly([onBend(kind, deg, ri), onBend(kind, deg, ro)]), { width: 0.2, gray: 0.35, dash: [2, 1.2] })
  for (const c of l.cuts) {
    for (const [deg, leg, room] of [[c.from, c.legStart, legs[0]], [c.to, c.legEnd, legs[1]]] as const) {
      if (deg < lo - 1e-6 || deg > hi + 1e-6 || leg > room) continue
      pen.poly(poly([onBend(kind, deg, ri - over, leg), onBend(kind, deg, ro + over, leg)]), { width: 0.5 })
    }
    const [from, to] = [Math.max(lo, c.from), Math.min(hi, c.to)]
    if (to - from < 1e-6) continue
    const [x, y] = map(onBend(kind, (from + to) / 2, kind.clr))
    const names = c.codes.length > 2 ? [c.codes[0]!, `+${c.codes.length - 1}`] : c.codes
    names.forEach((t, i) => pen.text(x, y + look.text * (0.36 + (i - (names.length - 1) / 2) * 1.1), fitText(t, look.text, kind.od * scale), look.text, { bold: true, align: 'center' }))
  }
}

/** Where to cut, in the numbers a protractor and a tape give. */
export function cutRow(l: Layout, i: number, u: Units, outside: (k: BoughtBend, d: number) => number, inside: (k: BoughtBend, d: number) => number): string[] {
  const c = l.cuts[i]!
  const leg = c.legStart && c.legEnd ? `${length(c.legStart, u)} and ${length(c.legEnd, u)}` : c.legStart || c.legEnd ? length(c.legStart || c.legEnd, u) : '-'
  const span = (f: (k: BoughtBend, d: number) => number): string => `${girth(f(l.kind, c.from), u)} to ${girth(f(l.kind, c.to), u)}`
  return [c.codes.join(', '), leg, `${degrees(c.from)} to ${degrees(c.to)}`, span(outside), span(inside)]
}
