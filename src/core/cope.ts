/**
 * End cuts. A cut is stored as a profile: for each clock angle around the tube, how far along the tube the metal runs
 * past the end that was drawn. Positive is longer, negative is shorter.
 */
import { at, distanceTo, endFrame, radial, type Seg, segments, type TubePath } from './path'
import { add, dot, goldenMin, mad, mul, sub, unit, type V3 } from './vec'

export type EndId = 'a' | 'b'
export const ENDS: EndId[] = ['a', 'b']
/** Samples around the tube: one per degree. */
export const STEPS = 360

export interface EndFrame {
  /** Center of the drawn end. */
  p: V3
  /** Points out of the tube. */
  out: V3
  /** Direction of travel from A to B. Clock angles are right-handed about this at both ends. */
  d: V3
  /** Direction the reference line faces. */
  u: V3
  /** Straight length available behind the end. */
  straight: number
}

export function endOf(path: TubePath, end: EndId, segs: Seg[] = segments(path)): EndFrame {
  const f = end === 'a' ? at(segs[0]!, 0) : endFrame(segs)
  return {
    p: f.p,
    d: f.d,
    u: f.u,
    out: end === 'a' ? mul(f.d, -1) : f.d,
    straight: end === 'a' ? path.straights[0]! : path.straights[path.straights.length - 1]!,
  }
}

/** Another tube that this end is cut to fit. */
export interface Cutter {
  segs: Seg[]
  /** Outside radius of the other tube plus any weld gap. */
  r: number
}

export interface Plane {
  p: V3
  n: V3
}

export interface Profile {
  t: Float64Array
  /** Longest point, which is what the tube has to be cut to before it is notched. */
  max: number
  min: number
  /** The cut starts from inside the other tube, so the two overlap along their length and there is nothing to fit. */
  swallowed: boolean
}

const finish = (t: Float64Array, swallowed = false): Profile => {
  let max = -Infinity
  let min = Infinity
  for (const x of t) {
    if (x > max) max = x
    if (x < min) min = x
  }
  return { t, max, min, swallowed }
}

export const squareCut = (offset: number): Profile => finish(new Float64Array(STEPS).fill(offset))

/** A cut read from the CAD model, turned by `shift` degrees to suit a new reference line. */
export function drawnProfile(cut: { outside: number[]; inside: number[] | null }, edge: WallEdge, shift: number): Profile {
  const read = (t: number[], i: number): number => {
    const x = (((i + shift) % STEPS) + STEPS) % STEPS
    const k = Math.floor(x)
    return t[k % STEPS]! + (t[(k + 1) % STEPS]! - t[k % STEPS]!) * (x - k)
  }
  return finish(
    Float64Array.from({ length: STEPS }, (_, i) => {
      const o = read(cut.outside, i)
      return edge === 'fit' && cut.inside ? Math.min(o, read(cut.inside, i)) : o
    }),
  )
}

/** Cut on a flat plane, for two tubes that meet at a miter. */
export function miterCut(e: EndFrame, r: number, plane: Plane): Profile {
  const t = new Float64Array(STEPS)
  const k = dot(e.out, plane.n)
  for (let i = 0; i < STEPS; i++) {
    const q = mad(e.p, radial(e.d, e.u, (i / STEPS) * 2 * Math.PI), r)
    t[i] = dot(sub(plane.p, q), plane.n) / k
  }
  return finish(t)
}

/**
 * Follow a line until it first enters the other tube. Returns the distance travelled, or, when the line passes by
 * without touching, the distance to where it comes closest. That keeps the cut continuous when the notched tube is
 * wider than the tube it sits on.
 */
function firstEntry(q: V3, out: V3, c: Cutter, from: number, to: number): { t: number; hit: boolean } {
  const f = (t: number): number => distanceTo(mad(q, out, t), c.segs, 4 * c.r) - c.r
  let t = from
  let gap = f(t)
  if (gap <= 0) return { t, hit: true }
  let before = t
  let nearestT = t
  let nearest = gap
  while (t < to) {
    // Nothing can be closer than `gap`, so it is safe to move that far.
    const next = Math.min(to, t + Math.max(gap, 0.05))
    const g = f(next)
    let inside = g <= 0 ? next : undefined
    if (inside === undefined && g > gap) {
      // Moving away again, so there was a closest approach in between. It may have dipped inside.
      const m = goldenMin(f, before, next, 40)
      const fm = f(m)
      if (fm < 0) inside = m
      else if (fm < nearest) {
        nearest = fm
        nearestT = m
      }
    }
    if (inside !== undefined) {
      let lo = f(t) > 0 && inside > t ? t : before
      let hi = inside
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2
        if (f(mid) > 0) lo = mid
        else hi = mid
      }
      return { t: hi, hit: true }
    }
    if (g < nearest) {
      nearest = g
      nearestT = next
    }
    before = t
    t = next
    gap = g
  }
  return { t: nearestT, hit: false }
}

