import { importStep } from '../core/step/import'

/** Reading a big frame takes a second or two, so it happens off the main thread. */
self.onmessage = (e: MessageEvent<ArrayBuffer>) => {
  try {
    // Part 21 files are ASCII with escapes. Reading bytes one to one also survives files that break that rule.
    self.postMessage({ ok: true, result: importStep(new TextDecoder('latin1').decode(e.data)) })
  } catch (err) {
    self.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) })
  }
}
