import { degrees } from './format'
import { bendClocks, type TubePath } from './path'
import { arcUsed, type Bender, bendTo, type Die, drawnRadius, fits } from './tooling'
import { DEG } from './vec'

export type Level = 'fail' | 'warn' | 'info'
export interface Check {
  level: Level
  text: string
  /** Lengths mentioned in the text, in mm, filled in where it says {0}, {1}, so the units can follow the display. */
  lengths?: number[]
}

export interface BendStep {
  /** From the end the stock is measured from to the start of the bend. */
  start: number
  /** Where to put the mark, once the die's mark offset is included. */
  mark: number
  /** Turn from the previous bend, degrees. Positive is clockwise looking down the tube from the measuring end. */
  rotate: number
  /** Total turn from the first bend, 0 to 360. */
  clock: number
  /** Finished angle, degrees. */
  angle: number
  /** What to bend to, allowing for springback. */
  bendTo: number
}

export interface BendPlan {
  /** Measure from end B instead of end A. */
  fromB: boolean
  /** Finished length along the tube, long point to long point. */
  finished: number
  /** Extra length at the measuring end and at the far end, cut off after bending. */
  extraStart: number
  extraTail: number
  /** What to cut from stock. */
  cut: number
  steps: BendStep[]
  checks: Check[]
}

export interface PlanInput {
  /** Already refitted to the die's radius, or as drawn when no die matches. */
  path: TubePath
  od: number
  wall: number | null
  /** How far the long point of each end's cut runs past the drawn end. */
  longA: number
  longB: number
  die: Die | undefined
  bender: Bender | undefined
  /** The bends were drawn as freeform curves, so their radii are approximate. */
  freeform?: boolean
}

/**
 * Tubes near this limit tend to need a mandrel. It is (OD / wall) / (CLR / OD), and 5.7 is where the no-mandrel wall
 * limits that Rogue Fabrication publishes for 1.75 inch carbon steel fall, at both 4.5 and 6 inch CLR.
 */
const KINK_LIMIT = 5.7
/** Tube drawn at 0.156 is the same stock as a 5/32 limit. mm. */
const WALL_SLACK = 0.1
/** Short of the clamp or follow bar by less than 1/32 inch is not short. Nobody can mark tube that closely. mm. */
const SHORT_SLACK = 0.8
const missing = (need: number, have: number): number => (need - have > SHORT_SLACK ? need - have : 0)

function planOneWay(input: PlanInput, fromB: boolean): BendPlan {
  const { path, die, longA, longB } = input
  const straights = fromB ? [...path.straights].reverse() : [...path.straights]
  const bends = fromB ? [...path.bends].reverse() : path.bends
  const n = bends.length
  // Turning the tube round flips neither the size nor the sign of the turn between two bends.
  const turns = fromB ? [0, ...path.bends.slice(1).map((b) => b.rot).reverse()] : path.bends.map((b) => b.rot)
  straights[0]! += fromB ? longB : longA
  straights[n]! += fromB ? longA : longB

  const checks: Check[] = []
  const use = { clr: die?.clr ?? 0, stretch: die?.stretch ?? 0 }
  const arc = bends.map((b) => arcUsed({ clr: die ? use.clr : b.clr, stretch: use.stretch }, b.angle))
  const finished = straights.reduce((a, b) => a + b, 0) + arc.reduce((a, b) => a + b, 0)

  let extraStart = 0
  let extraTail = 0
  if (n && die) {
    extraStart = missing(die.grip, straights[0]!)
    extraTail = missing(die.tail, straights[n]!)
    if (extraStart > 0.05)
      checks.push({
        level: 'warn',
        text: `Too short to clamp at end ${fromB ? 'B' : 'A'}. The cut length includes {0} extra to trim off after bending.`,
        lengths: [extraStart],
      })
    if (extraTail > 0.05)
      checks.push({
        level: 'warn',
        text: `Too short for the follow bar at end ${fromB ? 'A' : 'B'}. The cut length includes {0} extra to trim off after bending.`,
        lengths: [extraTail],
      })
  }

  let clock = 0
  let pos = extraStart
  const steps = bends.map((b, i): BendStep => {
    pos += straights[i]!
    clock += turns[i]!
    const angle = b.angle / DEG
    const step: BendStep = {
      start: pos,
      mark: pos + (die?.markOffset ?? 0),
      rotate: turns[i]! / DEG,
      clock: (((clock / DEG) % 360) + 360) % 360,
      angle,
      bendTo: die ? bendTo(die, angle) : angle,
    }
    pos += arc[i]!
    return step
  })
  return { fromB, finished, extraStart, extraTail, cut: finished + extraStart + extraTail, steps, checks }
}

