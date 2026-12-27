import { Fragment } from 'react'
import type { EndId } from '../core/cope'
import { checkText, degrees, length, section, size, weight } from '../core/format'
import { libraryDie } from '../core/library'
import { defaultTube, type EndMode, type Joint, type Part, type PartEnd } from '../core/project'
import { activeBender, plainDie } from '../core/tooling'
import { partCsv } from '../out/csv'
import { toPdf } from '../out/drawing'
import { tubeDxf, wrapDxf } from '../out/dxf'
import { wrapCurve } from '../out/flat'
import { describeEnd, packet } from '../out/sheets'
import { safeName } from '../out/bundle'
import { Choice, LengthInput, Row, TextInput } from './inputs'
import { download, useApp } from './store'
import { BendsToBuy, Pieces } from './Weld'

export function Inspector(): React.JSX.Element {
  const derived = useApp((s) => s.derived)!
  const selected = useApp((s) => s.selected)
  const part = selected ? derived.parts.get(selected) : undefined
  if (!part) return <Overview />
  return part.skipped ? <Skipped id={part.id} name={part.name} /> : <PartPanel key={part.id} part={part} />
}

function Skipped({ id, name }: { id: string; name: string }): React.JSX.Element {
  const setTube = useApp((s) => s.setTube)
  return (
    <aside className="inspector">
      <h2>{name}</h2>
      <p>Left out of the cut list and the sheets. Other tubes are still notched to fit it.</p>
      <button onClick={() => setTube(id, { skip: false })}>Put it back</button>
    </aside>
  )
}

function Overview(): React.JSX.Element {
  const derived = useApp((s) => s.derived)!
  const project = useApp((s) => s.project)!
  const settings = useApp((s) => s.settings)
  const setSettings = useApp((s) => s.setSettings)
  const making = [...derived.parts.values()].filter((p) => !p.skipped)
  const mass = making.reduce((n, p) => n + p.mass, 0)
  const bends = making.reduce((n, p) => n + p.plan.steps.length, 0)
  const welding = settings.method === 'weld'
  const pieces = making.reduce((n, p) => n + (p.weld?.pieces.length ?? 0), 0)
  const welds = making.reduce((n, p) => n + (p.weld?.welds.length ?? 0), 0)
  return (
    <aside className="inspector">
      <h2>Whole job</h2>
      <Choice
        label="How bent tubes are made"
        value={settings.method}
        onChange={(method) => setSettings({ method })}
        options={[
          { value: 'bend', label: 'Bend them here' },
          { value: 'weld', label: 'Weld from bought bends' },
        ]}
      />
      <dl className="facts">
        <div>
          <dt>Tubes</dt>
          <dd>{making.length}</dd>
        </div>
        <div>
          <dt>{welding ? 'Pieces' : 'Different parts'}</dt>
          <dd>{welding ? pieces : derived.groups.length}</dd>
        </div>
        <div>
          <dt>{welding ? 'Butt welds' : 'Bends'}</dt>
          <dd>{welding ? welds : bends}</dd>
        </div>
        <div>
          <dt>Steel weight</dt>
          <dd>{weight(mass, settings)}</dd>
        </div>
      </dl>

      {welding && <BendsToBuy />}

      <h3>{welding ? 'Straight tube to buy' : 'Stock to buy'}</h3>
      {!derived.stock.length && <p className="note">None. Every straight comes off a bend.</p>}
      <ul className="stock">
        {derived.stock.map((s) => (
          <li key={`${s.od}|${s.wall}`}>
            <b>{section(s.od, s.wall, settings)}</b>
            <span>
              {s.bars.length} × {length(settings.stock, settings)}
            </span>
            <div className="bars" aria-hidden="true">
              {s.bars.map((b, i) => (
                <div key={i}>
                  {b.pieces.map((p, k) => (
                    <i key={k} style={{ width: `${(p.length / settings.stock) * 100}%` }} title={`${p.label}, ${length(p.length, settings)}`} />
                  ))}
                </div>
              ))}
            </div>
            {s.tooLong.length > 0 && <em className="fail">{s.tooLong.map((p) => p.label).join(', ')} will not fit on this stock</em>}
          </li>
        ))}
      </ul>
      <Row label="Stock length">
        <LengthInput label="Stock length" value={settings.stock} units={settings} min={100} onChange={(stock) => setSettings({ stock })} />
      </Row>
      <Row label="Saw cut width">
        <LengthInput label="Saw cut width" value={settings.kerf} units={settings} onChange={(kerf) => setSettings({ kerf })} digits={3} />
      </Row>

      <NotchSource />

      <h3>How notches are cut</h3>
      <Choice
        label="How notches are cut"
        value={settings.edge}
        onChange={(edge) => setSettings({ edge })}
        options={[
          { value: 'fit', label: 'Square to the wall' },
          { value: 'outside', label: 'Hole saw' },
        ]}
      />
      <p className="note">
        {settings.edge === 'fit'
          ? 'For plasma, laser or a grinder. The inside edge touches first and leaves an open bevel for weld.'
          : 'The line a hole saw leaves on the outside of the tube. Cut it any other way and the inside edge will need grinding.'}
      </p>
      <Row label="Weld gap" help="Left between a notch and the tube it sits on">
        <LengthInput label="Weld gap" value={settings.gap} units={settings} onChange={(gap) => setSettings({ gap })} digits={3} />
      </Row>

      {project.others.length > 0 && (
        <>
          <h3>Not tubes</h3>
          <p className="note">
            Shown as outlines and left out of the job: {project.others.slice(0, 12).map((o) => o.name).join(', ')}
            {project.others.length > 12 && ` and ${project.others.length - 12} more`}.
          </p>
        </>
      )}
    </aside>
  )
}

