export interface Piece {
  label: string
  length: number
}
export interface Bar {
  pieces: Piece[]
  used: number
}

/** Fit pieces on to stock lengths, longest first, each on to the fullest bar that still has room for it. */
export function nest(pieces: Piece[], stock: number, kerf: number): { bars: Bar[]; tooLong: Piece[] } {
  const bars: Bar[] = []
  const tooLong: Piece[] = []
  for (const p of [...pieces].sort((a, b) => b.length - a.length)) {
    if (p.length > stock) {
      tooLong.push(p)
      continue
    }
    let best: Bar | undefined
    for (const b of bars) if (b.used + kerf + p.length <= stock && (!best || b.used > best.used)) best = b
    if (best) {
      best.pieces.push(p)
      best.used += kerf + p.length
    } else bars.push({ pieces: [p], used: p.length })
  }
  return { bars, tooLong }
}
