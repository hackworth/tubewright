import { add, angleAbout, cross, dist, dot, len, mad, mul, reject, rot, sub, unit, type V3 } from './vec'

/** A bend. Angles are radians. */
export interface Bend {
  angle: number
  /**
   * Rotation of the bend plane from the previous bend's, right-handed about the direction of travel. Looking down the
   * tube from end A, positive is clockwise. The first bend's rotation is always 0.
   */
  rot: number
  clr: number
}

/**
 * A tube centerline from end A to end B, as a bender sees it: straight, bend, straight, bend, ..., straight.
 *
 * `normal` fixes the reference line, the 0-degree line scribed along the tube. On a bent tube it faces the inside of
 * the first bend. Bending carries the line along with the material, so one line clocks every bend and both notches.
 */
export interface TubePath {
  origin: V3
  dir: V3
  normal: V3
  /** Always one longer than `bends`. */
  straights: number[]
  bends: Bend[]
}

interface SegBase {
  /** Start point, travel direction, and the direction the reference line faces, all at the start. */
  p: V3
  d: V3
  u: V3
  /** Distance along the centerline at the start. */
  s0: number
  len: number
}
export type Seg =
  | (SegBase & { kind: 'line'; index: number })
  | (SegBase & { kind: 'arc'; index: number; c: V3; k: V3; clr: number; angle: number })

/** Unit vector at clock angle `phi` around the tube. */
export const radial = (d: V3, u: V3, phi: number): V3 => add(mul(u, Math.cos(phi)), mul(cross(d, u), Math.sin(phi)))

export function segments(path: TubePath): Seg[] {
  const out: Seg[] = []
  let p = path.origin
  let d = path.dir
  let u = path.normal
  let s = 0
  let clock = 0
  path.straights.forEach((length, i) => {
    out.push({ kind: 'line', index: i, p, d, u, s0: s, len: length })
    p = mad(p, d, length)
    s += length
    const b = path.bends[i]
    if (!b) return
    clock += b.rot
    const inside = radial(d, u, clock)
    const k = unit(cross(d, inside))
    const c = mad(p, inside, b.clr)
    out.push({ kind: 'arc', index: i, p, d, u, s0: s, len: b.clr * b.angle, c, k, clr: b.clr, angle: b.angle })
    p = add(c, rot(sub(p, c), k, b.angle))
    d = unit(rot(d, k, b.angle))
    u = unit(reject(rot(u, k, b.angle), d))
    s += b.clr * b.angle
  })
  return out
}

/** Position, travel direction and reference direction part-way along a segment. */
export function at(seg: Seg, s: number): { p: V3; d: V3; u: V3 } {
  if (seg.kind === 'line') return { p: mad(seg.p, seg.d, s), d: seg.d, u: seg.u }
  const a = s / seg.clr
  return { p: add(seg.c, rot(sub(seg.p, seg.c), seg.k, a)), d: rot(seg.d, seg.k, a), u: rot(seg.u, seg.k, a) }
}

/** The same, at a distance from end A. Runs straight on past either end. */
export function along(segs: Seg[], s: number): { p: V3; d: V3; u: V3; seg: Seg } {
  const seg = segs.find((x) => s <= x.s0 + x.len) ?? segs[segs.length - 1]!
  return { ...at(seg, s - seg.s0), seg }
}

export function endFrame(segs: Seg[]): { p: V3; d: V3; u: V3 } {
  const last = segs[segs.length - 1]!
  return at(last, last.len)
}

export const pathLength = (path: TubePath): number =>
  path.straights.reduce((a, b) => a + b, 0) + path.bends.reduce((a, b) => a + b.clr * b.angle, 0)

/** Clock angle of each bend's inside, measured from the reference line. */
export function bendClocks(path: TubePath): number[] {
  let c = 0
  return path.bends.map((b) => (c += b.rot))
}

