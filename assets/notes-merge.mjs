function sameNote(left, right) {
  return left?.markdown === right?.markdown;
}

export function mergeNotes(base, local, remote, newId = () => crypto.randomUUID()) {
  const merged = new Map(remote);
  let conflicts = 0;
  for (const id of new Set([...local.keys(), ...base.keys()])) {
    const before = base.get(id);
    const here = local.get(id);
    const there = remote.get(id);
    if (sameNote(here, before) || sameNote(here, there)) continue;
    if (sameNote(there, before)) {
      if (here) merged.set(id, here);
      else merged.delete(id);
    } else {
      conflicts += 1;
      if (here) merged.set(newId(), here);
    }
  }
  return { merged, conflicts };
}

export function equalNotes(left, right) {
  return left.size === right.size && [...left].every(([id, note]) => sameNote(note, right.get(id)));
}
