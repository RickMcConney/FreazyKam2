// THE BROWSER IS ASKED TO KEEP WHAT IT STORES: the machines, the tools and the autosave are only in this
// browser, which may clear them when the device runs low on space. Chrome and Safari answer by
// themselves; Firefox would put a question on the screen, so there it is not asked.

type Keeper = Pick<StorageManager, 'persist' | 'persisted'>

/** True when the browser has promised to keep it. */
export async function askToKeepStorage(storage: Keeper | undefined = navigator.storage, asksTheUser = /Firefox/.test(navigator.userAgent)): Promise<boolean> {
  if (!storage?.persist || !storage.persisted) return false
  try {
    return (await storage.persisted()) || (!asksTheUser && await storage.persist())
  } catch { return false }
}