/** The points a CAD sketch would use: both ends, and where the straights would meet if the bends had no radius. */
export function nodes(path: TubePath): V3[] {
  const segs = segments(path)
  const out: V3[] = [path.origin]
  for (const s of segs)
    if (s.kind === 'arc') out.push(s.angle < 3 ? mad(s.p, s.d, s.clr * Math.tan(s.angle / 2)) : at(s, s.len / 2).p)
  out.push(endFrame(segs).p)
  return out
}

/** The same tube described from the other end. */
export function reversePath(path: TubePath): TubePath {
  const segs = segments(path)
  const e = endFrame(segs)
  const clocks = bendClocks(path)
  const dir = mul(e.d, -1)
  return {
    origin: e.p,
    dir,
    normal: path.bends.length ? radial(e.d, e.u, clocks[clocks.length - 1]!) : e.u,
    straights: [...path.straights].reverse(),
    // Reversing the travel direction and the order of the two bends each flip the sign, so it is unchanged.
    bends: path.bends.map((_, i) => {
      const j = path.bends.length - 1 - i
      return { ...path.bends[j]!, rot: i === 0 ? 0 : path.bends[j + 1]!.rot }
    }),
  }
}

/** Largest bend whose tangent intersection is close enough to be worth holding on to. */
const MAX_NODE_ANGLE = (170 * Math.PI) / 180

/**
 * Rebuild a path with different bend radii, one for all or one for each bend. The ends and the tangent intersections stay where they were drawn, so
 * the straights absorb the change. A negative straight in the result means the new radius does not fit.
 */
export function refit(path: TubePath, clrs: number | number[]): TubePath {
  const to = (i: number): number => (typeof clrs === 'number' ? clrs : clrs[i]!)
  const straights = [...path.straights]
  path.bends.forEach((b, i) => {
    if (b.angle > MAX_NODE_ANGLE) return
    const change = (to(i) - b.clr) * Math.tan(b.angle / 2)
    straights[i]! -= change
    straights[i + 1]! -= change
  })
  return { ...path, straights, bends: path.bends.map((b, i) => ({ ...b, clr: to(i) })) }
}

/** Distance from a point to a centerline. `extend` runs the two end straights on past the ends of the tube. */
export function distanceTo(p: V3, segs: Seg[], extend = 0): number {
  let best = Infinity
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i]!
    const r = sub(p, s.p)
    if (s.kind === 'line') {
      const lo = i === 0 ? -extend : 0
      const hi = i === segs.length - 1 ? s.len + extend : s.len
      if (hi < lo) continue
      const t = Math.min(hi, Math.max(lo, dot(r, s.d)))
      best = Math.min(best, len(mad(r, s.d, -t)))
    } else {
      const q = sub(p, s.c)
      const h = dot(q, s.k)
      const flat = mad(q, s.k, -h)
      let a = angleAbout(sub(s.p, s.c), flat, s.k)
      if (a < 0) a += 2 * Math.PI
      if (a <= s.angle) best = Math.min(best, Math.hypot(len(flat) - s.clr, h))
    }
  }
  return best
}

/** The point on a centerline nearest to `p`. */
export function project(p: V3, segs: Seg[]): { s: number; p: V3; d: V3; seg: Seg; dist: number } {
  let best: { s: number; p: V3; d: V3; seg: Seg; dist: number } | undefined
  for (const seg of segs) {
    let t: number
    if (seg.kind === 'line') t = Math.min(Math.max(0, seg.len), Math.max(0, dot(sub(p, seg.p), seg.d)))
    else {
      const q = reject(sub(p, seg.c), seg.k)
      let a = angleAbout(sub(seg.p, seg.c), q, seg.k)
      if (a < (seg.angle - 2 * Math.PI) / 2) a += 2 * Math.PI
      t = Math.min(seg.angle, Math.max(0, a)) * seg.clr
    }
    const f = at(seg, t)
    const d = dist(p, f.p)
    if (!best || d < best.dist - 1e-9) best = { s: seg.s0 + t, p: f.p, d: f.d, seg, dist: d }
  }
  return best!
}