/** Says where the notches come from, because a finished-looking model hides that the app added them. */
function NotchSource(): React.JSX.Element {
  const derived = useApp((s) => s.derived)!
  const settings = useApp((s) => s.settings)
  const setSettings = useApp((s) => s.setSettings)
  const ends = [...derived.parts.values()].flatMap((p) => [p.a, p.b])
  const inCad = ends.filter((e) => e.hasDrawn).length
  const here = ends.filter((e) => e.mode === 'cope' || e.mode === 'miter').length
  const count = (n: number): string => `${n} ${n === 1 ? 'notch' : 'notches'}`
  return (
    <>
      <h3>Where notches come from</h3>
      {inCad > 0 && (
        <Choice
          label="Where notches come from"
          value={settings.cadNotches ? 'cad' : 'here'}
          onChange={(v) => setSettings({ cadNotches: v === 'cad' })}
          options={[
            { value: 'cad', label: 'Keep the CAD ones' },
            { value: 'here', label: 'Work them all out here' },
          ]}
        />
      )}
      <p className="note">
        {inCad > 0 ? `This model has ${count(inCad)} already cut in CAD. ` : 'This model has no notches of its own. '}
        {here > 0 && `${count(here)} ${here === 1 ? 'was' : 'were'} worked out here. Click a tube to choose what each end is notched to, or to cut it square.`}
      </p>
    </>
  )
}

