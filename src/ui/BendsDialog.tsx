import { useState } from 'react'
import { degrees, length, size, wallSize } from '../core/format'
import { newId } from '../core/tooling'
import { type BoughtBend, standardBends } from '../core/weld'
import { Dialog, LengthInput, NumberInput, Row } from './inputs'
import { useApp } from './store'

const inch = 25.4

/** The ready-made bends someone can get hold of. Tubes welded up from pieces can only use these. */
export function BendsDialog(): React.JSX.Element {
  const tooling = useApp((s) => s.tooling)
  const units = useApp((s) => s.settings)
  const setTooling = useApp((s) => s.setTooling)
  const show = useApp((s) => s.show)
  const tubes = useApp((s) => s.project?.tubes)
  const bent = (tubes ?? []).filter((t) => t.path.bends.length)
  const first = bent[0]
  const [draft, setDraft] = useState<Omit<BoughtBend, 'id'>>({
    od: first?.od ?? 1.75 * inch,
    wall: first?.wall ?? 0.065 * inch,
    clr: first?.path.bends[0]?.clr ?? 3 * inch,
    angle: 180,
    legs: [6 * inch, 6 * inch],
  })
  const bends = tooling.bends ?? standardBends()
  const save = (next: BoughtBend[] | undefined): void => setTooling({ ...tooling, bends: next })
  const sorted = [...bends].sort((a, b) => a.od - b.od || a.clr - b.clr || b.angle - a.angle || a.wall - b.wall)
  const inJob = (b: BoughtBend): boolean => bent.some((t) => Math.abs(t.od - b.od) < 0.3)
  const here = sorted.filter(inJob)
  const rest = sorted.filter((b) => !inJob(b))
  const same = bends.some((b) => (['od', 'wall', 'clr', 'angle'] as const).every((k) => Math.abs(b[k] - draft[k]) < 0.1) && b.legs.every((l, i) => Math.abs(l - draft.legs[i]!) < 0.1))
  const list = (items: BoughtBend[]): React.JSX.Element => (
    <ul className="dies">
      {items.map((b) => (
        <li key={b.id} className="bought">
          <b>
            {size(b.od, units)} × {size(b.clr, units)} CLR
          </b>
          <span>{degrees(b.angle)}</span>
          <span>{wallSize(b.wall, units)} wall</span>
          <span>{b.legs[0] === b.legs[1] ? `${length(b.legs[0], units)} legs` : `${length(b.legs[0], units)} and ${length(b.legs[1], units)} legs`}</span>
          <button className="quiet" aria-label={`Remove ${size(b.od, units)} × ${size(b.clr, units)} CLR, ${degrees(b.angle)}`} onClick={() => save(bends.filter((x) => x.id !== b.id))}>
            Remove
          </button>
        </li>
      ))}
    </ul>
  )
  return (
    <Dialog title="Bends you can buy" wide onClose={() => show()}>
      <p className="note">
        A tube can only be welded up from bends on this list with its size and centerline radius. The list starts with the 16 gauge U-bends that JMD Tubes sells,
        with legs of about 6 inches. Leg lengths vary by seller, so check yours.
      </p>
      <div className="picker">
        <h3>Add a bend</h3>
        <div className="bend-form">
          <Row label="Tube size">
            <LengthInput label="Tube size" value={draft.od} units={units} min={1} onChange={(od) => setDraft({ ...draft, od })} />
          </Row>
          <Row label="Wall">
            <LengthInput label="Wall" value={draft.wall} units={units} digits={3} min={0.1} onChange={(wall) => setDraft({ ...draft, wall })} />
          </Row>
          <Row label="Centerline radius (CLR)">
            <LengthInput label="Centerline radius" value={draft.clr} units={units} min={1} onChange={(clr) => setDraft({ ...draft, clr })} />
          </Row>
          <Row label="Angle">
            <NumberInput label="Angle" value={draft.angle} suffix="°" min={5} max={180} onChange={(angle) => setDraft({ ...draft, angle })} />
          </Row>
          <Row label="One leg">
            <LengthInput label="One leg" value={draft.legs[0]} units={units} onChange={(l) => setDraft({ ...draft, legs: [l, draft.legs[1]] })} />
          </Row>
          <Row label="Other leg">
            <LengthInput label="Other leg" value={draft.legs[1]} units={units} onChange={(l) => setDraft({ ...draft, legs: [draft.legs[0], l] })} />
          </Row>
        </div>
        <p className="note">Legs are the straight ends, measured from where the bend starts. The CLR has to be more than half the tube size.</p>
        <button disabled={same || draft.clr <= draft.od / 2} onClick={() => save([...bends, { ...draft, id: newId() }])}>
          {same ? 'Already on the list' : `Add ${size(draft.od, units)} × ${size(draft.clr, units)} CLR, ${degrees(draft.angle)}`}
        </button>
      </div>
      {here.length > 0 && (
        <>
          <h3>Sizes in this job</h3>
          {list(here)}
        </>
      )}
      {rest.length > 0 && (
        <details open={!here.length}>
          <summary>{here.length ? `Other sizes (${rest.length})` : `All sizes (${rest.length})`}</summary>
          {list(rest)}
        </details>
      )}
      {tooling.bends && (
        <button className="quiet" onClick={() => save(undefined)}>
          Put the standard list back
        </button>
      )}
    </Dialog>
  )
}
