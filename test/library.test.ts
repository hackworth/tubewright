import { describe, expect, test } from 'vitest'
import { planBends } from '../src/core/bending'
import { LIBRARY, libraryDie, makeBender, makeDie } from '../src/core/library'
import { drawnRadius, type Die, matchingDies, plainDie, starterTooling, tidyTooling } from '../src/core/tooling'
import { cutListCsv, partCsv } from '../src/out/csv'
import { flatTube } from '../src/out/flat'
import { markNote, packet } from '../src/out/sheets'
import { defaultSettings, derive } from '../src/core/project'
import { checkText } from '../src/core/format'
import { DEG, load } from './helpers'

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
    expect(matchingDies(b, 1.75 * inch, [6.5 * inch])[0]!.maxAngle).toBe(180)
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

describe('only a matching die will do', () => {
  const u = { units: 'in', fractions: false } as const
  const rack = (...dies: Die[]) => ({ activeId: 'x', benders: [{ id: 'x', name: 'X', maxOd: 60, dies }] })
  const { tubes } = load('public/demo-cage.step')
  const hoop = tubes.find((t) => t.name === 'Main hoop')!
  const fails = (t: typeof hoop, dies: Die[], die?: string) => {
    const per = die ? { [t.id]: { a: { mode: 'auto' as const, targets: [], offset: 0 }, b: { mode: 'auto' as const, targets: [], offset: 0 }, die } } : {}
    const p = derive([t], per, defaultSettings(), rack(...dies)).parts.get(t.id)!
    return { p, text: p.checks.filter((c) => c.level === 'fail').map((c) => checkText(c, u)) }
  }
  const at = (...clrs: number[]) => ({ ...hoop, path: { ...hoop.path, bends: hoop.path.bends.map((b, i) => ({ ...b, clr: clrs[i % clrs.length]! * inch })) } })

  test('a nearby radius is not used, and the drawing is left as it was', () => {
    const { p, text } = fails(hoop, [plainDie(1.75, 5.5), plainDie(1.75, 6.5), plainDie(1.5, 6)])
    expect(p.die).toBeUndefined()
    expect(p.path).toEqual(hoop.path)
    expect(text).toEqual(['Drawn at 6.000" CLR, and you have no 1.750" die with that radius. You have 5.500" and 6.500".'])
    expect(fails(hoop, [plainDie(1.75, 6)])).toMatchObject({ text: [], p: { die: { name: '1.75" × 6" CLR' } } })
  })

  test('picking a die by hand does not get round it', () => {
    const [right, wrong] = [plainDie(1.75, 6), plainDie(1.75, 4.5)]
    expect(fails(hoop, [wrong], wrong.id).p.die).toBeUndefined()
    expect(fails(hoop, [wrong, right], wrong.id).p.die).toBe(right)
    const other = plainDie(1.75, 6)
    expect(fails(hoop, [right, other], other.id).p.die).toBe(other)
  })

  test('gives no bend instructions without a die, anywhere', () => {
    const [no, yes] = [plainDie(1.75, 4.5), plainDie(1.75, 6)].map((d) => derive([hoop], {}, defaultSettings(), rack(d)))
    const texts = (d: typeof no) =>
      packet({ project: 'x', settings: defaultSettings(), derived: d! }, d!.groups, ['cutlist', 'bends']).flatMap((p) => p.items.flatMap((i) => ('text' in i ? [String(i.text)] : [])))
    const mark = '43.761"'
    expect(texts(yes!)).toContain(mark)
    expect(texts(no!)).not.toContain(mark)
    expect(texts(no!)).toEqual(expect.arrayContaining(['No bend instructions, because no die matches this tube.', 'Do not cut yet. These cannot be made as they are: Main hoop.']))
    const part = (d: typeof no) => [...d!.parts.values()][0]!
    expect([flatTube(part(yes!)).bends.length, flatTube(part(no!)).bends.length]).toEqual([4, 0])
    expect(partCsv(part(no!), defaultSettings())).toMatch(/No matching die/)
    expect(partCsv(part(no!), defaultSettings())).not.toMatch(/43\.76/)
    expect(cutListCsv(no!, defaultSettings())).toMatch(/No match/)
  })

  test('allows for rounding, but not for another die', () => {
    expect(matchingDies(rack(plainDie(1.75, 6)).benders[0], 44.45, [152])).toHaveLength(1)
    expect(matchingDies(rack(plainDie(1.75, 6)).benders[0], 44.45, [150])).toHaveLength(0)
  })

  test('says so when one tube is drawn with two radii, even if there is a die for each', () => {
    const { p, text } = fails(at(4.5, 6), [plainDie(1.75, 4.5), plainDie(1.75, 6)])
    expect(p.die).toBeUndefined()
    expect(text[0]).toBe('Drawn with bends from 4.500" to 6.000" CLR. Each tube is made on one die, so draw them all at the same radius.')
  })

  test('freeform bends match on their approximate radius', () => {
    const fitted = [96.37, 99.77, 100, 102.59]
    const b = rack({ ...plainDie(30 / inch, 100 / inch) }, { ...plainDie(30 / inch, 114.3 / inch) }).benders[0]
    expect(matchingDies(b, 30, fitted, true).map((d) => Math.round(d.clr))).toEqual([100])
    expect(matchingDies(b, 30, fitted, false)).toEqual([])
    const mid = drawnRadius(fitted, true)!
    expect(matchingDies(rack(plainDie(30 / inch, mid / inch)).benders[0], 30, fitted, true)).toHaveLength(1)
  })

  test("adds the maker's own die when the bender is a known one", () => {
    const b = makeBender(model('rogue-m605'), [])
    expect(libraryDie(b, 44.45, 152.4)).toMatchObject({ name: '1 3/4" × 6" CLR', markOffset: expect.closeTo(-152.4) })
    expect(libraryDie(b, 44.45, 5.5 * inch)).toBeUndefined()
  })
})
