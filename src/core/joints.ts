/** Works out which tube ends meet which other tubes, and which tube should run through at each joint. */
import { ENDS, type EndId, endOf } from './cope'
import { at, distanceTo, pathLength, project, type Seg, segments, type TubePath } from './path'
import { cross, dist, DEG, dot, goldenMin, len, mad, type V3 } from './vec'

export interface Member {
  id: string
  path: TubePath
  od: number
}

/** Tube end `end` of `id` runs into tube `target`. */
export interface Contact {
  id: string
  end: EndId
  target: string
  /** Distance past the drawn end where the two centerlines come closest. */
  t: number
  /** That point, on this tube's centerline. */
  p: V3
  /** Direction the other tube runs at that point. */
  dir: V3
  /** Angle between the centerlines, 0 to 90 degrees. 90 is a square T. */
  angle: number
  /** How far apart the centerlines pass. */
  offset: number
  /** The other tube is bent where this one lands. */
  onBend: boolean
  /** Set when the joint is at the other tube's end too, so either one could be the one that is notched. */
  mutual?: EndId
}

interface Prepared extends Member {
  segs: Seg[]
  lo: V3
  hi: V3
}

function prepare(m: Member): Prepared {
  const segs = segments(m.path)
  const pts = segs.flatMap((s) => (s.kind === 'line' ? [s.p, mad(s.p, s.d, s.len)] : [s.c]))
  const pad = m.od / 2 + Math.max(0, ...m.path.bends.map((b) => b.clr))
  const lim = (f: (...n: number[]) => number, k: number): V3 =>
    [0, 1, 2].map((i) => f(...pts.map((p) => p[i]!)) + k) as unknown as V3
  return { ...m, segs, lo: lim(Math.min, -pad), hi: lim(Math.max, pad) }
}
const near = (a: Prepared, b: Prepared, pad: number): boolean =>
  [0, 1, 2].every((i) => a.lo[i]! - pad <= b.hi[i]! && b.lo[i]! - pad <= a.hi[i]!)

/** How far short of the other tube, in mm, an end can be drawn and still count as meeting it. */
const REACH = 8
/** Ends closer to parallel than this are splices or sleeves, not copes. */
const MIN_ANGLE = 12 * DEG

export function findContacts(members: Member[]): Contact[] {
  const all = members.map(prepare)
  const out: Contact[] = []
  for (const m of all)
    for (const end of ENDS) {
      const e = endOf(m.path, end, m.segs)
      const r = m.od / 2
      for (const o of all) {
        if (o === m || !near(m, o, 60)) continue
        const R = o.od / 2
        const limit = 4 * (R + r) + REACH
        const back = Math.min(limit, m.path.bends.length ? e.straight : e.straight / 2)
        const f = (t: number): number => distanceTo(mad(e.p, e.out, t), o.segs)
        // Every local minimum, because a line can pass close to a bent tube more than once.
        const n = 80
        const step = (limit + back) / n
        const v = Array.from({ length: n + 1 }, (_, i) => f(-back + i * step))
        let best: { t: number; d: number } | undefined
        for (let i = 0; i <= n; i++) {
          if (v[i]! > (v[i - 1] ?? Infinity) || v[i]! > (v[i + 1] ?? Infinity)) continue
          const t = goldenMin(f, -back + Math.max(0, i - 1) * step, -back + Math.min(n, i + 1) * step)
          const d = f(t)
          if (d > R + 0.6 * r) continue
          if (!best || Math.abs(t) < Math.abs(best.t)) best = { t, d }
        }
        if (!best) continue
        const p = mad(e.p, e.out, best.t)
        const hit = project(p, o.segs)
        const sin = len(cross(e.out, hit.d))
        const angle = Math.asin(Math.min(1, sin))
        if (angle < MIN_ANGLE) continue
        // The drawn end has to land somewhere between just short of the other tube and just out the far side.
        const cot = Math.sqrt(Math.max(0, 1 - sin * sin)) / sin
        if (Math.abs(best.t) > R / sin + r * cot + REACH) continue
        const total = pathLength(o.path)
        const zone = r / sin + R * cot + REACH
        const mutual = hit.s < zone ? 'a' : hit.s > total - zone ? 'b' : undefined
        out.push({
          id: m.id,
          end,
          target: o.id,
          t: best.t,
          p,
          dir: hit.d,
          angle: angle / DEG,
          offset: best.d,
          onBend: hit.seg.kind === 'arc',
          mutual,
        })
      }
    }
  // Only call it mutual when the other end sees this tube as well.
  for (const c of out)
    if (c.mutual && !out.some((x) => x.id === c.target && x.end === c.mutual && x.target === c.id)) c.mutual = undefined
  return out
}

/**
 * At a corner where both tubes end, one runs through and the other is notched. Prefer to run the tube that is harder
 * to make or that carries the frame: bent before straight, then bigger, then longer.
 */
export function runsThrough(a: Member, b: Member): boolean {
  const bent = Number(b.path.bends.length > 0) - Number(a.path.bends.length > 0)
  if (bent) return bent < 0
  if (Math.abs(a.od - b.od) > 0.1) return a.od > b.od
  const l = pathLength(a.path) - pathLength(b.path)
  if (Math.abs(l) > 0.5) return l > 0
  return a.id < b.id
}

export interface Crossing {
  a: string
  b: string
  p: V3
}

/** Tubes that pass through each other away from any joint. One of them has to be split or bent out of the way. */
export function findCrossings(members: Member[], contacts: Contact[]): Crossing[] {
  const joined = new Set(contacts.flatMap((c) => [`${c.id}|${c.target}`, `${c.target}|${c.id}`]))
  const all = members.map(prepare)
  const out: Crossing[] = []
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]!
      const b = all[j]!
      if (joined.has(`${a.id}|${b.id}`) || !near(a, b, 0)) continue
      const need = (a.od + b.od) / 2
      const total = pathLength(a.path)
      let worst: { d: number; p: V3 } | undefined
      for (const s of a.segs) {
        const n = Math.max(1, Math.ceil(s.len / Math.max(2, need / 4)))
        for (let k = 0; k <= n; k++) {
          const along = s.s0 + (s.len * k) / n
          // Near an end it is a joint, or meant to be one, rather than a crossing.
          if (along < need || along > total - need) continue
          const p = at(s, (s.len * k) / n).p
          const d = distanceTo(p, b.segs)
          if (!worst || d < worst.d) worst = { d, p }
        }
      }
      // Touching is normal for tubes laid side by side. Only a real overlap counts.
      if (!worst || worst.d > need * 0.9 || coaxial(a, b)) continue
      const there = project(worst.p, b.segs).s
      if (there > need && there < pathLength(b.path) - need) out.push({ a: a.id, b: b.id, p: worst.p })
    }
  return out
}

/** A sleeve or a tube that carries on from another. */
function coaxial(a: Prepared, b: Prepared): boolean {
  return a.segs.some((s) => {
    if (s.kind !== 'line' || s.len < 1) return false
    const h = project(mad(s.p, s.d, s.len / 2), b.segs)
    const e = [endOf(a.path, 'a', a.segs).p, endOf(a.path, 'b', a.segs).p]
    const splice = e.some((p) => [endOf(b.path, 'a', b.segs).p, endOf(b.path, 'b', b.segs).p].some((q) => dist(p, q) < 1))
    return Math.abs(dot(h.d, s.d)) > Math.cos(MIN_ANGLE) && (h.dist < 1 || splice)
  })
}
