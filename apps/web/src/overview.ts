import { slotKey, type Overview, type OverviewPatch } from '../../../packages/shared'

export function mergeOverview(previous: Overview, patch: OverviewPatch): Overview {
  const { removedSlots, shelfDelta, ...next } = patch
  if (next.slots) {
    // A complete response from an older server may omit the cursor.
    next.slotCursor = patch.slotCursor
    next.myStudy = patch.myStudy
    if (removedSlots) {
      if (!previous.slotCursor || !next.slotCursor) throw new Error('预约增量缺少游标')
      if (!removedSlots.length && !next.slots.length) next.slots = previous.slots
      else {
        const merged = new Map(previous.slots.map((s) => [slotKey(s), s]))
        for (const id of removedSlots) merged.delete(id)
        for (const s of next.slots) merged.set(slotKey(s), s)
        next.slots = [...merged.values()].sort((a, b) => a.starts - b.starts)
      }
    }
  }
  if (next.shelves) {
    next.shelfCursor = patch.shelfCursor
    if (shelfDelta) {
      if (!previous.shelfCursor || !next.shelfCursor) throw new Error('书架增量缺少游标')
      const updates = new Map(next.shelves.map((s) => [s.shelf, s]))
      next.shelves = updates.size
        ? previous.shelves.map((s) => updates.get(s.shelf) ?? s)
        : previous.shelves
    }
  }
  if (next.traffic?.delta && previous.traffic) {
    const t = next.traffic
    next.traffic = {
      ...t,
      visits: previous.traffic.visits
        .filter((v) => v.end! + (v.kind === 'in' ? 5000 : 0) > t.at)
        .concat(t.visits),
    }
  }
  return { ...previous, ...next }
}
