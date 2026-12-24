/** The surface of a tube rolled out flat, seen from the outside. */
import { STEPS } from '../core/cope'
import { bendClocks } from '../core/path'
import type { Part } from '../core/project'
import { DEG } from '../core/vec'
import type { Pt } from './drawing'

export interface FlatTube {
  /** Length of the stock, and distance around it. */
  length: number
  around: number
  /** Edges at each end. x runs from A to B, y is the distance around, and both run from one seam to the other. */
  a: Pt[]
  b: Pt[]
  /** The end has spare length on it, so its notch is cut after bending. */
  trimA: boolean
  trimB: boolean
  bends: { index: number; mark: number; insideY: number }[]
  /** Height of the reference line. The seam is on it, so it is also at y = 0. */
  referenceY: number
}

/**
 * Lay out the whole tube. y is measured so that the pattern reads correctly from the outside: with end A on the left,
 * clock angles go down the page.
 */
export function flatTube(part: Part): FlatTube {
  const { plan } = part
  const around = Math.PI * part.od
  const y = (deg: number): number => around * (1 - deg / 360)
  const extraA = plan.fromB ? plan.extraTail : plan.extraStart
  const drawnA = extraA + part.a.profile.max
  const drawnB = drawnA + (plan.finished - part.a.profile.max - part.b.profile.max)
  const edge = (f: (i: number) => number): Pt[] =>
    Array.from({ length: STEPS + 1 }, (_, i) => [f(i % STEPS), y((i * 360) / STEPS)] as const)
  const clocks = bendClocks(part.path)
  const n = plan.steps.length
  return {
    length: plan.cut,
    around,
    a: edge((i) => drawnA - part.a.profile.t[i]!),
    b: edge((i) => drawnB + part.b.profile.t[i]!),
    trimA: extraA > 0.05,
    trimB: (plan.fromB ? plan.extraStart : plan.extraTail) > 0.05,
    referenceY: around,
    // Without a die there is nothing to line a mark up with.
    bends: !part.dies ? [] : clocks.map((c, i) => {
      const step = plan.steps[plan.fromB ? n - 1 - i : i]!
      const deg = (((c / DEG) % 360) + 360) % 360
      return { index: plan.fromB ? n - i : i + 1, mark: plan.fromB ? plan.cut - step.mark : step.mark, insideY: y(deg) }
    }),
  }
}

/**
 * One end's cut as a wrap, seen from the outside with the end of the tube at the top. Points are (distance around,
 * height above the long point), so heights are zero or negative. The left and right edges are both the reference line.
 */
export function wrapCurve(part: Part, end: 'a' | 'b', radius = part.od / 2): Pt[] {
  const p = part[end].profile
  const around = 2 * Math.PI * radius
  return Array.from({ length: STEPS + 1 }, (_, i) => {
    // Turning the tube so end A is at the top reverses the direction the clock angles go.
    const k = end === 'b' ? i : STEPS - i
    return [(around * i) / STEPS, p.t[k % STEPS]! - p.max] as const
  })
}
/** Where a clock angle falls across a wrap, as a fraction of the way round from the left. */
export const wrapAcross = (end: 'a' | 'b', deg: number): number => {
  const f = (((deg % 360) + 360) % 360) / 360
  return end === 'b' ? f : (1 - f) % 1
}
