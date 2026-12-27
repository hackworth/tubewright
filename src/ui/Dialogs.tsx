import { useMemo, useState } from 'react'
import { length, size, type Units } from '../core/format'
import { LIBRARY, makeBender } from '../core/library'
import { activeBender, type Bender, type Die, type Guess, newId, stretchFromTest, type Tooling } from '../core/tooling'
import { cutListCsv } from '../out/csv'
import { bundle, safeName } from '../out/bundle'
import { toPdf, toSvg } from '../out/drawing'
import { packet, type Section } from '../out/sheets'
import { DiePicker, OtherBender } from './DiePicker'
import { Choice, Dialog, LengthInput, NumberInput, Row, TextInput } from './inputs'
import { download, projectFile, useApp } from './store'

// ---- bender and dies -------------------------------------------------------------------------------------------------

export function ToolingDialog(): React.JSX.Element {
  const tooling = useApp((s) => s.tooling)
  const units = useApp((s) => s.settings)
  const setTooling = useApp((s) => s.setTooling)
  const show = useApp((s) => s.show)
  const [open, setOpen] = useState(useApp.getState().editDie)
  const [error, setError] = useState<string>()
  const [picking, setPicking] = useState<'bender' | 'dies' | 'other'>()
  const bender = activeBender(tooling)
  const model = LIBRARY.find((m) => m.id === bender?.model)

  const change = (b: Bender): void => setTooling({ ...tooling, benders: tooling.benders.map((x) => (x.id === b.id ? b : x)) })
  const setDie = (d: Die): void => bender && change({ ...bender, dies: bender.dies.map((x) => (x.id === d.id ? d : x)) })
  const addDie = (from?: Die): void => {
    if (!bender) return
    const od = from?.od ?? 1.75 * 25.4
    const base: Die = from ?? { id: '', name: '', od, clr: 6 * 25.4, maxAngle: 180, grip: 2 * od, tail: 3 * od, markOffset: 0, stretch: 0, spring: [], tested: false }
    const die = { ...base, id: newId(), name: from ? `${from.name} copy` : 'New die', spring: [...base.spring] }
    change({ ...bender, dies: [...bender.dies, die] })
    setOpen(die.id)
  }
  const addBender = (b: Bender): void => {
    setTooling({ ...tooling, benders: [...tooling.benders, b], activeId: b.id })
    setPicking(undefined)
    setOpen(undefined)
  }
  const load = async (f: File): Promise<void> => {
    try {
      const t = JSON.parse(await f.text()) as Tooling
      const ok = Array.isArray(t.benders) && t.benders.every((b) => Array.isArray(b.dies) && b.dies.every((d) => d.od > 0 && d.clr > 0 && Array.isArray(d.spring)))
      const bends = t.bends === undefined || (Array.isArray(t.bends) && t.bends.every((b) => b.od > 0 && b.clr > 0 && b.wall > 0 && b.angle > 0 && Array.isArray(b.legs) && b.legs.length === 2))
      if (!ok || !bends || !t.benders.length) throw new Error()
      // A file from before there were bought bends says nothing about them.
      setTooling({ bends: tooling.bends, ...t })
      setError(undefined)
    } catch {
      setError('That is not a Tubewright tooling file.')
    }
  }

  return (
    <Dialog
      title="Bender and dies"
      wide
      onClose={() => show()}
      actions={
        <>
          <button onClick={() => download('tooling.json', JSON.stringify(tooling, null, 2), 'application/json')}>Save tooling to a file</button>
          <label className="button">
            Load tooling
            <input type="file" accept=".json" hidden onChange={(e) => e.target.files?.[0] && void load(e.target.files[0])} />
          </label>
          {error && <span className="fail">{error}</span>}
        </>
      }
    >
      {!picking && (
        <div className="bender">
          <label>
            Bender
            <select value={bender?.id ?? ''} onChange={(e) => setTooling({ ...tooling, activeId: e.target.value })}>
              {tooling.benders.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
          {bender && (
            <>
              <label>
                Name
                <TextInput value={bender.name} onChange={(name) => change({ ...bender, name })} />
              </label>
              <label>
                Largest tube
                <LengthInput value={bender.maxOd} units={units} min={1} onChange={(maxOd) => change({ ...bender, maxOd })} />
              </label>
            </>
          )}
          <button onClick={() => setPicking('bender')}>Add a JD2, Rogue Fab or Pro-Tools bender</button>
          <button onClick={() => setPicking('other')}>Add another make</button>
          {bender && tooling.benders.length > 1 && (
            <button
              className="quiet"
              onClick={() => {
                const benders = tooling.benders.filter((b) => b.id !== bender.id)
                setTooling({ ...tooling, benders, activeId: benders[0]!.id })
              }}
            >
              Remove {bender.name}
            </button>
          )}
        </div>
      )}

      {picking === 'other' && <OtherBender units={units} onAdd={addBender} onCancel={() => setPicking(undefined)} />}
      {(picking === 'bender' || picking === 'dies') && (
        <DiePicker
          key={picking}
          model={picking === 'dies' ? bender?.model : undefined}
          have={picking === 'dies' ? (bender?.dies ?? []) : []}
          onCancel={() => setPicking(undefined)}
          onAdd={(model, dies) => {
            if (picking === 'dies' && bender) change({ ...bender, dies: [...bender.dies, ...dies] })
            else addBender(makeBender(model, dies))
            setPicking(undefined)
          }}
        />
      )}

      {bender && !picking && (
        <>
          <ul className="dies">
            {[...bender.dies]
              .sort((a, b) => a.od - b.od || a.clr - b.clr)
              .map((d) => (
                <li key={d.id} className={open === d.id ? 'open' : undefined}>
                  <button className="die" aria-expanded={open === d.id} onClick={() => setOpen(open === d.id ? undefined : d.id)}>
                    <b>{d.name}</b>
                    <span>{size(d.od, units)} tube</span>
                    <span>{size(d.clr, units)} CLR</span>
                    <span>to {d.maxAngle}°</span>
                    <em className={d.tested ? 'ok' : 'muted'}>{d.tested ? 'Tested' : 'Not tested'}</em>
                  </button>
                  {open === d.id && (
                    <DieForm
                      die={d}
                      units={units}
                      onChange={setDie}
                      onCopy={() => addDie(d)}
                      onRemove={() => change({ ...bender, dies: bender.dies.filter((x) => x.id !== d.id) })}
                    />
                  )}
                </li>
              ))}
          </ul>
          <div className="picker-actions">
            {model && <button onClick={() => setPicking('dies')}>Add dies from the {model.name} list</button>}
            <button onClick={() => addDie()}>{model ? 'Add a custom die' : 'Add die'}</button>
          </div>
          <p className="note">
            {model?.note ??
              (bender.id === 'start'
                ? 'This example uses common die sizes with estimated clamp lengths. Add your own bender above.'
                : 'Clamp and tail lengths are estimates until you change them.')} Put in your own numbers, or
            make one test bend per die and let the calculator work out stretch and springback.
          </p>
        </>
      )}
    </Dialog>
  )
}

function DieForm(p: { die: Die; units: Units; onChange: (d: Die) => void; onCopy: () => void; onRemove: () => void }): React.JSX.Element {
  const { die, units } = p
  // A number someone has typed in is no longer our estimate.
  const set = (c: Partial<Die>): void => {
    const estimated = c.tested ? [] : die.estimated?.filter((k) => !(k in c))
    p.onChange({ ...die, ...c, ...(estimated ? { estimated } : {}) })
  }
  const guess = (k: Guess, help: string): string => (die.estimated?.includes(k) ? `${help}. ${k === 'markOffset' ? 'Not set yet' : 'Estimated'}, so measure yours.` : `${help}.`)
  return (
    <div className="die-form">
      <div>
        <Row label="Name">
          <TextInput value={die.name} label="Name" onChange={(name) => set({ name })} />
        </Row>
        <Row label="Tube size" help="Outside diameter">
          <LengthInput label="Tube size" value={die.od} units={units} min={1} onChange={(od) => set({ od })} />
        </Row>
        <Row label="Centerline radius (CLR)">
          <LengthInput label="Centerline radius" value={die.clr} units={units} min={1} onChange={(clr) => set({ clr })} />
        </Row>
        <Row label="Largest bend">
          <NumberInput label="Largest bend" value={die.maxAngle} suffix="°" min={1} max={360} onChange={(maxAngle) => set({ maxAngle })} />
        </Row>
        <Row label="Clamp length" help={guess('grip', 'Straight needed ahead of a bend, and between bends')}>
          <LengthInput label="Clamp length" value={die.grip} units={units} onChange={(grip) => set({ grip })} />
        </Row>
        <Row label="Tail length" help={guess('tail', 'Straight needed behind the last bend for the follow bar')}>
          <LengthInput label="Tail length" value={die.tail} units={units} onChange={(tail) => set({ tail })} />
        </Row>
        <Row label="Mark offset" help={guess('markOffset', 'From the start of the bend to where your mark goes. Positive is toward the tail')}>
          <LengthInput label="Mark offset" value={die.markOffset} units={units} min={-1e3} onChange={(markOffset) => set({ markOffset })} />
        </Row>
        <Row label="Thinnest wall" help="In mild steel without a mandrel. 0 if you do not know.">
          <LengthInput label="Thinnest wall" value={die.wallMin ?? 0} units={units} digits={3} onChange={(v) => set({ wallMin: v || undefined })} />
        </Row>
        <Row label="Thickest wall" help="0 for no limit">
          <LengthInput label="Thickest wall" value={die.wallMax ?? 0} units={units} digits={3} onChange={(v) => set({ wallMax: v || undefined })} />
        </Row>
        <Row label="Stretch" help="How much the tube grows through a bend">
          <NumberInput label="Stretch" value={die.stretch} suffix="%" min={-20} max={40} onChange={(stretch) => set({ stretch })} />
        </Row>
      </div>
      <TestBend die={die} units={units} set={set} />
      <div className="die-actions">
        <label>
          <input type="checkbox" checked={die.tested} onChange={(e) => set({ tested: e.target.checked })} /> These numbers come from a real test bend
        </label>
        <button onClick={p.onCopy}>Copy for another material</button>
        <button className="quiet" onClick={p.onRemove}>
          Remove die
        </button>
      </div>
    </div>
  )
}

function TestBend({ die, units, set }: { die: Die; units: Units; set: (c: Partial<Die>) => void }): React.JSX.Element {
  const [cut, setCut] = useState(24 * 25.4)
  const [a, setA] = useState(0)
  const [b, setB] = useState(0)
  const [dial, setDial] = useState(90)
  const [got, setGot] = useState(90)
  const stretch = a > 0 && b > 0 ? stretchFromTest({ cut, legA: a, legB: b, angle: got, od: die.od, clr: die.clr }) : undefined
  const odd = stretch !== undefined && (stretch < -5 || stretch > 25)
  const points = [...die.spring].sort((x, y) => x.set - y.set)
  return (
    <div className="test-bend">
      <h4>Work it out from a test bend</h4>
      <p className="note">Cut a piece to a known length and bend it once. Measure each leg along the back of the tube, from its end to where the two backs would meet.</p>
      <Row label="Cut length">
        <LengthInput label="Cut length" value={cut} units={units} min={1} onChange={setCut} />
      </Row>
      <Row label="Bender read">
        <NumberInput label="Bender read" value={dial} suffix="°" min={1} max={200} onChange={setDial} />
      </Row>
      <Row label="Tube came out at">
        <NumberInput label="Tube came out at" value={got} suffix="°" min={1} max={200} onChange={setGot} />
      </Row>
      <Row label="First leg">
        <LengthInput label="First leg" value={a} units={units} onChange={setA} />
      </Row>
      <Row label="Second leg">
        <LengthInput label="Second leg" value={b} units={units} onChange={setB} />
      </Row>
      {stretch !== undefined && (
        <p className={odd ? 'warn' : undefined}>
          Stretch works out at {stretch.toFixed(1)}%.{odd && ' That is outside the usual range, so check the measurements and the CLR.'}
        </p>
      )}
      <button
        disabled={dial < got}
        title={dial < got ? 'A tube cannot come out bent further than the bender went' : undefined}
        onClick={() =>
          set({
            spring: [...die.spring.filter((x) => Math.abs(x.got - got) > 0.05), { set: dial, got }],
            ...(stretch !== undefined && !odd ? { stretch: Number(stretch.toFixed(2)) } : {}),
            tested: true,
          })
        }
      >
        Use this test
      </button>
      {points.length > 0 && (
        <ul className="springs">
          {points.map((x) => (
            <li key={`${x.set}-${x.got}`}>
              Bend to {x.set}° for {x.got}°
              <button className="quiet" onClick={() => set({ spring: die.spring.filter((y) => y !== x) })}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// ---- export ----------------------------------------------------------------------------------------------------------

const SECTIONS: { id: Section; label: string }[] = [
  { id: 'cutlist', label: 'Cut list' },
  { id: 'bends', label: 'Part sheets' },
  { id: 'templates', label: 'Notch templates' },
]

export function ExportDialog(): React.JSX.Element {
  const project = useApp((s) => s.project)!
  const derived = useApp((s) => s.derived)!
  const settings = useApp((s) => s.settings)
  const setSettings = useApp((s) => s.setSettings)
  const show = useApp((s) => s.show)
  const [sections, setSections] = useState<Section[]>(['cutlist', 'bends', 'templates'])
  const [working, setWorking] = useState(false)
  const ctx = useMemo(() => ({ project: project.name, settings, derived }), [project.name, settings, derived])
  const pages = useMemo(() => packet(ctx, derived.groups, sections), [ctx, derived, sections])
  const failing = [...derived.parts.values()].filter((p) => !p.skipped && p.checks.some((c) => c.level === 'fail'))
  const file = safeName(project.name)
  const run = async (f: () => Promise<void>): Promise<void> => {
    setWorking(true)
    try {
      await f()
    } finally {
      setWorking(false)
    }
  }
  return (
    <Dialog
      title="Print and export"
      wide
      onClose={() => show()}
      actions={
        <>
          <button
            className="primary"
            disabled={working || !pages.length}
            onClick={() => void run(async () => download(`${file}.pdf`, await toPdf(pages, project.name), 'application/pdf'))}
          >
            Download PDF
          </button>
          <button disabled={working} onClick={() => void run(async () => download(`${file}.zip`, await bundle(ctx), 'application/zip'))}>
            Download everything (ZIP)
          </button>
          <button onClick={() => download(`${file} cut list.csv`, cutListCsv(derived, settings), 'text/csv')}>Cut list (CSV)</button>
          <button onClick={() => download(`${file}.tubewright.json`, projectFile(), 'application/json')}>Save project</button>
        </>
      }
    >
      {failing.length > 0 && (
        <p className="banner">
          {failing.map((p) => p.name).join(', ')} cannot be made {settings.method === 'weld' ? 'from the bends on your list' : 'with this bender'} as {failing.length === 1 ? 'it is' : 'they are'}. Check
          before you cut.
        </p>
      )}
      <div className="export-bar">
        {SECTIONS.map((x) => (x.id === 'templates' && settings.method === 'weld' ? { ...x, label: 'True-size templates' } : x)).map((s) => (
          <label key={s.id}>
            <input
              type="checkbox"
              checked={sections.includes(s.id)}
              onChange={(e) => setSections(e.target.checked ? [...sections, s.id] : sections.filter((x) => x !== s.id))}
            />
            {s.label}
          </label>
        ))}
        <Choice
          label="Paper"
          value={settings.paper}
          onChange={(paper) => setSettings({ paper })}
          options={[
            { value: 'letter', label: 'Letter' },
            { value: 'a4', label: 'A4' },
          ]}
        />
        <span className="muted">
          {pages.length} {pages.length === 1 ? 'page' : 'pages'}
        </span>
      </div>
      <p className="note">
        Print at 100%, or “Actual size”. The ZIP has this PDF plus {settings.method === 'weld' ? 'a DXF of every bend layout' : 'a flat DXF of every tube'}, a DXF wrap for every notch, and the numbers as CSV.
      </p>
      <div className="pages">
        {pages.slice(0, 60).map((p, i) => (
          <img key={i} alt={`Page ${i + 1}: ${p.title}`} loading="lazy" style={{ aspectRatio: `${p.width} / ${p.height}` }} src={`data:image/svg+xml,${encodeURIComponent(toSvg(p))}`} />
        ))}
      </div>
      {pages.length > 60 && <p className="note">The first 60 pages are shown. The PDF has all {pages.length}.</p>}
    </Dialog>
  )
}

// ---- settings --------------------------------------------------------------------------------------------------------

export function SettingsDialog(): React.JSX.Element {
  const settings = useApp((s) => s.settings)
  const set = useApp((s) => s.setSettings)
  const show = useApp((s) => s.show)
  return (
    <Dialog title="Settings" onClose={() => show()}>
      <Row label="Units">
        <Choice
          label="Units"
          value={settings.units}
          onChange={(units) => set({ units, autoUnits: false })}
          options={[
            { value: 'in', label: 'Inches' },
            { value: 'mm', label: 'Millimeters' },
          ]}
        />
      </Row>
      {settings.units === 'in' && (
        <Row label="Show inches as" help={`${length(314.325, settings)} for example. Templates and DXF files are always exact.`}>
          <Choice
            label="Show inches as"
            value={settings.decimals ? 'd' : 'f'}
            onChange={(v) => set({ decimals: v === 'd' })}
            options={[
              { value: 'f', label: 'Fractions' },
              { value: 'd', label: 'Decimals' },
            ]}
          />
        </Row>
      )}
      <Row label="Template paper thickness" help="Wraps are drawn slightly long to allow for it. 0.1 mm suits office paper.">
        <LengthInput label="Template paper thickness" value={settings.paperThickness} units={settings} onChange={(paperThickness) => set({ paperThickness: Math.min(3, paperThickness) })} />
      </Row>
    </Dialog>
  )
}
