/** Sets of string keys that merge: what is joined to what, however long the chain. */
export function unionFind() {
  const parent = new Map<string, string>()
  const add = (k: string) => { if (!parent.has(k)) parent.set(k, k) }
  /** The key standing for `k`'s set: `k` itself while it is joined to nothing. */
  const find = (k: string): string => {
    let at = k
    while ((parent.get(at) ?? at) !== at) at = parent.get(at)!
    parent.set(k, at)
    return at
  }
  /** Join two sets; `b`'s key stands for the result. False when they were one already. */
  const union = (a: string, b: string): boolean => {
    add(a); add(b)
    const ra = find(a), rb = find(b)
    if (ra === rb) return false
    parent.set(ra, rb)
    return true
  }
  return { add, find, union, has: (k: string) => parent.has(k), keys: () => parent.keys() }
}
