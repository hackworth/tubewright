import { readFileSync } from 'node:fs'
import { importStep } from '../src/core/step/import'

export const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'latin1')
export const load = (path: string) => importStep(read(path))
export const DEG = Math.PI / 180
