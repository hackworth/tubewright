import { useMemo, useState } from 'react'
import { dieName, LIBRARY, makeDie, type Model, radiusLabel, type Size } from '../core/library'
import { type Units, size as sizeText } from '../core/format'
import { type Bender, type Die, fits, newId, plainDie } from '../core/tooling'
import { LengthInput } from './inputs'
import { useApp } from './store'

const MAKERS = [...new Set(LIBRARY.map((m) => m.maker))]
const key = (s: Size, d: number[]): string => `${s.label}|${d[0]}|${d[1]}`
/** Close, not exact, so a die already in the rack is recognised after a round trip through a file. */
const owned = (dies: Die[], s: Size, d: number[]): boolean =>
  dies.some((x) => Math.abs(x.od - s.od) < 0.05 && Math.abs(x.clr - d[0]!) < 0.05 && x.maxAngle === d[1])

/** Tick the dies you own from a maker's list. With `bender` given, adds to that rack instead of making a new one. */
export function DiePicker(p: {
  model?: string
  have: Die[]
  onAdd: (model: Model, dies: Die[]) => void
  onCancel: () => void
}): React.JSX.Element {
  const derived = useApp((s) => s.derived)
  const [id, setId] = useState(p.model ?? '')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const model = LIBRARY.find((m) => m.id === id)

  const groups = useMemo(() => {
    if (!model) return []
    const job = [...(derived?.parts.values() ?? [])].filter((x) => !x.skipped).map((x) => x.od)
    const inJob = (s: Size): boolean => job.some((od) => fits({ od: s.od } as Die, od))
    const rest = model.sizes.filter((s) => !inJob(s))
    const metric = (s: Size): boolean => s.label.includes('mm')
    return [
      { title: 'Sizes in this job', sizes: model.sizes.filter(inJob) },
      { title: 'Tube', sizes: rest.filter((s) => !s.pipe && !metric(s)) },
      { title: 'Pipe', sizes: rest.filter((s) => s.pipe && !metric(s)) },
      { title: 'Metric', sizes: rest.filter(metric) },
    ].filter((g) => g.sizes.length)
  }, [model, derived])

  const toggle = (k: string): void =>
    setPicked((old) => {
      const next = new Set(old)
      if (!next.delete(k)) next.add(k)
      return next
    })
  const add = (): void => {
    if (!model) return
    p.onAdd(model, model.sizes.flatMap((s) => s.dies.filter((d) => picked.has(key(s, d))).map((d) => makeDie(model.id, s, d))))
  }

  return (
    <section className="picker" aria-label="Choose from known benders">
      <div className="picker-top">
        {p.model ? (
          <h3>
            Dies for the {model?.maker} {model?.name}
          </h3>
        ) : (
          <label>
            Which bender do you have?{' '}
            <select
              value={id}
              onChange={(e) => {
                setId(e.target.value)
                setPicked(new Set())
              }}
            >
              <option value="" disabled>
                Choose one
              </option>
              {MAKERS.map((maker) => (
                <optgroup key={maker} label={maker}>
                  {LIBRARY.filter((m) => m.maker === maker).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.maker} {m.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
      </div>
      {model && (
        <>
          <p>Tick the dies you own. Each one is listed by centerline radius (CLR).</p>
          <div className="picker-list">
            {groups.map((g) => (
              <div key={g.title}>
                <h4>{g.title}</h4>
                {g.sizes.map((s) => (
                  <div key={s.label} className="picker-size" role="group" aria-label={`${s.label} dies`}>
                    <b>{s.label.replace('mm', ' mm')}</b>
                    <div>
                      {s.dies.map((d) => {
                        const k = key(s, d)
                        const got = owned(p.have, s, d)
                        return (
                          <label key={k} className="tick" title={dieName(s, d)}>
                            <input type="checkbox" aria-label={dieName(s, d)} checked={got || picked.has(k)} disabled={got} onChange={() => toggle(k)} />
                            <span>
                              {radiusLabel(s, d[0]!)}
                              {d[1]! < 180 && <small> {d[1]}°</small>}
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
          <p className="note">
            {model.note} Sizes, angles and wall limits are from{' '}
            <a href={model.source} target="_blank" rel="noreferrer">
              the maker's list
            </a>
            , read in December 2026.
          </p>
        </>
      )}
      <div className="picker-actions">
        <button className="primary" disabled={!model || !picked.size} onClick={add}>
          {p.model ? 'Add' : 'Add bender with'} {picked.size} {picked.size === 1 ? 'die' : 'dies'}
        </button>
        <button onClick={p.onCancel}>Cancel</button>
      </div>
    </section>
  )
}

// What most rotary-draw benders in a small shop use. Inches.
const COMMON: [od: number, clr: number[]][] = [
  [0.5, [2, 2.5, 3, 3.5]],
  [0.625, [2, 2.5, 3, 3.5]],
  [0.75, [2.25, 2.5, 3, 3.5, 4.5]],
  [0.875, [3, 3.5, 4, 4.5]],
  [1, [3, 3.5, 4, 4.5, 6]],
  [1.125, [3.5, 4, 4.5, 6]],
  [1.25, [3.5, 4, 4.5, 5, 5.5, 6]],
  [1.375, [4.5, 5, 5.5, 6]],
  [1.5, [4.5, 5, 5.5, 6, 6.5, 7]],
  [1.625, [4.5, 5.5, 6, 6.5, 7]],
  [1.75, [4.5, 5.5, 6, 6.5, 7, 7.5]],
  [1.875, [6, 6.5, 7, 7.5]],
  [2, [6, 6.5, 7, 7.5, 8]],
]
const pair = (od: number, clr: number): string => `${od.toFixed(3)}|${clr.toFixed(3)}`

/** The same tick list for a make that is not in the library: common sizes, and a box for anything else. */
export function OtherBender(p: { units: Units; onAdd: (b: Bender) => void; onCancel: () => void }): React.JSX.Element {
  const [name, setName] = useState('')
  const [rows, setRows] = useState(COMMON)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [od, setOd] = useState(1.75 * 25.4)
  const [clr, setClr] = useState(6 * 25.4)

  const toggle = (k: string): void =>
    setPicked((old) => {
      const next = new Set(old)
      if (!next.delete(k)) next.add(k)
      return next
    })
  const addSize = (): void => {
    const [o, c] = [od / 25.4, clr / 25.4]
    const at = rows.find((r) => pair(r[0], 0) === pair(o, 0))
    if (!at) setRows([...rows, [o, [c]] as [number, number[]]].sort((a, b) => a[0] - b[0]))
    else if (!at[1].some((x) => pair(o, x) === pair(o, c))) setRows(rows.map((r) => (r === at ? [r[0], [...r[1], c].sort((a, b) => a - b)] : r)))
    setPicked(new Set(picked).add(pair(o, c)))
  }
  const add = (): void => {
    const dies = rows.flatMap(([o, radii]) => radii.filter((c) => picked.has(pair(o, c))).map((c) => plainDie(o, c)))
    p.onAdd({ id: newId(), name: name.trim() || 'My bender', maxOd: Math.max(...dies.map((d) => d.od)), dies })
  }

  return (
    <section className="picker" aria-label="Add another make">
      <div className="picker-top">
        <label>
          What is your bender called? <input value={name} autoFocus placeholder="Make and model" onChange={(e) => setName(e.target.value)} />
        </label>
      </div>
      <p>Tick the dies you own. Each one is listed by centerline radius (CLR).</p>
      <div className="picker-list">
        <h4>Common sizes</h4>
        {rows.map(([o, radii]) => (
          <div key={o} className="picker-size" role="group" aria-label={`${sizeText(o * 25.4, p.units)} dies`}>
            <b>{sizeText(o * 25.4, p.units)}</b>
            <div>
              {radii.map((c) => (
                <label key={c} className="tick">
                  <input
                    type="checkbox"
                    aria-label={`${sizeText(o * 25.4, p.units)} × ${sizeText(c * 25.4, p.units)} CLR`}
                    checked={picked.has(pair(o, c))}
                    onChange={() => toggle(pair(o, c))}
                  />
                  <span>{sizeText(c * 25.4, p.units)}</span>
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="picker-other">
        <b>Not listed?</b>
        <label>
          Tube <LengthInput label="Tube size" value={od} units={p.units} min={5} onChange={setOd} />
        </label>
        <label>
          CLR <LengthInput label="Centerline radius" value={clr} units={p.units} min={5} onChange={setClr} />
        </label>
        <button onClick={addSize}>Add this size</button>
      </div>
      <p className="note">
        Every die starts out good for 180° with estimated clamp and tail lengths. Once the bender is added, click a die to put in
        its real numbers.
      </p>
      <div className="picker-actions">
        <button className="primary" disabled={!picked.size} onClick={add}>
          Add bender with {picked.size} {picked.size === 1 ? 'die' : 'dies'}
        </button>
        <button onClick={p.onCancel}>Cancel</button>
      </div>
    </section>
  )
}
