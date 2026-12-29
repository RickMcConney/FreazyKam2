// The user's own font files, kept in this browser and nowhere else: not in the project (its
// letters are, as outlines) and not in a settings file, as most fonts may not be passed on.
//
// A database of its own beside the autosave's: adding a store to that one is a version upgrade,
// which waits for ever on a second tab that has it open.
import { ownFontFamily, setOwnFonts } from './fontLibrary'

const DB_NAME = 'freazykam-fonts'
const STORE = 'fonts'

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => { req.result.createObjectStore(STORE) }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/** Resolves once the transaction is on disk, not when the request succeeds. */
async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDB()
  try {
    return await new Promise<T>((resolve, reject) => {
      const t = db.transaction(STORE, mode)
      const req = run(t.objectStore(STORE))
      t.oncomplete = () => resolve(req.result)
      t.onerror = t.onabort = () => reject(t.error)
    })
  } finally {
    db.close()
  }
}

/** Read which fonts there are into the font list. Another tab may have added one since. */
export async function listOwnFonts(): Promise<void> {
  // A browser with its storage blocked has none.
  try { setOwnFonts((await tx('readonly', (s) => s.getAllKeys())).map(String)) } catch { setOwnFonts([]) }
}

export const readOwnFont = (family: string) =>
  tx('readonly', (s) => s.get(family) as IDBRequest<ArrayBuffer | undefined>)

/** Keep a font under its name, over one of the same name. Throws when it could not be stored. */
export async function storeOwnFont(name: string, bytes: ArrayBuffer): Promise<void> {
  await tx('readwrite', (s) => s.put(bytes, ownFontFamily(name)))
  await listOwnFonts()
}

export async function removeOwnFont(family: string): Promise<void> {
  await tx('readwrite', (s) => s.delete(family))
  await listOwnFonts()
}
