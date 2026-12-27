import { inchName } from './format'
import type { BoughtBend } from './weld'
import { DEG } from './vec'

/** One measured test bend: what the bender read, and what the tube actually came out at. Degrees. */
export interface SpringPoint {
  set: number
  got: number
}

/** All lengths are millimetres and all angles degrees. */
export interface Die {
  id: string
  name: string
  od: number
  clr: number
  /** Largest bend the die can make in one go. */
  maxAngle: number
  /** Straight the die needs ahead of a bend, to clamp or hook on to. Applies between bends too. */
  grip: number
  /** Straight needed behind the last bend for the follow bar or pressure die. */
  tail: number
  /** Distance from the start of the bend to where the mark goes, along the tube. Positive is toward the tail. */
  markOffset: number
  /**
   * How much the tube grows, as a percentage of the arc length. A bend that uses 95 mm of tube to make a 100 mm arc has
   * stretched 5 percent.
   */
  stretch: number
  spring: SpringPoint[]
  /** True once the numbers have come from a real test bend rather than a guess. */
  tested: boolean
  /** Numbers that are rough guesses because the maker does not publish them. */
  estimated?: Guess[]
  /** The wall this die is rated for in mild steel without a mandrel. No `wallMax` means up to solid bar. */
  wallMin?: number
  wallMax?: number
  /** `maxAngle` is the finished angle, so the die has room to overbend for springback. */
  finishedAngle?: boolean
  /** What to line a mark up with, to finish the sentence "Line each mark up with ...". */
  markAt?: string
  notes?: string
}
export type Guess = 'grip' | 'tail' | 'markOffset'

export interface Bender {
  id: string
  name: string
  maxOd: number
  dies: Die[]
  /** Which entry in the library this came from, so more of its dies can be added later. */
  model?: string
}

export interface Tooling {
  benders: Bender[]
  activeId: string
  /** Bends that can be bought ready-made, for tubes welded up from pieces. Left out, it is the standard list. */
  bends?: BoughtBend[]
}

export const activeBender = (t: Tooling): Bender | undefined => t.benders.find((b) => b.id === t.activeId) ?? t.benders[0]

export const newId = (): string => Math.random().toString(36).slice(2, 10)

const inch = 25.4
const starter = (od: number, clr: number): Die => plainDie(od, clr, `start-${od}-${clr}`)
/** A die nobody has published numbers for. Sizes in inches. */
export const plainDie = (od: number, clr: number, id = newId()): Die => ({
  id,
  name: `${inchName(od)}" × ${inchName(clr)}" CLR`,
  od: od * inch,
  clr: clr * inch,
  maxAngle: 180,
  grip: Math.max(2, 1.5 * od) * inch,
  tail: 3 * od * inch,
  markOffset: 0,
  stretch: 0,
  spring: [],
  tested: false,
  estimated: ['grip', 'tail'],
})

/**
 * Something to start from, so the app can say something useful straight away. The sizes are common ones. The grip and
 * tail lengths are estimates, and every die here is marked untested until someone replaces them.
 */
export const starterTooling = (): Tooling => ({
  activeId: 'start',
  benders: [
    {
      id: 'start',
      name: 'Example',
      maxOd: 2 * inch,
      dies: [starter(1, 3), starter(1.25, 4), starter(1.5, 4.5), starter(1.5, 6), starter(1.75, 4.5), starter(1.75, 6), starter(2, 6)],
    },
  ],
})

/** Tidy tooling saved by an older version: the example's old name, and blank benders a broken button left behind. */
export function tidyTooling(t: Tooling): Tooling {
  const untouched = (b: Bender): boolean => b.id === 'start' && b.name === 'My bender' && b.dies.every((d) => !d.tested && d.id.startsWith('start-'))
  const named = t.benders.map((b) => (untouched(b) ? { ...b, name: 'Example' } : b))
  const kept = named.filter((b) => b.dies.length || b.name !== 'New bender')
  const benders = kept.length ? kept : starterTooling().benders
  return { ...t, benders, activeId: benders.some((b) => b.id === t.activeId) ? t.activeId : benders[0]!.id }
}

