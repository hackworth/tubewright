import { cutPoint, type EndId, STEPS } from '../core/cope'
import { along, at, radial } from '../core/path'
import type { Part } from '../core/project'
import { DEG, mad, mul, type V3 } from '../core/vec'

const AROUND = 90 // must divide STEPS

/** Triangles for a finished tube, notches included. */
export function tubeMesh(part: Part): { position: Float32Array; normal: Float32Array; index: Uint32Array } {
  const position: number[] = []
  const normal: number[] = []
  const index: number[] = []
  const every = STEPS / AROUND
  const push = (p: V3, n: V3): number => {
    position.push(...p)
    normal.push(...n)
    return position.length / 3 - 1
  }

  const endRing = (end: EndId, r: number, sign: number): number[] => {
    const e = part[end].frame
    return Array.from({ length: AROUND }, (_, i) =>
      push(cutPoint(e, r, i * every * DEG, part[end].profile.t[i * every]!), mul(radial(e.d, e.u, i * every * DEG), sign)),
    )
  }
  const rings = (r: number, sign: number): number[][] => {
    const out = [endRing('a', r, sign)]
    part.segs.forEach((s) => {
      if (s.kind !== 'arc') return
      const n = Math.max(2, Math.ceil(s.angle / (4 * DEG)))
      for (let i = 0; i <= n; i++) {
        const f = at(s, (s.len * i) / n)
        out.push(
          Array.from({ length: AROUND }, (_, j) => {
            const v = radial(f.d, f.u, j * every * DEG)
            return push(mad(f.p, v, r), mul(v, sign))
          }),
        )
      }
    })
    out.push(endRing('b', r, sign))
    return out
  }
  const skin = (rows: number[][], outward: boolean): void => {
    for (let k = 0; k < rows.length - 1; k++)
      for (let i = 0; i < AROUND; i++) {
        const j = (i + 1) % AROUND
        const [a, b, c, d] = [rows[k]![i]!, rows[k]![j]!, rows[k + 1]![i]!, rows[k + 1]![j]!]
        if (outward) index.push(a, b, c, b, d, c)
        else index.push(a, c, b, b, c, d)
      }
  }
  const ro = part.od / 2
  const ri = part.wall ? Math.max(0, ro - part.wall) : 0
  skin(rings(ro, 1), true)
  if (ri > 0) skin(rings(ri, -1), false)

  // The cut face across the wall, or a solid cap.
  for (const end of ['a', 'b'] as const) {
    const e = part[end].frame
    const outer: number[] = []
    const inner: number[] = []
    for (let i = 0; i < AROUND; i++) {
      const t = part[end].profile.t[i * every]!
      outer.push(push(cutPoint(e, ro, i * every * DEG, t), e.out))
      inner.push(push(cutPoint(e, ri, i * every * DEG, t), e.out))
    }
    for (let i = 0; i < AROUND; i++) {
      const j = (i + 1) % AROUND
      if (end === 'b') index.push(outer[i]!, outer[j]!, inner[i]!, outer[j]!, inner[j]!, inner[i]!)
      else index.push(outer[i]!, inner[i]!, outer[j]!, outer[j]!, inner[i]!, inner[j]!)
    }
  }
  return { position: new Float32Array(position), normal: new Float32Array(normal), index: new Uint32Array(index) }
}

/** The line around a cut end, sitting just proud of the surface so it draws cleanly. */
export function cutLine(part: Part, end: EndId): V3[] {
  const e = part[end].frame
  return Array.from({ length: STEPS + 1 }, (_, i) => cutPoint(e, part.od / 2 + 0.15, i * DEG, part[end].profile.t[i % STEPS]!))
}
/** The reference line scribed along the tube. */
export function referenceLine(part: Part): V3[] {
  const r = part.od / 2 + 0.15
  const out: V3[] = [cutPoint(part.a.frame, r, 0, part.a.profile.t[0]!)]
  for (const s of part.segs)
    if (s.kind === 'arc')
      for (let i = 0; i <= 16; i++) {
        const f = at(s, (s.len * i) / 16)
        out.push(mad(f.p, f.u, r))
      }
  out.push(cutPoint(part.b.frame, r, 0, part.b.profile.t[0]!))
  return out
}
/** A ring round the tube where two pieces are welded, at a distance from end A. */
export function weldLine(part: Part, s: number): V3[] {
  const f = along(part.segs, s)
  return Array.from({ length: 49 }, (_, i) => mad(f.p, radial(f.d, f.u, (i / 48) * 2 * Math.PI), part.od / 2 + 0.2))
}
