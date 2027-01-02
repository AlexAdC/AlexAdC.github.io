import { connectAlexOs } from "../../assets/quick-notes-cloud-config.mjs";

const guestKey = "alex-os.listening-list";
const prefix = "alex-os.music-discovery:v1:";
const importedKey = prefix + "imported";
const table = "alex_os_music_albums";
const pageSize = 250;
const albumId = /^[0-9]{1,10}-[0-9]{1,10}$/;

function read(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; }
  catch { return fallback; }
}

function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}

function readGuest() {
  const saved = read(guestKey, []);
  if (!Array.isArray(saved)) return new Map();
  return new Map(saved.filter(album => albumId.test(album?.id) && typeof album.title === "string")
    .map((album, index) => [album.id, { ...album, addedAt: album.addedAt ?? saved.length - index }]));
}

const ordered = albums => [...albums.values()].filter(Boolean)
  .sort((a, b) => b.addedAt - a.addedAt || a.id.localeCompare(b.id));
const pendingKey = (state, id) => state.key + ":pending:" + id;

function loadPending(state) {
  let keys;
  try { keys = Object.keys(localStorage); }
  catch { return; }
  const start = pendingKey(state, "");
  for (const key of keys) {
    if (!key.startsWith(start)) continue;
    const id = key.slice(start.length), edit = read(key, null);
    if (edit?.editedAt > (state.pending.get(id)?.editedAt ?? 0)) {
      state.pending.set(id, edit);
      state.lastEdit = Math.max(state.lastEdit, edit.editedAt);
    }
  }
}

async function fetchAlbums(client, owner) {
  const albums = new Map();
  let cursor = "", lastEdit = 0;
  for (;;) {
    const { data, error } = await client.from(table).select("album_id,payload,edited_at")
      .eq("owner_id", owner).gt("album_id", cursor).order("album_id").limit(pageSize)
      .abortSignal(AbortSignal.timeout(10000));
    if (error) throw error;
    for (const row of data) {
      albums.set(row.album_id, row.payload);
      lastEdit = Math.max(lastEdit, row.edited_at);
    }
    if (data.length < pageSize) return { albums, lastEdit };
    cursor = data.at(-1).album_id;
  }
}

async function pushAlbums(client, owner, edits, seed) {
  const rows = edits.filter(([, edit]) => Boolean(edit.seed) === seed)
    .map(([id, edit]) => ({
      owner_id: owner, album_id: id, payload: edit.payload, edited_at: edit.editedAt, field_edits: edit.fields,
    }));
  if (!rows.length) return;
  const { error } = await client.from(table).upsert(rows, {
    onConflict: "owner_id,album_id", ignoreDuplicates: seed,
  }).abortSignal(AbortSignal.timeout(10000));
  if (error) throw error;
}