/** What to bend to so the tube relaxes to `angle`. Straight lines between the test bends, starting at zero. */
export function bendTo(die: Die, angle: number): number {
  const pts = [{ set: 0, got: 0 }, ...die.spring.filter((p) => p.set > 0 && p.got > 0)].sort((a, b) => a.got - b.got)
  if (pts.length < 2) return angle
  let i = pts.findIndex((p) => p.got >= angle)
  if (i < 1) i = pts.length - 1
  const a = pts[i - 1]!
  const b = pts[i]!
  if (b.got - a.got < 1e-9) return angle
  // Past the last test bend, carry on at the overall ratio. The slope between two close points would exaggerate errors.
  if (angle > b.got) return (angle * b.set) / b.got
  return a.set + ((angle - a.got) * (b.set - a.set)) / (b.got - a.got)
}

/** Length of tube a bend uses up. `angle` in radians. */
export const arcUsed = (die: { clr: number; stretch: number }, angle: number): number =>
  die.clr * angle * (1 - die.stretch / 100)

/**
 * Work out stretch from a test bend: cut a piece to a known length, bend it once, then measure both legs from the ends
 * to where the outsides of the two straights would meet.
 *
 * `legs` are measured along the outside (the back) of the tube, because that is where a square or a straightedge can
 * reach. The outside corner is r*tan(angle/2) further out than the centerline corner on each leg.
 */
export function stretchFromTest(input: {
  cut: number
  legA: number
  legB: number
  /** Finished angle in degrees. */
  angle: number
  od: number
  clr: number
}): number | undefined {
  const a = input.angle * DEG
  if (!(a > 0.1 && a < 2.9)) return undefined
  const setback = (input.clr + input.od / 2) * Math.tan(a / 2)
  const straight = input.legA + input.legB - 2 * setback
  const used = input.cut - straight
  const stretch = (1 - used / (input.clr * a)) * 100
  return Number.isFinite(stretch) ? stretch : undefined
}

const SAME_OD = 0.3 // mm

export const fits = (die: { od: number }, od: number): boolean => Math.abs(die.od - od) <= SAME_OD

/**
 * How far a drawn radius may be from a die's and still count as that die. An arc comes out of CAD exactly as drawn, so
 * this only allows for rounding, like 152 for 6 inches. The radius of a freeform curve is our own fit, and on real files
 * the bends of one tube come out up to 4 percent apart.
 */
export const clrSlack = (clr: number, freeform: boolean): number => (freeform ? 0.05 * clr : 1)

/** The one radius a tube was drawn at, or undefined if its bends differ by more than any single die could cover. */
export function drawnRadius(clrs: number[], freeform = false): number | undefined {
  const [lo, hi] = [Math.min(...clrs), Math.max(...clrs)]
  const mid = (lo + hi) / 2
  return clrs.length && hi - mid <= clrSlack(mid, freeform) ? mid : undefined
}

/** Dies that can make all of these bends the way they were drawn: right tube size and right radius. Best one first. */
export function matchingDies(bender: Bender | undefined, od: number, clrs: number[], freeform = false): Die[] {
  const worst = (d: Die): number => Math.max(...clrs.map((c) => Math.abs(c - d.clr)))
  return (bender?.dies ?? [])
    .filter((d) => fits(d, od) && clrs.every((c) => Math.abs(c - d.clr) <= clrSlack(d.clr, freeform)))
    .sort((a, b) => worst(a) - worst(b) || Number(b.tested) - Number(a.tested) || b.maxAngle - a.maxAngle)
}

/** The bends of one tube that were drawn at the same radius, so are made on the same die. */
export interface RadiusGroup {
  clr: number
  /** Which bends, counting from 0 at end A. */
  bends: number[]
  /** Every die in the rack that would do, best first. */
  options: Die[]
  die: Die | undefined
}

/** Sort a tube's bends by radius and find a die for each. `prefer` holds the ids of dies picked by hand. */
export function radiusGroups(bender: Bender | undefined, od: number, clrs: number[], freeform = false, prefer: string[] = []): RadiusGroup[] {
  const groups: number[][] = []
  for (const i of clrs.map((_, k) => k).sort((a, b) => clrs[a]! - clrs[b]!)) {
    const last = groups[groups.length - 1]
    if (last && drawnRadius([...last, i].map((k) => clrs[k]!), freeform) !== undefined) last.push(i)
    else groups.push([i])
  }
  return groups
    .map((bends) => {
      const radii = bends.map((k) => clrs[k]!)
      const options = matchingDies(bender, od, radii, freeform)
      return { clr: drawnRadius(radii, freeform)!, bends: bends.sort((a, b) => a - b), options, die: options.find((d) => prefer.includes(d.id)) ?? options[0] }
    })
    .sort((a, b) => a.bends[0]! - b.bends[0]!)
}
