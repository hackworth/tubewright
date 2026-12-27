import { describe, expect, test } from 'vitest'
import { cutPoint, STEPS } from '../src/core/cope'
import { distanceTo } from '../src/core/path'
import { defaultEnd, defaultSettings, derive, footprint, type TubeSetting } from '../src/core/project'
import { starterTooling } from '../src/core/tooling'
import { DEG, dot, sub } from '../src/core/vec'
import { load } from './helpers'

const { tubes } = load('test/fixtures/crowded-joint.step')
const run = (per: Record<string, TubeSetting> = {}) => derive(tubes, per, defaultSettings(), starterTooling())
const auto = run()
const id = (n: string): string => tubes.find((t) => t.name === n)!.id
const name = (i: string): string => tubes.find((t) => t.id === i)!.name
const crowded = auto.joints.find((j) => j.past.includes(id('Chord')))!

const order = (names: string[]): Record<string, TubeSetting> => {
  const per: Record<string, TubeSetting> = {}
  names.forEach((n, rank) => {
    const { end } = crowded.ends.find((e) => e.id === id(n))!
    per[id(n)] = { a: defaultEnd(), b: defaultEnd(), [end]: { ...defaultEnd(), rank } }
  })
  return per
}

describe('joints with several tubes', () => {
  test('finds each joint once, with every tube that ends there', () => {
    expect(auto.joints.map((j) => j.ends.length).sort()).toEqual([2, 3, 4])
    expect(crowded.past.map(name)).toEqual(['Chord'])
    expect(crowded.ends.map((e) => name(e.id)).sort()).toEqual(['Brace left', 'Brace right', 'Outrigger', 'Post'])
    expect(crowded.ordered).toBe(false)
  })

  for (const names of [
    ['Post', 'Brace left', 'Brace right', 'Outrigger'],
    ['Outrigger', 'Brace right', 'Post', 'Brace left'],
  ])
    test(`follows the order ${names.join(', ')}`, () => {
      const d = run(order(names))
      const joint = d.joints.find((j) => j.id === crowded.id)!
      expect(joint.ends.map((e) => name(e.id))).toEqual(names)
      expect(joint.ordered).toBe(true)
      const before = [id('Chord')]
      for (const e of joint.ends) {
        const part = d.parts.get(e.id)!
        const end = part[e.end]
        expect(end.mode).toBe('cope')
        // Only ever notched to tubes ahead of it, and clear of all of them.
        for (const t of end.targets) expect(before).toContain(t)
        for (const t of before)
          for (let i = 0; i < STEPS; i += 5) {
            const p = cutPoint(end.frame, part.od / 2, i * DEG, end.profile.t[i]!)
            const other = d.parts.get(t)!
            expect(distanceTo(p, other.segs)).toBeGreaterThan(other.od / 2 - 0.02)
          }
        before.push(e.id)
      }
      expect(d.parts.get(joint.ends[0]!.id)![joint.ends[0]!.end].targets.map(name)).toEqual(['Chord'])
    })

  test('warns when two tubes are each notched to the other', () => {
    const cope = (n: string, target: string): TubeSetting => {
      const { end } = crowded.ends.find((e) => e.id === id(n))!
      return { a: defaultEnd(), b: defaultEnd(), [end]: { mode: 'cope', targets: [id('Chord'), id(target)], offset: 0 } }
    }
    const d = run({ [id('Post')]: cope('Post', 'Brace left'), [id('Brace left')]: cope('Brace left', 'Post') })
    expect(d.parts.get(id('Post'))!.checks.map((c) => c.text).join()).toMatch(/notched to this tube as well/)
    expect([...auto.parts.values()].flatMap((p) => p.checks).filter((c) => /as well/.test(c.text))).toEqual([])
  })
})

describe('a tube that runs through a corner', () => {
  test('stops flush with the tubes that land on it', () => {
    const rail = auto.parts.get(id('Top rail'))!
    for (const e of [rail.a, rail.b]) {
      expect(e.mode).toBe('square')
      // Measured from the notched edges themselves: nothing hangs past the end, and nothing is wasted.
      let reach = -Infinity
      for (const r of e.receives) {
        const p = auto.parts.get(r)!
        for (const end of [p.a, p.b]) {
          if (!end.targets.includes(rail.id)) continue
          for (let i = 0; i < STEPS; i++) reach = Math.max(reach, dot(sub(cutPoint(end.frame, p.od / 2, i * DEG, end.profile.t[i]!), e.frame.p), e.frame.out))
        }
      }
      expect(e.profile.max).toBeGreaterThan(reach - 0.05)
      expect(e.profile.max - reach).toBeLessThan(4)
    }
  })

  test('reaches further for a tube that leans out than one that leans back', () => {
    expect(footprint(20, 20, 90 * DEG, true)).toBeCloseTo(20)
    const [out, back] = [footprint(20, 20, 50 * DEG, true), footprint(20, 20, 50 * DEG, false)]
    expect(out).toBeCloseTo((20 + 20 * Math.cos(50 * DEG)) / Math.sin(50 * DEG))
    expect(back).toBeCloseTo((20 - 20 * Math.cos(50 * DEG)) / Math.sin(50 * DEG))
  })
})
