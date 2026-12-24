import { useMemo, useState } from 'react'
import { dieName, LIBRARY, makeDie, type Model, radiusLabel, type Size } from '../core/library'
import { type Die, fits } from '../core/tooling'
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