/** Why none of the dies can make this tube. The design has to follow the tooling, so this names what there is to design to. */
function noDie({ path, od, bender, freeform }: PlanInput): Check {
  const radii = [...new Set((bender?.dies ?? []).filter((d) => fits(d, od)).map((d) => d.clr))].sort((a, b) => a - b)
  if (!radii.length) return { level: 'fail', text: 'No die in the rack fits {0:size} tube.', lengths: [od] }
  const drawn = path.bends.map((b) => b.clr)
  const clr = drawnRadius(drawn, freeform)
  if (clr === undefined)
    return {
      level: 'fail',
      text: 'Drawn with bends from {0:size} to {1:size} CLR. Each tube is made on one die, so draw them all at the same radius.',
      lengths: [Math.min(...drawn), Math.max(...drawn)],
    }
  // Only the nearest few, so the message stays readable with a full rack.
  const near = [...radii].sort((a, b) => Math.abs(a - clr) - Math.abs(b - clr)).slice(0, 4).sort((a, b) => a - b)
  const names = near.map((_, i) => `{${i + 2}:size}`)
  const have = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]
  return {
    level: 'fail',
    text: `Drawn at ${freeform ? 'roughly {0}' : '{0:size}'} CLR, and you have no {1:size} die with that radius. ${near.length < radii.length ? 'Your nearest are' : near.length > 1 ? 'You have' : 'You only have'} ${have}.`,
    lengths: [clr, od, ...near],
  }
}

/** Marks, angles and rotations for a tube, plus everything about it that this bender and die cannot do. */
export function planBends(input: PlanInput): BendPlan {
  const { path, od, wall, die, bender } = input
  const a = planOneWay(input, false)
  if (!path.bends.length) return a
  const b = planOneWay(input, true)
  // Start from whichever end wastes less tube.
  const plan = b.extraStart + b.extraTail < a.extraStart + a.extraTail - 0.05 ? b : a
  const { checks } = plan

  if (bender && od > bender.maxOd + 0.3)
    checks.push({ level: 'fail', text: `Too big for ${bender.name}, which takes up to {0:size}.`, lengths: [bender.maxOd] })
  if (!die) {
    checks.push(noDie(input))
    return plan
  }
  path.bends.forEach((bend, i) => {
    const deg = bend.angle / DEG
    if (deg > die.maxAngle + 0.05)
      checks.push({ level: 'fail', text: `Bend ${i + 1} is ${degrees(deg)}. This die stops at ${die.maxAngle}°.` })
    else if (!die.finishedAngle) {
      const need = bendTo(die, deg)
      if (need > die.maxAngle + 0.05)
        checks.push({
          level: 'warn',
          text: `Bend ${i + 1} needs ${degrees(need)} to allow for springback. This die stops at ${die.maxAngle}°.`,
        })
    }
  })
  path.straights.forEach((s, i) => {
    if (i === 0 || i === path.straights.length - 1) {
      if (s < -0.05)
        checks.push({
          level: 'fail',
          text: `A {0:size} radius does not fit: ${i ? 'the last' : 'the first'} bend runs {1} past the end of the tube.`,
          lengths: [die.clr, -s],
        })
      return
    }
    if (s < -0.05)
      checks.push({
        level: 'fail',
        text: `A {0:size} radius does not fit: bends ${i} and ${i + 1} overlap by {1}.`,
        lengths: [die.clr, -s],
      })
    else if (missing(die.grip, s))
      checks.push(
        die.estimated?.includes('grip')
          ? {
              level: 'warn',
              text: `Only {0} between bends ${i} and ${i + 1}. This die needs roughly {1} to clamp, but that is an estimate, so measure yours.`,
              lengths: [Math.max(0, s), die.grip],
            }
          : {
              level: 'fail',
              text: `Only {0} between bends ${i} and ${i + 1}. This die needs {1} to clamp.`,
              lengths: [Math.max(0, s), die.grip],
            },
      )
  })
  if (wall && die.wallMax && wall > die.wallMax + WALL_SLACK)
    checks.push({ level: 'fail', text: 'Wall is {0:wall}. The maker rates this die for {1:wall} at most.', lengths: [wall, die.wallMax] })
  if (wall && die.wallMin) {
    if (wall < die.wallMin - WALL_SLACK)
      checks.push({
        level: 'warn',
        text: 'Wall is {0:wall}. The maker rates this die for {1:wall} or thicker without a mandrel, so it may kink or flatten.',
        lengths: [wall, die.wallMin],
      })
  } else if (wall && od / wall / (die.clr / od) > KINK_LIMIT)
    checks.push({
      level: 'warn',
      text: 'Thin wall for this radius ({0:wall} wall at {1:size} CLR). It may kink without a mandrel, so try a test piece.',
      lengths: [wall, die.clr],
    })
  return plan
}

/** Where the notch at each end sits relative to the plane of the nearest bend, degrees from the reference line. */
export function nearestBendClock(path: TubePath, end: 'a' | 'b'): number | undefined {
  const c = bendClocks(path)
  const v = end === 'a' ? c[0] : c[c.length - 1]
  return v === undefined ? undefined : (((v / DEG) % 360) + 360) % 360
}