function PartPanel({ part }: { part: Part }): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const tooling = useApp((s) => s.tooling)
  const derived = useApp((s) => s.derived)!
  const project = useApp((s) => s.project)!
  const setTube = useApp((s) => s.setTube)
  const show = useApp((s) => s.show)
  const setTooling = useApp((s) => s.setTooling)
  const group = derived.groups.find((g) => g.ids.includes(part.id))!
  const same = group.ids.filter((id) => id !== part.id).map((id) => derived.parts.get(id)!.name)
  const set = project.perTube[part.id]
  const { plan } = part
  const bender = activeBender(tooling)
  const several = part.radii.length > 1
  const welding = settings.method === 'weld' && part.path.bends.length > 0
  const own = { ...group, part }
  const file = safeName(part.name)
  const ctx = { project: project.name, settings, derived }

  // Asked for when someone does own the die and has not told us yet.
  const addDie = (clr: number): void => {
    if (!bender) return
    const die = libraryDie(bender, part.od, clr) ?? plainDie(part.od / 25.4, clr / 25.4)
    setTooling({ ...tooling, benders: tooling.benders.map((b) => (b === bender ? { ...b, dies: [...b.dies, die] } : b)) })
    show('tooling', die.id)
  }
  const save = async (): Promise<void> =>
    download(`${file}.pdf`, await toPdf(packet(ctx, [own], ['bends', 'templates']), part.name), 'application/pdf')

  return (
    <aside className="inspector">
      <TextInput className="title" label="Part name" value={part.name} onChange={(name) => setTube(part.id, { name })} />
      <dl className="facts">
        <div className="lead">
          <dt>{welding ? 'Length' : 'Cut length'}</dt>
          <dd>{length(plan.cut, settings)}</dd>
        </div>
        <div>
          <dt>Tube</dt>
          <dd>{section(part.od, part.wall, settings)}</dd>
        </div>
        <div>
          <dt>Make</dt>
          <dd>{group.ids.length}</dd>
        </div>
      </dl>
      {same.length > 0 && <p className="note">Same as {same.join(', ')}.</p>}
      {group.mirrorOf && <p className="note">Mirror image of {group.mirrorOf.name}.</p>}

      {part.checks.length > 0 && (
        <ul className="checks">
          {part.checks.map((c, i) => (
            <li key={i} className={c.level}>
              {checkText(c, settings)}
            </li>
          ))}
        </ul>
      )}

      {welding && <Pieces part={part} />}
      {!welding && plan.steps.length > 0 && (
        <section>
          <h3>Bends</h3>
          {part.radii.map((g) => (
            <Fragment key={g.clr}>
              <Row label={several ? `Die for ${size(g.clr, settings)} CLR` : 'Die'}>
                {g.options.length > 1 ? (
                  <select
                    value={g.die?.id}
                    onChange={(e) => setTube(part.id, { dies: [...(set?.dies ?? []).filter((id) => !g.options.some((d) => d.id === id)), e.target.value] })}
                    aria-label={several ? `Die for ${size(g.clr, settings)} CLR` : 'Die'}
                  >
                    {g.options.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <b>{g.die?.name ?? 'No match'}</b>
                )}
              </Row>
              {!g.die && (
                <button onClick={() => addDie(g.clr)}>
                  I have a {size(part.od, settings)} × {size(g.clr, settings)} CLR die
                </button>
              )}
            </Fragment>
          ))}
          {part.dies ? (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Bend</th>
                    {several && <th scope="col">CLR</th>}
                    <th scope="col">Mark at</th>
                    <th scope="col">Turn</th>
                    <th scope="col">Bend to</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.steps.map((s, i) => (
                    <tr key={i}>
                      <th scope="row">{i + 1}</th>
                      {several && <td>{size(s.clr, settings)}</td>}
                      <td>{length(s.mark, settings)}</td>
                      <td>{Math.abs(s.rotate) < 0.05 ? '-' : `${degrees(Math.abs(s.rotate))} ${s.rotate > 0 ? 'cw' : 'ccw'}`}</td>
                      <td>{degrees(s.bendTo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="note">Measured from end {plan.fromB ? 'B' : 'A'}. Turns are seen looking down the tube from that end.</p>
            </>
          ) : (
            <p className="note">There are no marks or angles until {several ? 'every bend has a die that matches' : 'a die matches'}. Change the radius in CAD, or add the die if you own it.</p>
          )}
        </section>
      )}

      <EndCard part={part} end="a" />
      <EndCard part={part} end="b" />

      <section>
        <h3>Material</h3>
        <Row label="Wall thickness" help={set?.wall === undefined ? undefined : 'Changed from the CAD model'}>
          <LengthInput
            label="Wall thickness"
            value={part.wall ?? 0}
            units={settings}
            digits={3}
            onChange={(w) => setTube(part.id, { wall: w > 0 && w < part.od / 2 ? w : undefined })}
          />
        </Row>
      </section>

      <section className="downloads">
        <h3>This part only</h3>
        <button onClick={() => void save()}>Sheet and templates (PDF)</button>
        {!welding && <button onClick={() => download(`${file} flat.dxf`, tubeDxf(part, settings), 'application/dxf')}>Whole tube, flat (DXF)</button>}
        <button onClick={() => download(`${file}.csv`, partCsv(part, settings), 'text/csv')}>Numbers (CSV)</button>
        <button className="quiet" onClick={() => setTube(part.id, { skip: true })}>
          Leave this tube out of the job
        </button>
      </section>
    </aside>
  )
}

const MODES: { value: EndMode; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'drawn', label: 'As drawn' },
  { value: 'cope', label: 'Notch' },
  { value: 'miter', label: 'Miter' },
  { value: 'square', label: 'Square' },
]

function EndCard({ part, end }: { part: Part; end: EndId }): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const derived = useApp((s) => s.derived)!
  const project = useApp((s) => s.project)!
  const setEnd = useApp((s) => s.setEnd)
  const hover = useApp((s) => s.hover)
  const e = part[end]
  const set = project.perTube[part.id]?.[end] ?? defaultTube()[end]
  const label = end.toUpperCase()
  const corner = e.contacts.filter((c) => c.mutual)

  const choose = (mode: EndMode): void => {
    // Start from whatever automatic had picked, so switching never empties the list.
    const now = set.targets.length ? set.targets : e.targets.length ? e.targets : e.contacts.map((c) => c.target)
    const targets = mode === 'miter' ? [(corner.find((c) => now.includes(c.target)) ?? corner[0])!.target] : mode === 'cope' ? now : set.targets
    setEnd(part.id, end, { mode, targets, offset: mode === 'square' && set.mode !== 'square' ? 0 : set.offset })
  }
  const toggle = (id: string, on: boolean): void =>
    setEnd(part.id, end, { targets: on ? [...set.targets, id] : set.targets.filter((t) => t !== id) })

  return (
    <section>
      <h3>
        End {label}
        {e.mode !== 'square' && <small>{e.mode === 'drawn' ? 'Notch from CAD' : 'Notch worked out here'}</small>}
      </h3>
      <Choice
        label={`End ${label}`}
        value={set.mode}
        onChange={choose}
        options={MODES.filter((m) => m.value !== 'drawn' || e.hasDrawn).map((m) => ({
          ...m,
          disabled: (m.value === 'cope' && !e.contacts.length) || (m.value === 'miter' && !corner.length),
          title:
            m.value === 'cope' && !e.contacts.length
              ? 'This end does not reach another tube'
              : m.value === 'miter' && !corner.length
                ? 'A miter needs another tube that ends here too'
                : undefined,
        }))}
      />
      {(set.mode === 'cope' || set.mode === 'miter') && (
        <ul className="targets">
          {(set.mode === 'miter' ? corner : e.contacts).map((c) => (
            <li key={c.target} onMouseEnter={() => hover(c.target)} onMouseLeave={() => hover(undefined)}>
              <label>
                <input
                  type={set.mode === 'miter' ? 'radio' : 'checkbox'}
                  name={`${part.id}${end}`}
                  checked={set.targets.includes(c.target)}
                  onChange={(x) => (set.mode === 'miter' ? setEnd(part.id, end, { targets: [c.target] }) : toggle(c.target, x.target.checked))}
                />
                {derived.parts.get(c.target)?.name}
                <span>
                  {degrees(c.angle)}
                  {c.offset > 0.25 && `, ${length(c.offset, settings)} off center`}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {set.mode === 'square' && (
        <Row label="Add length" help="Past the end drawn in CAD. Negative makes it shorter.">
          <LengthInput label="Add length" value={set.offset} units={settings} min={-1e4} onChange={(offset) => setEnd(part.id, end, { offset })} />
        </Row>
      )}
      {describeEnd({ project: '', settings, derived }, part, end).map((t) => (
        <p key={t}>{t}</p>
      ))}
      {e.mode !== 'square' && <Curve part={part} end={end} e={e} />}
      {e.joint && <Order joint={e.joint} part={part} />}
    </section>
  )
}

/** The tubes that end at one joint, in the order they are notched. */
function Order({ joint, part }: { joint: Joint; part: Part }): React.JSX.Element {
  const derived = useApp((s) => s.derived)!
  const setOrder = useApp((s) => s.setOrder)
  const lookAt = useApp((s) => s.lookAt)
  const looking = useApp((s) => s.joint === joint.id)
  const select = useApp((s) => s.select)
  const hover = useApp((s) => s.hover)
  const name = (id: string): string => derived.parts.get(id)!.name
  const move = (i: number, by: number): void => {
    const ends = [...joint.ends]
    ends.splice(i + by, 0, ...ends.splice(i, 1))
    setOrder(joint, ends)
  }
  const does = (e: Joint['ends'][number]): string => {
    const p = derived.parts.get(e.id)![e.end]
    if (p.mode === 'drawn') return 'As drawn in CAD'
    if (p.mode === 'miter') return `Mitered to ${name(p.targets[0]!)}`
    if (p.mode === 'cope') return `Notched to ${p.targets.map(name).join(', ')}`
    return p.receives.length ? 'Runs through' : 'Cut square'
  }
  return (
    <div className="order">
      <h4>Order at this joint</h4>
      <p className="note">Each tube is notched to the ones above it. Move a tube up to make it run through.</p>
      <ol>
        {joint.past.map((id) => (
          <li key={id} onMouseEnter={() => hover(id)} onMouseLeave={() => hover(undefined)}>
            <b />
            <button className="quiet" onClick={() => select(id)}>
              {name(id)}
            </button>
            <small>Carries on past the joint</small>
          </li>
        ))}
        {joint.ends.map((e, i) => (
          <li key={e.id + e.end} className={e.id === part.id ? 'this' : undefined} onMouseEnter={() => hover(e.id)} onMouseLeave={() => hover(undefined)}>
            <b>{i + 1}</b>
            <button className="quiet" onClick={() => select(e.id)}>
              {name(e.id)}
            </button>
            <small>{does(e)}</small>
            <span>
              <button aria-label={`Move ${name(e.id)} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                ↑
              </button>
              <button aria-label={`Move ${name(e.id)} down`} disabled={i === joint.ends.length - 1} onClick={() => move(i, 1)}>
                ↓
              </button>
            </span>
          </li>
        ))}
      </ol>
      <div className="order-actions">
        <button aria-pressed={looking} onClick={() => lookAt(looking ? undefined : joint.id)}>
          {looking ? 'Put it back together' : 'Pull this joint apart'}
        </button>
        {joint.ordered && (
          <button className="quiet" onClick={() => setOrder(joint)}>
            Use automatic order
          </button>
        )}
      </div>
    </div>
  )
}

/** The wrap template in miniature. */
function Curve({ part, end, e }: { part: Part; end: EndId; e: PartEnd }): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const pts = wrapCurve(part, end)
  const w = pts[pts.length - 1]![0]
  const depth = e.profile.max - e.profile.min
  const h = depth + w * 0.1
  const line = pts.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ')
  const name = `${safeName(part.name)} end ${end.toUpperCase()} wrap.dxf`
  return (
    <figure className="curve">
      <svg viewBox={`0 ${-w * 0.02} ${w} ${h + w * 0.02}`} role="img" aria-label={`Notch shape, ${length(depth, settings)} deep`}>
        <polygon points={`0,${h} ${line} ${w},${h}`} />
        <polyline points={line} vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption>
        {length(depth, settings)} deep, {length(w, settings)} around
        <button className="quiet" onClick={() => download(name, wrapDxf(part, end, settings), 'application/dxf')}>
          Wrap (DXF)
        </button>
      </figcaption>
    </figure>
  )
}
