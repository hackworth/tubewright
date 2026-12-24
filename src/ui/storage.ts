/** Keeps the open project in the browser between visits. Nothing is sent anywhere. */
const DB = 'tubewright'
const STORE = 'state'

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(STORE)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}
async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  try {
    const db = await open()
    return await new Promise((resolve, reject) => {
      const r = f(db.transaction(STORE, mode).objectStore(STORE))
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    })
  } catch {
    // Private windows can refuse storage. The app works without it.
    return undefined
  }
}
export const load = <T>(key: string): Promise<T | undefined> => run('readonly', (s) => s.get(key) as IDBRequest<T>)
export const save = (key: string, value: unknown): Promise<unknown> => run('readwrite', (s) => s.put(value, key))
