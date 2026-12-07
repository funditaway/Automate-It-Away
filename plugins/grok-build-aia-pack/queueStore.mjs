const items = new Map()

export function upsertItem(item) {
  if (!item || !item.item_id) throw new Error('item_id required')
  items.set(item.item_id, { ...item })
  return items.get(item.item_id)
}

export function getItem(id) {
  return items.get(id) || null
}

export function listItems() {
  return Array.from(items.values())
}

export function clearStore() {
  items.clear()
}
