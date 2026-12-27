import type { Part, Settings } from '../core/project'
import { nearestBendClock } from '../core/bending'
import type { Pt } from './drawing'
import { flatTube, wrapAcross, wrapCurve } from './flat'
import { band, cutLines, onBend } from './layout'
import type { Layout } from '../core/weld'

/** Writes AutoCAD R12 DXF, the version that CAM programs of every age can open. */
class Dxf {
  private readonly body: string[] = []
  private readonly layers = new Map<string, number>()
  private readonly k: number
  constructor(private readonly units: 'in' | 'mm') {
    this.k = units === 'in' ? 1 / 25.4 : 1
  }
  private n(v: number): string {
    return (v * this.k).toFixed(5)
  }
  private layer(name: string, color: number): string {
    if (!this.layers.has(name)) this.layers.set(name, color)
    return name
  }
  line(layer: string, color: number, a: Pt, b: Pt): void {
    this.body.push('0', 'LINE', '8', this.layer(layer, color), '10', this.n(a[0]), '20', this.n(a[1]), '11', this.n(b[0]), '21', this.n(b[1]))
  }
  poly(layer: string, color: number, pts: Pt[], closed = false): void {
    this.body.push('0', 'POLYLINE', '8', this.layer(layer, color), '66', '1', '70', closed ? '1' : '0', '10', '0', '20', '0', '30', '0')
    for (const p of pts) this.body.push('0', 'VERTEX', '8', layer, '10', this.n(p[0]), '20', this.n(p[1]))
    this.body.push('0', 'SEQEND', '8', layer)
  }
  text(layer: string, color: number, at: Pt, height: number, text: string): void {
    const safe = text.replace(/°/g, '%%d').replace(/[^\x20-\x7e]/g, '?')
    this.body.push('0', 'TEXT', '8', this.layer(layer, color), '10', this.n(at[0]), '20', this.n(at[1]), '40', this.n(height), '1', safe)
  }
  toString(): string {
    const layers = [...this.layers].flatMap(([name, color]) => ['0', 'LAYER', '2', name, '70', '0', '62', String(color), '6', 'CONTINUOUS'])
    return [
      '0', 'SECTION', '2', 'HEADER',
      '9', '$ACADVER', '1', 'AC1009',
      '9', '$INSUNITS', '70', this.units === 'in' ? '1' : '4',
      '9', '$MEASUREMENT', '70', this.units === 'in' ? '0' : '1',
      '0', 'ENDSEC',
      '0', 'SECTION', '2', 'TABLES',
      '0', 'TABLE', '2', 'LTYPE', '70', '1', '0', 'LTYPE', '2', 'CONTINUOUS', '70', '0', '3', 'Solid line', '72', '65', '73', '0', '40', '0',
      '0', 'ENDTAB',
      '0', 'TABLE', '2', 'LAYER', '70', String(this.layers.size), ...layers,
      '0', 'ENDTAB', '0', 'ENDSEC',
      '0', 'SECTION', '2', 'ENTITIES', ...this.body, '0', 'ENDSEC', '0', 'EOF', '',
    ].join('\r\n')
  }
}

const CUT = 1 // red
const MARK = 5 // blue
const REF = 3 // green
const NOTE = 8 // gray

/** Drop points that sit on a straight line between their neighbours. */
export function thin(pts: Pt[], tol = 0.005): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const todo: [number, number][] = [[0, pts.length - 1]]
  while (todo.length) {
    const [i, j] = todo.pop()!
    const [a, b] = [pts[i]!, pts[j]!]
    const l = Math.hypot(b[0] - a[0], b[1] - a[1])
    let far = 0
    let at = -1
    for (let k = i + 1; k < j; k++) {
      const p = pts[k]!
      const d = l < 1e-9 ? Math.hypot(p[0] - a[0], p[1] - a[1]) : Math.abs((b[0] - a[0]) * (a[1] - p[1]) - (a[0] - p[0]) * (b[1] - a[1])) / l
      if (d > far) [far, at] = [d, k]
    }
    if (far > tol) {
      keep[at] = 1
      todo.push([i, at], [at, j])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/**
 * The whole tube laid flat, for a rotary-axis cutter. X runs along the tube from end A and Y goes around it. Cut paths
 * stop at the seam, where Y wraps back to zero.
 */
export function tubeDxf(part: Part, s: Settings): string {
  const d = new Dxf(s.units)
  const f = flatTube(part)
  const end = (name: 'A' | 'B', pts: Pt[], trim: boolean, x: number): void => {
    d.poly(trim ? `NOTCH_${name}_AFTER_BENDING` : `CUT_${name}`, trim ? MARK : CUT, thin(pts))
    if (trim) d.line(`CUT_${name}`, CUT, [x, 0], [x, f.around])
  }
  end('A', f.a, f.trimA, 0)
  end('B', f.b, f.trimB, f.length)
  const left = f.trimA ? 0 : f.a[0]![0]
  const right = f.trimB ? f.length : f.b[0]![0]
  d.line('SEAM', NOTE, [left, 0], [right, 0])
  d.line('SEAM', NOTE, [left, f.around], [right, f.around])
  for (const b of f.bends) {
    d.line('BEND_MARKS', MARK, [b.mark, 0], [b.mark, f.around])
    // A short line along the tube shows which side faces the inside of the bend.
    d.line('BEND_INSIDE', REF, [b.mark - 8, b.insideY], [b.mark + 8, b.insideY])
    d.text('NOTES', NOTE, [b.mark + 2, f.around / 2], 3, `BEND ${b.index}`)
  }
  d.text('NOTES', NOTE, [Math.max(...f.a.map((p) => p[0])) + 4, f.around * 0.25], 4, part.name)
  return d.toString()
}

/** One notch as a flat wrap, for cutting a template from vinyl, card or thin sheet. */
export function wrapDxf(part: Part, end: 'a' | 'b', s: Settings, depth = 30): string {
  const d = new Dxf(s.units)
  const curve = wrapCurve(part, end)
  const w = curve[curve.length - 1]![0]
  const low = Math.min(...curve.map((p) => p[1])) - depth
  d.poly('CUT', CUT, [...thin(curve), [w, low], [0, low]], true)
  for (const q of [90, 180, 270]) d.line('MARKS', MARK, [w * wrapAcross(end, q), low], [w * wrapAcross(end, q), low + 8])
  const inside = nearestBendClock(part.path, end)
  if (inside !== undefined) d.line('BEND_INSIDE', REF, [w * wrapAcross(end, inside), low], [w * wrapAcross(end, inside), low + 16])
  d.text('NOTES', NOTE, [4, low + 12], 4, `${part.name} end ${end.toUpperCase()}`)
  return d.toString()
}

/** A bought bend seen side on at true size, with its cuts, for a plotter or for cutting a marking board. */
export function layoutDxf(l: Layout, s: Settings): string {
  const d = new Dxf(s.units)
  const { kind } = l
  // DXF has y going up.
  const up = (p: Pt): Pt => [p[0], -p[1]]
  d.poly('BEND', REF, band(kind, 0, kind.angle, ...kind.legs).map(up), true)
  for (const c of cutLines(l, 5)) d.line('CUT', CUT, up(c.a), up(c.b))
  for (const deg of [0, kind.angle]) d.line('BEND_START', MARK, up(onBend(kind, deg, kind.clr - kind.od / 2)), up(onBend(kind, deg, kind.clr + kind.od / 2)))
  for (const c of l.cuts) d.text('NOTES', NOTE, up(onBend(kind, (c.from + c.to) / 2, kind.clr)), 4, c.codes.join(' '))
  return d.toString()
}
