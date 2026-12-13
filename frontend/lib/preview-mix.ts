// Order for the pictures of a place or museum preview, so that neighbours differ: museums take
// turns, and inside a museum so do sites and number series (48.101.1543 and 48.101.1542 are one
// series: a single coin hoard would otherwise fill the whole card).
type Mixable = { institution_name: string | null; inventory_number?: string | null; place_name_normalized?: string | null }

function takeTurns<T>(queues: T[][]): T[] {
  const out: T[] = []
  for (let i = 0; queues.some((q) => i < q.length); i++) for (const q of queues) if (i < q.length) out.push(q[i])
  return out
}

function groupBy<T>(items: T[], key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const k = key(item)
    const group = groups.get(k)
    if (group) group.push(item)
    else groups.set(k, [item])
  }
  return [...groups.values()]
}

const series = (inventory: string) => inventory.replace(/\d+\D*$/, "")

export function mixForPreview<T extends Mixable>(objects: T[]): T[] {
  return takeTurns(groupBy(objects, (o) => o.institution_name ?? "").map((museum) =>
    takeTurns(groupBy(museum, (o) => `${o.place_name_normalized ?? ""}|${series(o.inventory_number ?? "")}`))))
}
