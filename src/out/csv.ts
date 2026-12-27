import { ENDS } from '../core/cope'
import { toUnit } from '../core/format'
import { nodes } from '../core/path'
import type { Derived, Part, Settings } from '../core/project'
import { insideArc, outsideArc } from '../core/weld'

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
  if (s.method === 'weld') return weldCsv(d, s)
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

/** Everything to buy and every cut, for tubes welded up from bought bends. */
function weldCsv(d: Derived, s: Settings): string {
  const n = (mm: number): number => Number(toUnit(mm, s).toFixed(s.units === 'in' ? 3 : 1))
  const u = s.units
  return csv([
    ['Bends to buy', `OD (${u})`, `Wall (${u})`, `CLR (${u})`, 'Angle (deg)', `Leg (${u})`, `Other leg (${u})`],
    ...d.buy.map((b) => [b.count, n(b.kind.od), n(b.kind.wall), n(b.kind.clr), b.kind.angle, n(b.kind.legs[0]), n(b.kind.legs[1])]),
    [],
    ['Straight tube to buy', `OD (${u})`, `Wall (${u})`, `Length (${u})`, `Used (${u})`],
    ...d.stock.map((x) => [x.bars.length, n(x.od), x.wall === null ? '' : n(x.wall), n(s.stock), n(x.total)]),
    [],
    ['Bend layout', 'Cut like this', 'Piece', 'From (deg)', 'To (deg)', `Outside from (${u})`, `Outside to (${u})`, `Inside from (${u})`, `Inside to (${u})`, `Leg at start (${u})`, `Leg at end (${u})`],
    ...d.layouts.flatMap((l, i) =>
      l.cuts.map((c) => [
        i + 1, l.count, c.codes.join(' '), +c.from.toFixed(2), +c.to.toFixed(2),
        n(outsideArc(l.kind, c.from)), n(outsideArc(l.kind, c.to)), n(insideArc(l.kind, c.from)), n(insideArc(l.kind, c.to)), n(c.legStart), n(c.legEnd),
      ]),
    ),
    [],
    ['Tube', 'Mark', 'Piece', 'Kind', 'Bend layout', `Straight on A side (${u})`, 'Bend (deg)', `Straight on B side (${u})`, 'Turn from last bend (deg)'],
    ...[...d.parts.values()].filter((p) => !p.skipped).flatMap((p) => pieceRows(p, n).map((r) => [p.name, p.weld!.code, ...r])),
  ])
}
const pieceRows = (p: Part, n: (mm: number) => number): (string | number)[][] =>
  (p.weld?.pieces ?? []).map((x) => [x.number, x.kind === 'bend' ? 'Bend' : 'Straight', x.layout ?? '', n(x.before), +x.angle.toFixed(3), n(x.after), +x.turn.toFixed(3)])

/** Bend steps, corner points and both notch curves for one part. */
export function partCsv(part: Part, s: Settings): string {
  const n = (mm: number): number => Number(toUnit(mm, s).toFixed(s.units === 'in' ? 3 : 1))
  const u = s.units
  const welding = s.method === 'weld' && part.path.bends.length > 0
  const rows: (string | number)[][] = welding ? [
    ['Part', part.name],
    [`Finished length (${u})`, n(part.plan.finished)],
    ['Marked', part.weld?.code ?? 'No cutting plan'],
    [],
    ['Piece', 'Kind', 'Bend layout', `Straight on A side (${u})`, 'Bend (deg)', `Straight on B side (${u})`, 'Turn from last bend (deg)'],
    ...pieceRows(part, n),
  ] : [
    ['Part', part.name],
    [`Cut length (${u})`, n(part.plan.cut)],
    ['Measured from end', part.plan.fromB ? 'B' : 'A'],
    [],
    ['Bend', `Mark (${u})`, 'Turn from last bend (deg)', 'Turn from first bend (deg)', 'Bend to (deg)', 'Finished angle (deg)', `CLR (${u})`, 'Die'],
    ...(part.path.bends.length && !part.dies ? [['No matching die']] : []),
    ...(part.dies ? part.plan.steps : []).map((b, i) => [i + 1, n(b.mark), +b.rotate.toFixed(3), +b.clock.toFixed(3), +b.bendTo.toFixed(2), +b.angle.toFixed(3), n(b.clr), b.die!.name]),
  ]
  rows.push(
    [],
    ['Corner points', `X (${u})`, `Y (${u})`, `Z (${u})`],
    ...nodes(part.path).map((p, i, all) => [i === 0 ? 'A' : i === all.length - 1 ? 'B' : i, n(p[0]), n(p[1]), n(p[2])]),
  )
  for (const end of ENDS) {
    const e = part[end]
    if (e.mode === 'square') continue
    rows.push([], [`Notch at end ${end.toUpperCase()}`], ['Degrees from reference line', `Back from long point (${u})`])
    for (let i = 0; i < 360; i += 5) rows.push([i, n(e.profile.max - e.profile.t[i]!)])
  }
  return csv(rows)
}
