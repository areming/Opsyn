// Host order: the user's own arrangement (drag and drop) first, then new hosts by name.

const byName = (a, b) => a.name.localeCompare(b.name, 'zh-CN');

export function orderHosts(hosts, order = []) {
  const rank = new Map(order.map((id, i) => [id, i]));
  return hosts.slice().sort((a, b) => {
    const ra = rank.has(a.id) ? rank.get(a.id) : Infinity;
    const rb = rank.has(b.id) ? rank.get(b.id) : Infinity;
    return ra === rb ? byName(a, b) : ra - rb;
  });
}

// Move one host before or after another. Returns the full new order of host ids.
export function moveHost(hosts, order, movedId, targetId, after = false) {
  const ids = orderHosts(hosts, order).map(h => h.id).filter(id => id !== movedId);
  const index = ids.indexOf(targetId);
  if (index < 0 || movedId === targetId) return orderHosts(hosts, order).map(h => h.id);
  ids.splice(after ? index + 1 : index, 0, movedId);
  return ids;
}

// Hosts sectioned by group, for every place that lists or picks hosts (hosts page, pickers,
// tray). Groups in the user's dragged order (groupOrder), new groups after by name, "未分组"
// always last; inside a group the user's own host order. One section with name null when
// nothing is grouped, so callers can skip the heading.
export const UNGROUPED = '未分组';
export function groupHosts(hosts, order = [], groupOrder = []) {
  const rank = new Map((groupOrder || []).map((name, i) => [name, i]));
  const place = name => (rank.has(name) ? rank.get(name) : Infinity);
  const sections = new Map();
  for (const host of orderHosts(hosts, order)) {
    const name = host.group && host.group !== UNGROUPED ? host.group : UNGROUPED;
    if (!sections.has(name)) sections.set(name, []);
    sections.get(name).push(host);
  }
  const list = [...sections].sort(([a], [b]) => (a === UNGROUPED) - (b === UNGROUPED) || (place(a) === place(b) ? a.localeCompare(b, 'zh-CN') : place(a) - place(b)))
    .map(([name, hosts]) => ({ name, hosts }));
  return list.length === 1 && list[0].name === UNGROUPED ? [{ name: null, hosts: list[0].hosts }] : list;
}

// Move one group before or after another. names: the groups as shown now (without "未分组",
// which stays last). Returns the full new group order.
export function moveGroup(names, moved, target, after = false) {
  const list = names.filter(name => name !== moved && name !== UNGROUPED);
  const index = list.indexOf(target);
  if (index < 0 || moved === target || moved === UNGROUPED) return names.filter(name => name !== UNGROUPED);
  list.splice(after ? index + 1 : index, 0, moved);
  return list;
}

// A group renamed (or merged into another): it keeps its place; a merge keeps the target's place.
export function renameInOrder(groupOrder = [], from, to) {
  if (!to || to === UNGROUPED) return groupOrder.filter(name => name !== from);
  if (groupOrder.includes(to)) return groupOrder.filter(name => name !== from);
  return groupOrder.map(name => (name === from ? to : name));
}