export function startAlbumStorage({ showAlbums, showStatus, showStorageError }) {
  let guest = readGuest(), state = null, client, connection, timer, lastView;

  function publish(reset = false) {
    const albums = state ? new Map(state.albums) : guest;
    if (state) for (const [id, edit] of state.pending) {
      if (edit.seed && albums.has(id)) continue;
      const current = albums.get(id), fields = Object.keys(edit.fields ?? {});
      if (fields.length && albums.has(id)) {
        if (current) albums.set(id, { ...current, ...Object.fromEntries(fields.map(field => [field, edit.payload[field]])) });
      } else albums.set(id, edit.payload);
    }
    const list = ordered(albums);
    const view = JSON.stringify(list);
    if (reset || view !== lastView) {
      lastView = view;
      showAlbums(list.map(album => ({ ...album })), reset);
    }
  }

  function queue(current, id, payload, { seed = false, field } = {}) {
    const editedAt = current.lastEdit = Math.max(Date.now(), current.lastEdit + 1);
    const pending = current.pending.get(id);
    const fullChangePending = pending && !pending.seed && !Object.keys(pending.fields ?? {}).length;
    const fields = field && !fullChangePending ? { ...pending?.fields, [field]: editedAt } : {};
    const edit = { editedAt, payload, fields, seed };
    current.pending.set(id, edit);
    const saved = write(pendingKey(current, id), edit);
    if (!saved) current.storageFailed = true;
    return saved;
  }

  function importGuest(current) {
    const claims = read(importedKey, []);
    const imported = new Set(Array.isArray(claims) ? claims : []);
    const saved = [];
    for (const [id, album] of guest) {
      if (imported.has(id)) continue;
      const alreadyQueued = read(pendingKey(current, id), null);
      if (current.albums.has(id) || alreadyQueued || queue(current, id, { ...album }, { seed: true })) saved.push(id);
    }
    if (saved.length) write(importedKey, [...imported, ...saved]);
  }

  function openAccount(owner) {
    if (state?.owner === owner || (!state && !owner)) {
      if (!state) showStatus("Saved in this browser.", true);
      return;
    }
    clearTimeout(timer);
    if (owner) {
      const key = prefix + owner, cached = read(key, {});
      state = {
        owner, key, albums: new Map(Array.isArray(cached.albums) ? cached.albums : []), lastEdit: cached.lastEdit ?? 0,
        pending: new Map(),
      };
      loadPending(state);
      importGuest(state);
      showStorageError(Boolean(state.storageFailed));
      showStatus("Syncing your listening list…", false);
      schedule();
    } else {
      state = null;
      guest = readGuest();
      showStorageError(false);
      showStatus("Saved in this browser.", true);
    }
    publish(true);
  }

  function connect() {
    connection ??= connectAlexOs().then(connected => {
      client = connected;
      client.auth.onAuthStateChange((_event, session) => openAccount(session?.user?.id ?? null));
    }).catch(() => {
      connection = undefined;
      showStatus("Couldn’t connect to Alex OS. Changes stay in this browser.", !state);
    });
  }

  function schedule(delay = 0) {
    const current = state;
    if (!current) return;
    clearTimeout(timer);
    timer = setTimeout(() => sync(current), delay);
  }

  async function sync(current) {
    if (current !== state) return;
    if (current.running) { current.again = true; return; }
    current.running = true;
    let completed = false;
    try {
      loadPending(current);
      const batch = [...current.pending].slice(0, pageSize);
      if (batch.length) showStatus("Syncing your listening list…", false);
      await pushAlbums(client, current.owner, batch, true);
      if (current !== state) return;
      await pushAlbums(client, current.owner, batch, false);
      if (current !== state) return;
      const snapshot = await fetchAlbums(client, current.owner);
      if (current !== state) return;
      current.albums = snapshot.albums;
      current.lastEdit = Math.max(current.lastEdit, snapshot.lastEdit);
      const cached = write(current.key, { albums: [...current.albums], lastEdit: current.lastEdit });
      for (const [id, edit] of batch) {
        const key = pendingKey(current, id);
        try {
          if (read(key, null)?.editedAt === edit.editedAt) localStorage.removeItem(key);
        } catch { /* The same edit can be safely retried. */ }
        if (current.pending.get(id) === edit) current.pending.delete(id);
      }
      loadPending(current);
      if (!current.pending.size) current.storageFailed = false;
      showStorageError(!cached || Boolean(current.storageFailed));
      showStatus(current.pending.size ? "Syncing your listening list…" : "Synced with Alex OS.", false);
      publish();
      completed = true;
    } catch {
      if (current === state) {
        showStatus(current.storageFailed ? "Sync paused. Keep this page open to save your changes."
          : "Sync paused. Changes in this browser will sync when it reconnects.", false);
      }
    } finally {
      current.running = false;
      if (current === state && (current.again || completed && current.pending.size)) {
        current.again = false;
        schedule();
      }
    }
  }

  function refresh() {
    if (state) schedule();
    else if (!connection) connect();
  }

  addEventListener("focus", refresh);
  addEventListener("online", refresh);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  addEventListener("storage", event => {
    if (event.key === guestKey) { guest = readGuest(); if (!state) publish(); }
    if (state && event.newValue && event.key?.startsWith(pendingKey(state, ""))) schedule();
  });
  setInterval(() => { if (!document.hidden) refresh(); }, 8000);
  publish();
  connect();

  return {
    owner: () => state?.owner ?? null,
    put(id, album, field) {
      const payload = album ? { ...album } : null;
      if (state) {
        loadPending(state);
        if (!queue(state, id, payload, { field })) showStorageError(true);
        showStatus("Syncing your listening list…", false);
        schedule(150);
      } else {
        if (payload) guest.set(id, payload);
        else guest.delete(id);
        showStorageError(!write(guestKey, ordered(guest)));
      }
      publish();
    },
  };
}
