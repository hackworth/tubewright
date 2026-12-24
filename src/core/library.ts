import data from './library.json'
import { inchName } from './format'
import type { Bender, Die, Guess } from './tooling'
import { newId } from './tooling'

/**
 * Benders and dies people commonly own. The sizes, radii, angles and wall limits come from the makers' own lists, read
 * on December 24, 2026. The wall limits are for mild steel without a mandrel. Rogue Fabrication also publishes how far
 * the clamp face sits from the start of the bend. The others do not publish a clamp length, so theirs is an estimate and
 * is marked as one.
 */
export interface Model {
  id: string
  maker: string
  name: string
  maxOd: number
  sizes: Size[]
  source: string
  note: string
}
export interface Size {
  /** As the maker names it: `1 3/4"`, `1 1/4" pipe`, `38mm`. */
  label: string
  od: number
  pipe?: boolean
  /** CLR, largest finished angle, thinnest wall, thickest wall (0 for solid). mm and degrees. */
  dies: number[][]
}

const inch = 25.4
const lists: Record<string, Size[]> = data

interface Spec extends Omit<Model, 'sizes' | 'maxOd'> {
  list: string
  /** Clamp length in inches, or the published start-of-bend offset for each CLR. */
  grip: number | Record<string, number>
  /** Leave the thickest wall out, where the list is for a newer frame. */
  noWallMax?: boolean
}

const ROGUE = 'https://www.roguefab.com/tube-capacity-chart/'
const rogueNote =
  'Marks and clamp lengths use the bend offsets Rogue Fabrication publishes. Bends can go closer if you clamp on a bend, but then the offset changes. Walls of 0.156" and up need two pressure dies from 1.375" tube. Tail lengths are estimates.'
const OFFSETS_NOW = { '2.5': 4, '3.5': 4.5, '4.5': 5.25, '6': 6 }
const jd2Note =
  'JD2 says to measure the start of the bend for every die set. The examples in its manual are 1/2" to 7/8" in from the saw-cut edge of the die. Clamp and tail lengths are estimates.'

const SPECS: Spec[] = [
  ...['M601', 'M605', 'M625'].map((m): Spec => ({
    id: `rogue-${m.toLowerCase()}`, list: `rogue-${m.toLowerCase()}`, maker: 'Rogue Fabrication', name: m, grip: OFFSETS_NOW, source: ROGUE, note: rogueNote,
  })),
  {
    id: 'rogue-m600-2015', list: 'rogue-m605', maker: 'Rogue Fabrication', name: 'M600 (2015 to 2021)', noWallMax: true, source: ROGUE,
    grip: { '2.5': 7.125, '3.5': 6.25, '4.5': 5.25, '6': 6 },
    note: `${rogueNote} The thickest wall depends on which M600 frame you have, so it is not checked.`,
  },
  {
    id: 'rogue-m600-2010', list: 'rogue-m605', maker: 'Rogue Fabrication', name: 'M600 (2010 to 2014)', noWallMax: true, source: ROGUE,
    grip: { '3.5': 6.1875, '4.5': 5, '6': 6.625 },
    note: `${rogueNote} The thickest wall depends on which M600 frame you have, so it is not checked.`,
  },
  { id: 'jd2-3', list: 'jd2-3', maker: 'JD2', name: 'Model 3', grip: 4.5, source: 'https://www.jd2.com/model-3-bender-dies', note: jd2Note },
  { id: 'jd2-32', list: 'jd2-32', maker: 'JD2', name: 'Model 32', grip: 4.5, source: 'https://www.jd2.com/model-32-bender-dies', note: jd2Note },
  { id: 'jd2-4', list: 'jd2-4', maker: 'JD2', name: 'Model 4', grip: 3, source: 'https://www.jd2.com/model-4-bender-dies', note: jd2Note },
  {
    id: 'protools-105', list: 'protools-105', maker: 'Pro-Tools', name: '105', grip: 4.5,
    source: 'https://pro-tools.com/pages/180-degree-round-tube-dies-for-105-standard-duty-and-heavy-duty-tube-and-pipe-benders',
    note: '180° round tube dies. Pro-Tools does not publish where the bend starts, so measure it with a test bend. Clamp and tail lengths are estimates.',
  },
]

const gripFor = (s: Spec, clr: number): number | undefined => (typeof s.grip === 'number' ? s.grip : s.grip[String(Number((clr / inch).toFixed(3)))])

export const LIBRARY: Model[] = SPECS.map((s) => {
  const sizes = lists[s.list]!.map((z) => ({ ...z, dies: z.dies.filter((d) => gripFor(s, d[0]!) !== undefined) })).filter((z) => z.dies.length)
  return { id: s.id, maker: s.maker, name: s.name, source: s.source, note: s.note, sizes, maxOd: Math.max(...sizes.map((z) => z.od)) }
})

/** `5 1/2"` for an inch die and `165.1 mm` for a metric one, whatever the display is set to: it is what the die is called. */
export const radiusLabel = (size: Size, clr: number): string =>
  size.label.includes('mm') ? `${Number(clr.toFixed(1))} mm` : `${inchName(clr / inch)}"`

export const dieName = (size: Size, die: number[]): string =>
  `${size.label.replace('mm', ' mm')} × ${radiusLabel(size, die[0]!)} CLR${die[1]! < 180 ? ` ${die[1]}°` : ''}`

export function makeDie(modelId: string, size: Size, row: number[]): Die {
  const spec = SPECS.find((s) => s.id === modelId)!
  const [clr, maxAngle, wallMin, wallMax] = row as [number, number, number, number]
  const published = typeof spec.grip !== 'number'
  const grip = gripFor(spec, clr)! * inch
  const guesses: Guess[] = published ? ['tail'] : ['grip', 'tail', 'markOffset']
  return {
    id: newId(),
    name: dieName(size, row),
    od: size.od,
    clr,
    maxAngle,
    finishedAngle: true,
    grip,
    tail: published ? 3 * size.od : 5 * inch,
    markOffset: published ? -grip : 0,
    ...(published ? { markAt: 'the front face of the clamp block' } : {}),
    stretch: 0,
    spring: [],
    tested: false,
    estimated: guesses,
    wallMin,
    ...(wallMax && !spec.noWallMax ? { wallMax } : {}),
  }
}

/** The library's version of a die, if this bender came from it and the maker sells that size. */
export function libraryDie(bender: Bender, od: number, clr: number): Die | undefined {
  const size = LIBRARY.find((m) => m.id === bender.model)?.sizes.find((s) => Math.abs(s.od - od) < 0.3 && s.dies.some((d) => Math.abs(d[0]! - clr) <= 1))
  const rows = size?.dies.filter((d) => Math.abs(d[0]! - clr) <= 1).sort((a, b) => b[1]! - a[1]!)
  return rows?.length ? makeDie(bender.model!, size!, rows[0]!) : undefined
}

export const makeBender = (model: Model, dies: Die[]): Bender => ({
  id: newId(),
  name: `${model.maker} ${model.name}`,
  maxOd: model.maxOd,
  dies,
  model: model.id,
})
