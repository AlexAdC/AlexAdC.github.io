import { connectAlexOs } from "../../assets/quick-notes-cloud-config.mjs";

const table = "alex_os_gym_documents";
const cachePrefix = "alex-os.gym:v1:";
const guestKey = cachePrefix + "guest";
const pageSize = 250;

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key));
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function apply(docs, id, payload) {
  if (payload === null) delete docs[id];
  else docs[id] = payload;
}

function readPending(state) {
  let keys;
  try {
    keys = Object.keys(localStorage);
  } catch {
    return;
  }
  for (const key of keys) {
    if (!key.startsWith(state.pendingPrefix)) continue;
    const id = key.slice(state.pendingPrefix.length);
    const edit = read(key);
    if (edit?.edited_at > (state.pending.get(id)?.edited_at ?? 0)) {
      state.pending.set(id, edit);
      state.lastEdit = Math.max(state.lastEdit, edit.edited_at);
    }
  }
}

async function readDocuments(client, owner) {
  const docs = Object.create(null);
  let cursor = "";
  let lastEdit = 0;
  let rows;
  do {
    const { data, error } = await client.from(table)
      .select("document_id,payload,edited_at")
      .eq("owner_id", owner).gt("document_id", cursor)
      .order("document_id").limit(pageSize).abortSignal(AbortSignal.timeout(10000));
    if (error) throw error;
    rows = data;
    for (const { document_id, payload, edited_at } of rows) {
      if (payload !== null) docs[document_id] = payload;
      lastEdit = Math.max(lastEdit, edited_at);
    }
    cursor = rows.at(-1)?.document_id;
  } while (rows.length === pageSize);
  return { docs, lastEdit };
}

export function startGymStorage({ showAccount, showDocuments, showStatus }) {
  const browserDocs = read(guestKey) ?? {};
  let client;
  let current;
  let timer;
  let connection;
  const slow = setTimeout(() => {
    if (!current) activate(null);
  }, 6000);

  function activate(owner) {
    if (current?.owner === owner) return;
    clearTimeout(slow);
    clearTimeout(timer);
    const key = owner ? cachePrefix + owner : guestKey;
    const cached = owner && read(key);
    current = {
      owner, key, pendingPrefix: key + ":pending:", pending: new Map(),
      docs: Object.assign(Object.create(null), owner ? cached?.docs : browserDocs),
      loaded: Boolean(!owner || cached), lastEdit: cached?.lastEdit ?? 0
    };
    if (owner) {
      readPending(current);
      for (const [id, edit] of current.pending) apply(current.docs, id, edit.payload);
    }
    showAccount(owner, current.docs, current.loaded || Boolean(current.docs.program));
    showStatus(owner ? "Syncing workout log…" : "Device only. Sign in to Alex OS for sync.");
    if (owner) schedule(0);
  }

  function connect() {
    connection ??= connectAlexOs().then(next => {
      client = next;
      client.auth.onAuthStateChange((_event, session) => activate(session?.user?.id ?? null));
    }).catch(() => {
      connection = undefined;
      if (!current) activate(null);
      showStatus("Could not reach Alex OS. Changes stay on this device.");
    });
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(sync, delay);
  }

  async function sync() {
    const state = current;
    if (!state?.owner) return;
    if (state.syncing) {
      state.syncAgain = true;
      return;
    }
    state.syncing = true;
    try {
      readPending(state);
      const batch = [...state.pending];
      if (batch.length) {
        const rows = batch.map(([document_id, edit]) => ({ owner_id: state.owner, document_id, ...edit }));
        const { error } = await client.from(table)
          .upsert(rows, { onConflict: "owner_id,document_id" })
          .abortSignal(AbortSignal.timeout(10000));
        if (error) throw error;
      }
      if (state !== current) return;
      const snapshot = await readDocuments(client, state.owner);
      if (state !== current) return;
      const saved = write(state.key, snapshot);
      for (const [id, edit] of batch) {
        const key = state.pendingPrefix + id;
        if (read(key)?.edited_at === edit.edited_at) localStorage.removeItem(key);
        if (state.pending.get(id) === edit) state.pending.delete(id);
      }
      readPending(state);
      state.lastEdit = Math.max(state.lastEdit, snapshot.lastEdit);
      for (const [id, edit] of state.pending) apply(snapshot.docs, id, edit.payload);
      const changed = !state.loaded || JSON.stringify(state.docs) !== JSON.stringify(snapshot.docs);
      state.loaded = true;
      if (changed) {
        state.docs = snapshot.docs;
        showDocuments(state.docs);
      }
      showStatus(state.pending.size ? "Syncing workout log…" : saved ? "" : "Synced. Browser storage is unavailable.");
    } catch {
      if (state === current) {
        const unsaved = state.storageFailed
          ? "Sync paused. Browser storage is unavailable. Keep this page open."
          : "Sync paused. Changes saved on this device will retry.";
        showStatus(state.loaded || state.docs.program ? unsaved : "Could not load your workout log. Retrying…");
      }
    } finally {
      state.syncing = false;
      if (state === current && state.syncAgain) {
        state.syncAgain = false;
        schedule(0);
      }
    }
  }

  function refresh() {
    if (!connection) connect();
    else if (current?.owner) schedule(0);
  }

  addEventListener("online", refresh);
  addEventListener("focus", refresh);
  addEventListener("pageshow", event => { if (event.persisted) refresh(); });
  setInterval(() => { if (!document.hidden) refresh(); }, 20000);
  connect();

  return {
    put(id, value, delay) {
      const state = current;
      if (!state) return;
      const payload = value === null ? null : structuredClone(value);
      apply(state.docs, id, value);
      if (!state.owner) {
        apply(browserDocs, id, payload);
        if (!write(guestKey, browserDocs)) showStatus("Browser storage is unavailable. Keep this page open.");
        return;
      }
      const edited_at = Math.max(Date.now(), state.lastEdit + 1, (read(state.pendingPrefix + id)?.edited_at ?? 0) + 1);
      state.lastEdit = edited_at;
      const edit = { payload, edited_at };
      state.pending.set(id, edit);
      if (!write(state.pendingPrefix + id, edit)) {
        state.storageFailed = true;
        showStatus("Browser storage is unavailable. Keep this page open until sync completes.");
      }
      schedule(delay);
    }
  };
}
