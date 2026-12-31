// Only use for reads from the same committed world revision. Per-user data
// (notices, reservations and permissions) must never enter these snapshots.
export function shareRead<T>() {
  let latest: { revision: number; at: number; until: number; pending: Promise<T> } | undefined
  return (revision: number, load: () => Promise<T>, at = 0, until = Infinity) => {
    if (latest && revision === latest.revision && at >= latest.at && at < latest.until)
      return latest.pending
    // A slow reader can still be using an older transaction snapshot.
    if (latest && (revision < latest.revision || (revision === latest.revision && at < latest.at)))
      return load()
    const pending = load()
    latest = { revision, at, until, pending }
    pending.catch(() => {
      if (latest?.pending === pending) latest = undefined
    })
    return pending
  }
}

// Keep only the latest value and last change per key, including tombstones.
// An expired cursor or an out-of-order snapshot always gets a full response.
export function trackChanges<T>(key: (row: T) => string, equal: (a: T, b: T) => boolean) {
  let version = Date.now() * 1000,
    floor = version,
    lastRevision = -1,
    lastTime = 0
  let previous: T[] | undefined
  let indexed = new Map<string, T>()
  const changes = new Map<string, number>()
  return (data: T[], revision: number, since?: number, at = 0) => {
    if (revision < lastRevision || (revision === lastRevision && at < lastTime))
      return { rows: data, cursor: 0 }
    lastRevision = revision
    lastTime = at
    if (previous !== data) {
      const next = new Map<string, T>()
      const touched: string[] = []
      for (const row of data) {
        const id = key(row)
        next.set(id, row)
        const old = indexed.get(id)
        if (!old || !equal(row, old)) touched.push(id)
      }
      for (const id of indexed.keys()) if (!next.has(id)) touched.push(id)
      if (touched.length) {
        version++
        for (const id of touched) changes.set(id, version)
      }
      if (changes.size > 4800) {
        changes.clear()
        floor = version
      }
      indexed = next
      previous = data
    }
    if (since === undefined || since < floor || since > version || !Number.isSafeInteger(since))
      return { rows: data, cursor: version }
    const removed: string[] = [],
      rows: T[] = []
    if (since < version)
      for (const [id, changed] of changes) {
        if (changed <= since) continue
        const row = indexed.get(id)
        if (row !== undefined) rows.push(row)
        else removed.push(id)
      }
    return { rows, removed, cursor: version }
  }
}
