import { describe, expect, test } from 'vitest'
import { planBends } from '../src/core/bending'
import { LIBRARY, makeBender, makeDie } from '../src/core/library'
import { closestDie, type Die, plainDie, starterTooling, tidyTooling } from '../src/core/tooling'
import { markNote } from '../src/out/sheets'
import { DEG } from './helpers'

const inch = 25.4
const model = (id: string) => LIBRARY.find((m) => m.id === id)!
const die = (id: string, label: string, clr: number, angle = 180): Die => {
  const size = model(id).sizes.find((s) => s.label === label)!
  const row = size.dies.find((d) => Math.abs(d[0]! - clr * inch) < 0.01 && d[1] === angle)
  if (!row) throw new Error(`no ${id} ${label} ${clr} ${angle}`)
  return makeDie(id, size, row)
}
const plan = (d: Die, straights: number[], angles: number[], wall = 0.12) =>
  planBends({
    path: {
      origin: [0, 0, 0], dir: [1, 0, 0], normal: [0, 1, 0], straights: straights.map((s) => s * inch),
      bends: angles.map((a) => ({ angle: a * DEG, rot: 0, clr: d.clr })),
    },
    od: d.od, wall: wall * inch, longA: 0, longB: 0, die: d, bender: undefined,
  })

describe('die library', () => {
  test('every die is usable', () => {
    for (const m of LIBRARY)
      for (const s of m.sizes)
        for (const r of s.dies) {
          const d = makeDie(m.id, s, r)
          const at = `${m.name} ${d.name}`
          expect(d.od, at).toBeLessThanOrEqual(m.maxOd)
          expect(d.clr / d.od, at).toBeGreaterThan(1.9)
          expect([90, 180], at).toContain(d.maxAngle)
          expect(d.grip, at).toBeGreaterThan(0)
          expect(d.wallMin, at).toBeGreaterThan(0.8)
          expect(d.wallMin, at).toBeLessThan(d.od / 4)
          if (d.wallMax) expect(d.wallMax, at).toBeGreaterThanOrEqual(d.wallMin!)
          expect(d.tested).toBe(false)
        }
  })

  test("matches figures read off the makers' own pages", () => {
    const wall = (d: Die) => [d.wallMin, d.wallMax].map((w) => w && Number((w / inch).toFixed(3)))
    expect(wall(die('jd2-32', '1 3/4"', 5.5))).toEqual([0.095, 0.25])
    expect(wall(die('jd2-32', '1 3/4"', 6.5, 90))).toEqual([0.083, 0.25])
    expect(wall(die('rogue-m601', '1 3/4"', 6))).toEqual([0.095, 0.156])
    expect(wall(die('rogue-m605', '1 3/4"', 6))).toEqual([0.095, 0.25])
    expect(wall(die('rogue-m625', '1 3/4"', 4.5))).toEqual([0.12, undefined])
    expect(wall(die('protools-105', '1 3/4"', 6))).toEqual([0.083, 0.134])
    expect(model('rogue-m601').sizes.some((s) => s.label === '2"')).toBe(false)
  })

  test("Rogue Fab's worked example: a 4.5 die bend at 10 inches is marked 5 1/4 closer to the end", () => {
    const p = plan(die('rogue-m605', '1 3/4"', 4.5), [10, 20], [90])
    expect(p.fromB).toBe(false)
    expect(p.steps[0]!.start / inch).toBeCloseTo(10)
    expect(p.steps[0]!.mark / inch).toBeCloseTo(10 - 5.25)
    const older = plan(die('rogue-m600-2010', '1 3/4"', 4.5), [10, 20], [90])
    expect(older.steps[0]!.mark / inch).toBeCloseTo(5)
  })

  test('a mark never lands off the end of the tube or inside the bend before', () => {
    const p = plan(die('rogue-m625', '1 3/4"', 6), [2, 6, 12], [45, 45])
    expect(p.steps[0]!.mark).toBeGreaterThanOrEqual(-1e-6)
    const [a, b] = p.steps
    expect(b!.mark).toBeGreaterThanOrEqual(a!.start + 6 * inch * 45 * DEG - 1e-6)
  })

  test('too close together is a failure on a published clamp length and a warning on an estimated one', () => {
    const level = (d: Die) => plan(d, [12, 2, 20], [45, 45]).checks.find((c) => c.text.includes('between bends'))!.level
    expect(level(die('rogue-m605', '1 3/4"', 6))).toBe('fail')
    expect(level(die('jd2-32', '1 3/4"', 6.5))).toBe('warn')
    expect(level({ ...die('jd2-32', '1 3/4"', 6.5), estimated: [] })).toBe('fail')
  })

  test('checks the wall against what the maker allows', () => {
    const text = (d: Die, wall: number) => plan(d, [12, 20], [45], wall).checks.filter((c) => /Wall is/.test(c.text)).map((c) => c.level)
    expect(text(die('rogue-m601', '1 3/4"', 6), 0.12)).toEqual([])
    expect(text(die('rogue-m601', '1 3/4"', 6), 0.156)).toEqual([])
    expect(text(die('rogue-m601', '1 3/4"', 6), 0.188)).toEqual(['fail'])
    expect(text(die('rogue-m605', '1 3/4"', 6), 0.188)).toEqual([])
    expect(text(die('rogue-m605', '1 3/4"', 6), 0.065)).toEqual(['warn'])
  })

  test('a 90 degree die can overbend for springback, but not finish past 90', () => {
    const d = { ...die('jd2-32', '1 1/2"', 6.5, 90), spring: [{ set: 94, got: 90 }] }
    expect(plan(d, [12, 20], [90], 0.12).checks.some((c) => /stops at/.test(c.text))).toBe(false)
    expect(plan(d, [12, 20], [95], 0.12).checks.some((c) => c.level === 'fail' && /stops at 90/.test(c.text))).toBe(true)
  })

  test('with both lengths of a die in the rack, uses the one that goes further', () => {
    const m = model('jd2-32')
    const b = makeBender(m, [die('jd2-32', '1 3/4"', 6.5, 90), die('jd2-32', '1 3/4"', 6.5, 180)])
    expect(closestDie(b, 1.75 * inch, 6 * inch)!.maxAngle).toBe(180)
  })

  test('the sheet says what the marks are', () => {
    const u = { units: 'in', fractions: false } as const
    expect(markNote(die('rogue-m605', '1 3/4"', 4.5), u)).toBe('Line each mark up with the front face of the clamp block. It is 5.250" before the start of its bend.')
    expect(markNote(die('jd2-32', '1 3/4"', 6.5), u)).toMatch(/^Marks are where each bend starts\. No mark offset/)
    expect(markNote({ ...die('jd2-32', '1 3/4"', 6.5), markOffset: -0.75 * inch, estimated: [] }, u)).toBe('Each mark is 0.750" before the start of its bend.')
  })
})

describe('saved tooling', () => {
  const start = starterTooling()
  const old = { ...start, benders: [{ ...start.benders[0]!, name: 'My bender' }] }
  const blank = (id: string) => ({ id, name: 'New bender', maxOd: 50.8, dies: [] })

  test('renames the example and drops blank benders', () => {
    const t = tidyTooling({ benders: [...old.benders, blank('a'), blank('b')], activeId: 'b' })
    expect(t.benders.map((b) => b.name)).toEqual(['Example'])
    expect(t.activeId).toBe('start')
  })

  test('leaves benders someone has worked on alone', () => {
    const tested = { ...old, benders: [{ ...old.benders[0]!, dies: [{ ...old.benders[0]!.dies[0]!, tested: true }] }] }
    expect(tidyTooling(tested).benders[0]!.name).toBe('My bender')
    const mine = { benders: [...old.benders, { ...blank('m'), dies: [plainDie(1.75, 6)] }, { ...blank('n'), name: 'Hossfeld' }], activeId: 'm' }
    expect(tidyTooling(mine).benders.map((b) => b.name)).toEqual(['Example', 'New bender', 'Hossfeld'])
    expect(tidyTooling(mine).activeId).toBe('m')
  })
})
