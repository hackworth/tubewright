/** Panels for tubes that are welded up from pieces of bought bends. */
import { Fragment, useMemo } from 'react'
import { degrees, length, section, size } from '../core/format'
import { type Derived, derive, type Part } from '../core/project'
import { insideArc, type Layout, outsideArc, uBend, standardBends } from '../core/weld'
import { band, cutLines, cutRow, kindName, onBend } from '../out/layout'
import { Choice, LengthInput, Row } from './inputs'
import { useApp } from './store'

const points = (pts: readonly (readonly [number, number])[]): string => pts.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ')

/** One bought bend with the pieces marked on it. Pointing at a piece shows which tube it is for. */
function LayoutPicture({ layout, ids }: { layout: Layout; ids: Map<string, string> }): React.JSX.Element {
  const hover = useApp((s) => s.hover)
  const select = useApp((s) => s.select)
  const { kind, cuts } = layout
  const legs = [Math.min(kind.legs[0], Math.max(...cuts.map((c) => c.legStart)) + 12), Math.min(kind.legs[1], Math.max(...cuts.map((c) => c.legEnd)) + 12)] as const
  const all = band(kind, 0, kind.angle, ...legs)
  const [xs, ys] = [all.map((p) => p[0]), all.map((p) => p[1])]
  const [x, y] = [Math.min(...xs) - 4, Math.min(...ys) - 4]
  const [w, h] = [Math.max(...xs) + 4 - x, Math.max(...ys) + 4 - y]
  return (
    <svg className="layout" viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label={`Cuts: ${cuts.map((c) => `${c.codes.join(', ')} from ${degrees(c.from)} to ${degrees(c.to)}`).join('; ')}`}>
      <polygon className="scrap" points={points(all)} />
      {cuts.map((c) => {
        const id = ids.get(c.codes[0]!.split('-')[0]!)
        const [tx, ty] = onBend(kind, (c.from + c.to) / 2, kind.clr)
        return (
          <g key={c.codes[0]} onMouseEnter={() => hover(id)} onMouseLeave={() => hover(undefined)} onClick={() => select(id)}>
            <polygon points={points(band(kind, c.from, c.to, c.legStart, c.legEnd))} />
            <text x={tx} y={ty} fontSize={kind.od * 0.34} dy="0.35em" textAnchor="middle">
              {c.codes[0]}
            </text>
          </g>
        )
      })}
      {cutLines(layout, 2).map((l, i) => (
        <line key={i} x1={l.a[0]} y1={l.a[1]} x2={l.b[0]} y2={l.b[1]} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
}

const welds = (d: Derived): number => [...d.parts.values()].reduce((n, p) => n + (p.skipped ? 0 : (p.weld?.welds.length ?? 0)), 0)
const bought = (d: Derived): number => d.buy.reduce((n, b) => n + b.count, 0)
const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

export function BendsToBuy(): React.JSX.Element {
  const derived = useApp((s) => s.derived)!
  const project = useApp((s) => s.project)!
  const settings = useApp((s) => s.settings)
  const tooling = useApp((s) => s.tooling)
  const setSettings = useApp((s) => s.setSettings)
  const ids = useMemo(() => new Map([...derived.parts.values()].flatMap((p) => (p.weld ? [[p.weld.code, p.id] as const] : []))), [derived])
  // What the other choice would cost, so it can be made without trying both.
  const other = useMemo(
    () => derive(project.tubes, project.perTube, { ...settings, straights: settings.straights === 'legs' ? 'tube' : 'legs' }, tooling),
    [project, settings, tooling],
  )
  const [legs, tube] = settings.straights === 'legs' ? [derived, other] : [other, derived]
  const bent = [...derived.parts.values()].filter((p) => !p.skipped && p.path.bends.length)
  const lengths = bent.map((p) => p.plan.finished)
  const [short, long] = [Math.min(...lengths), Math.max(...lengths)]
  if (!bent.length) return <p className="note">None of these tubes are bent, so there are no bends to buy.</p>
  return (
    <>
      <h3>Bends to buy</h3>
      {derived.buy.length ? (
        <ul className="stock">
          {derived.buy.map((b) => (
            <li key={b.kind.id}>
              <b>
                {b.count} × {size(b.kind.od, settings)}, {size(b.kind.clr, settings)} CLR
              </b>
              <small>
                {kindName(b.kind, settings)}, {section(b.kind.od, b.kind.wall, settings).split('× ')[1]} wall
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="note">None of the drawn bends match one on your list.</p>
      )}
      {bent.length > 1 && (
        <p className="note">
          {long - short < 0.8 ? `All the bent tubes are ${length(long, settings)} long.` : `Bent tubes run from ${length(short, settings)} to ${length(long, settings)} long, a spread of ${length(long - short, settings)}.`}
        </p>
      )}
      <h4>Straight sections</h4>
      <Choice
        label="Straight sections"
        value={settings.straights}
        onChange={(straights) => setSettings({ straights })}
        options={[
          { value: 'legs', label: 'Keep on the bends' },
          { value: 'tube', label: 'Use straight tube' },
        ]}
      />
      <p className="note">
        {bought(legs) === bought(tube) && welds(legs) === welds(tube)
          ? `Either way takes ${count(bought(legs), 'bend')} and ${count(welds(legs), 'weld')}.`
          : `Keeping them on takes ${count(bought(legs), 'bend')} and ${count(welds(legs), 'weld')}. Straight tube takes ${count(bought(tube), 'bend')} and ${count(welds(tube), 'weld')}.`}
      </p>
      <Row label="Room between pieces" help="For the saw and for dressing the faces, along the middle of the bend">
        <LengthInput label="Room between pieces" value={settings.spare} units={settings} onChange={(spare) => setSettings({ spare: Math.min(spare, 50) })} />
      </Row>

      {derived.layouts.length > 0 && <h3>How to cut them</h3>}
      {derived.layouts.map((l, n) => (
        <figure className="cut-layout" key={n}>
          <figcaption>
            <b>Bend layout {n + 1}</b> Cut {l.count}
            {l.left >= 1 && `, ${degrees(l.left, 0)} left over`}
          </figcaption>
          <LayoutPicture layout={l} ids={ids} />
          <table>
            <thead>
              <tr>
                <th scope="col">Piece</th>
                <th scope="col">Leg</th>
                <th scope="col">Angle</th>
              </tr>
            </thead>
            <tbody>
              {l.cuts.map((_, i) => {
                const [code, leg, angle] = cutRow(l, i, settings, outsideArc, insideArc)
                return (
                  <tr key={i}>
                    <th scope="row">{code}</th>
                    <td>{leg}</td>
                    <td>{angle}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </figure>
      ))}
    </>
  )
}

export function Pieces({ part }: { part: Part }): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const tooling = useApp((s) => s.tooling)
  const setTooling = useApp((s) => s.setTooling)
  const show = useApp((s) => s.show)
  const w = part.weld
  if (!w) {
    // Only offer the radii that are really missing.
    const list = tooling.bends ?? standardBends()
    const missing = [...new Set(part.path.bends.map((b) => b.clr).filter((clr) => !list.some((b) => Math.abs(b.od - part.od) < 0.3 && Math.abs(b.clr - clr) < 1)))]
    return (
      <section>
        <h3>Pieces</h3>
        <p className="note">There is no cutting plan until every bend matches one you can buy. Change the radius in CAD, or add the bend if you can get it.</p>
        {missing.slice(0, 4).map((clr) => (
          <Fragment key={clr}>
            <button onClick={() => (setTooling({ ...tooling, bends: [...list, uBend(part.od, clr, part.wall)] }), show('bends'))}>
              I can buy {size(part.od, settings)} × {size(clr, settings)} CLR bends
            </button>
          </Fragment>
        ))}
      </section>
    )
  }
  return (
    <section>
      <h3>
        Pieces<small>Marked {w.code}</small>
      </h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Piece</th>
            <th scope="col">Straight</th>
            <th scope="col">Bend</th>
            <th scope="col">Straight</th>
            <th scope="col">Turn</th>
            <th scope="col">Layout</th>
          </tr>
        </thead>
        <tbody>
          {w.pieces.map((p) => (
            <tr key={p.number}>
              <th scope="row">{p.number}</th>
              <td>{p.before ? length(p.before, settings) : '-'}</td>
              <td>{p.kind === 'bend' ? degrees(p.angle) : '-'}</td>
              <td>{p.after ? length(p.after, settings) : '-'}</td>
              <td>{Math.abs(p.turn) < 0.05 ? '-' : `${degrees(Math.abs(p.turn))} ${p.turn > 0 ? 'cw' : 'ccw'}`}</td>
              <td>{p.layout ?? '-'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">In order from end A. Turns are from the bend before, seen looking down the tube from end A.</p>
    </section>
  )
}
