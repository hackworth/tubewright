import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { inchName, parseLength, toUnit, type Units } from '../core/format'

/** A length box. Takes `1 3/4`, `44mm` and so on, and puts the old value back if it cannot read what was typed. */
export function LengthInput(p: {
  value: number
  units: Units
  onChange: (mm: number) => void
  min?: number
  label?: string
  digits?: number
}): React.JSX.Element {
  const show = (mm: number): string => {
    // A box shows what is really set, so only a true sixteenth is written as a fraction.
    if (p.units.units === 'in' && !p.units.decimals && p.digits === undefined) return inchName(mm / 25.4)
    return String(Number(toUnit(mm, p.units).toFixed(p.units.units === 'mm' ? 2 : (p.digits ?? 3))))
  }
  const text = show(p.value)
  const [draft, setDraft] = useState(text)
  useEffect(() => setDraft(text), [text])
  const commit = (): void => {
    if (draft === text) return
    const mm = parseLength(draft, p.units)
    if (mm === undefined || mm < (p.min ?? 0)) setDraft(text)
    else p.onChange(mm)
  }
  return (
    <span className="field">
      <input
        value={draft}
        inputMode="text"
        aria-label={p.label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      <i>{p.units.units}</i>
    </span>
  )
}

export function NumberInput(p: {
  value: number
  onChange: (v: number) => void
  suffix?: string
  min?: number
  max?: number
  label?: string
  digits?: number
}): React.JSX.Element {
  const text = String(Number(p.value.toFixed(p.digits ?? 2)))
  const [draft, setDraft] = useState(text)
  useEffect(() => setDraft(text), [text])
  const commit = (): void => {
    if (draft === text) return
    const v = Number(draft)
    if (!draft.trim() || !Number.isFinite(v)) setDraft(text)
    else p.onChange(Math.min(p.max ?? Infinity, Math.max(p.min ?? 0, v)))
  }
  return (
    <span className="field">
      <input
        value={draft}
        inputMode="decimal"
        aria-label={p.label}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === 'Enter' && commit()}
      />
      {p.suffix && <i>{p.suffix}</i>}
    </span>
  )
}

export function TextInput(p: { value: string; onChange: (v: string) => void; label?: string; className?: string }): React.JSX.Element {
  const [draft, setDraft] = useState(p.value)
  useEffect(() => setDraft(p.value), [p.value])
  const commit = (): void => {
    const v = draft.trim()
    if (v && v !== p.value) p.onChange(v)
    else setDraft(p.value)
  }
  return (
    <input
      className={p.className}
      value={draft}
      aria-label={p.label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export function Choice<T extends string>(p: {
  value: T
  options: { value: T; label: string; disabled?: boolean; title?: string }[]
  onChange: (v: T) => void
  label: string
}): React.JSX.Element {
  const name = useId()
  return (
    <div className="choice" role="radiogroup" aria-label={p.label}>
      {p.options.map((o) => (
        <label key={o.value} title={o.title} className={o.disabled ? 'off' : undefined}>
          <input type="radio" name={name} checked={p.value === o.value} disabled={o.disabled} onChange={() => p.onChange(o.value)} />
          <span>{o.label}</span>
        </label>
      ))}
    </div>
  )
}

export function Row(p: { label: ReactNode; help?: string; children: ReactNode }): React.JSX.Element {
  return (
    <div className="row">
      <div>
        <span>{p.label}</span>
        {p.help && <small>{p.help}</small>}
      </div>
      <div>{p.children}</div>
    </div>
  )
}

export function Dialog(p: { title: string; onClose: () => void; wide?: boolean; actions?: ReactNode; children: ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    if (!d.open) d.showModal()
  }, [])
  return (
    <dialog
      ref={ref}
      className={p.wide ? 'wide' : undefined}
      onClose={p.onClose}
      onMouseDown={(e) => e.target === ref.current && ref.current.close()}
      aria-label={p.title}
    >
      <div className="dialog">
        <header>
          <h2>{p.title}</h2>
          <button className="quiet" onClick={() => ref.current?.close()}>
            Close
          </button>
        </header>
        <div className="dialog-body">{p.children}</div>
        {p.actions && <footer>{p.actions}</footer>}
      </div>
    </dialog>
  )
}

