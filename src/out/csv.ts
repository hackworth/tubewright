import { ENDS } from '../core/cope'
import { toUnit } from '../core/format'
import { nodes } from '../core/path'
import type { Derived, Part, Settings } from '../core/project'

const cell = (v: string | number): string => {
  let s = String(v)
  // Names come from a file somebody else may have made. A leading = or @ would run as a formula in a spreadsheet.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}
export const csv = (rows: (string | number)[][]): string => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'

export function cutListCsv(d: Derived, s: Settings): string {
  const n = (mm: number): number => Number(toUnit(mm, s).toFixed(s.units === 'in' ? 3 : 1))
  const u = s.units
  return csv([
    ['Part', 'Quantity', `OD (${u})`, `Wall (${u})`, `Cut length (${u})`, `Finished length (${u})`, 'Bends', 'Die', 'Steel weight each (kg)', 'Same as'],
    ...d.groups.map((g) => [
      g.part.name,
      g.ids.length,
      n(g.part.od),
      g.part.wall === null ? '' : n(g.part.wall),
      n(g.part.plan.cut),
      n(g.part.plan.finished),
      g.part.plan.steps.length,
      g.part.dies ? [...new Set(g.part.dies)].map((d) => d.name).join(' + ') : g.part.path.bends.length ? 'No match' : '',
      Number(g.part.mass.toFixed(3)),
      g.ids
        .slice(1)
        .map((id) => d.parts.get(id)!.name)
        .join(', '),
    ]),
  ])
}

/** Bend steps, corner points and both notch curves for one part. */
export function partCsv(part: Part, s: Settings): string {
  const n = (mm: number): number => Number(toUnit(mm, s).toFixed(s.units === 'in' ? 3 : 1))
  const u = s.units
  const rows: (string | number)[][] = [
    ['Part', part.name],
    [`Cut length (${u})`, n(part.plan.cut)],
    ['Measured from end', part.plan.fromB ? 'B' : 'A'],
    [],
    ['Bend', `Mark (${u})`, 'Turn from last bend (deg)', 'Turn from first bend (deg)', 'Bend to (deg)', 'Finished angle (deg)', `CLR (${u})`, 'Die'],
    ...(part.path.bends.length && !part.dies ? [['No matching die']] : []),
    ...(part.dies ? part.plan.steps : []).map((b, i) => [i + 1, n(b.mark), +b.rotate.toFixed(3), +b.clock.toFixed(3), +b.bendTo.toFixed(2), +b.angle.toFixed(3), n(b.clr), b.die!.name]),
    [],
    ['Corner points', `X (${u})`, `Y (${u})`, `Z (${u})`],
    ...nodes(part.path).map((p, i, all) => [i === 0 ? 'A' : i === all.length - 1 ? 'B' : i, n(p[0]), n(p[1]), n(p[2])]),
  ]
  for (const end of ENDS) {
    const e = part[end]
    if (e.mode === 'square') continue
    rows.push([], [`Notch at end ${end.toUpperCase()}`], ['Degrees from reference line', `Back from long point (${u})`])
    for (let i = 0; i < 360; i += 5) rows.push([i, n(e.profile.max - e.profile.t[i]!)])
  }
  return csv(rows)
}