/**
 * Which edge of the tube wall the cut is worked out for.
 *
 * - `fit`: for cuts made square to the wall, such as plasma, laser, or a grinder following a wrap. Neither edge of the
 *   wall runs into the other tube. The inside edge touches first and the outside is left open as a weld bevel.
 * - `outside`: the line a hole saw leaves on the outside of the tube.
 */
export type WallEdge = 'fit' | 'outside'

/** The cut one tube makes in the end of another. Combine several with `mergeCuts`. */
export interface Cut {
  t: Float64Array
  /** Whether the other tube is actually hit at each angle, or only passed. */
  hit: Uint8Array
  swallowed: boolean
}

export function copeCut(e: EndFrame, od: number, wall: number, c: Cutter, edge: WallEdge, single: boolean): Cut {
  const ro = od / 2
  // On the short side of an angled joint the middle of the wall can touch before either edge does.
  const radii = edge === 'fit' && wall > 0 && wall < ro ? [ro, ro - wall / 2, ro - wall] : [ro]
  const t = new Float64Array(STEPS).fill(Infinity)
  const hit = new Uint8Array(STEPS)
  // On a tube with no bends both ends share one straight, so start each from the middle.
  const from = -Math.max(0, single ? e.straight / 2 : e.straight)
  const to = 8 * (c.r + ro) + 50
  for (let i = 0; i < STEPS; i++) {
    const n = radial(e.d, e.u, (i / STEPS) * 2 * Math.PI)
    for (const r of radii) {
      const x = firstEntry(mad(e.p, n, r), e.out, c, from, to)
      t[i] = Math.min(t[i]!, x.t)
      if (x.hit) hit[i] = 1
    }
  }
  return { t, hit, swallowed: distanceTo(mad(e.p, e.out, from), c.segs) < c.r }
}

/** Whether a single cutter explains a profile, checked every 15 degrees with room for a couple of misses. */
export function explains(e: EndFrame, od: number, c: Cutter, p: Profile, single: boolean): boolean {
  const from = -Math.max(0, single ? e.straight / 2 : e.straight)
  let misses = 0
  let hits = 0
  for (let i = 0; i < STEPS; i += 15) {
    const n = radial(e.d, e.u, (i / STEPS) * 2 * Math.PI)
    const { t, hit } = firstEntry(mad(e.p, n, od / 2), e.out, c, from, 8 * (c.r + od / 2) + 50)
    // Where the tube overhangs the other one there is nothing to compare.
    if (!hit) continue
    hits++
    if (Math.abs(t - p.t[i]!) > 0.4 && ++misses > 2) return false
  }
  return hits >= 12
}

/** One profile from several cuts. `used` says which of them shape the result. */
export function mergeCuts(cuts: Cut[]): { profile: Profile; used: boolean[] } {
  const t = new Float64Array(STEPS)
  const used = cuts.map(() => false)
  for (let i = 0; i < STEPS; i++) {
    const hits = cuts.filter((c) => c.hit[i])
    // Where the line misses every tube, run on to the farthest one. Only a real hit may shorten the cut.
    t[i] = hits.length ? Math.min(...hits.map((c) => c.t[i]!)) : Math.max(...cuts.map((c) => c.t[i]!))
    cuts.forEach((c, k) => {
      if (c.hit[i] && c.t[i]! <= t[i]! + 1e-9 && hits.every((o) => o === c || o.t[i]! > t[i]! + 0.05)) used[k] = true
    })
  }
  if (!used.some(Boolean)) used.fill(true)
  return { profile: finish(t, cuts.some((c) => c.swallowed)), used }
}

/** Unit normal of the plane that splits the corner between two tubes evenly. */
export const miterPlane = (p: V3, out1: V3, out2: V3): Plane => ({ p, n: unit(sub(out1, out2)) })

/** A point on the cut edge. */
export const cutPoint = (e: EndFrame, r: number, phi: number, t: number): V3 =>
  add(mad(e.p, radial(e.d, e.u, phi), r), mul(e.out, t))
