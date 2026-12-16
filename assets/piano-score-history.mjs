import { cloudConfig, pianoSignInReturnKey } from "./quick-notes-cloud-config.mjs";

const reader = window.pianoScoreReader;
const button = document.querySelector("#saved-scores");
const dialog = document.querySelector("#saved-dialog");
const list = document.querySelector("#saved-list");
const status = document.querySelector("#saved-status");
const signIn = document.querySelector("#score-sign-in");
const authDialog = document.querySelector("#score-auth");
const authForm = document.querySelector("#score-auth-form");
const authStatus = document.querySelector("#score-auth-status");
const sendLink = document.querySelector("#score-send-link");
const syncDevice = document.querySelector("#sync-device-scores");
const table = "alex_os_piano_scores";
const device = "device";
const fallback = new Map();
const database = openDatabase().catch(() => null);
let client;
let owner = device;
let cloudStatus = "Connecting to Alex OS…";
let current = [];
let refreshNumber = 0;
let refreshing = Promise.resolve();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("alex-os.piano-scores", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("scores", { keyPath: ["owner", "score_id"] }).createIndex("owner", "owner");
      request.result.createObjectStore("files");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function localTransaction(stores, mode, action) {
  const db = await database;
  if (!db) throw new Error("Browser storage is unavailable.");
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(stores, mode);
    const request = action(transaction);
    transaction.oncomplete = () => resolve(request?.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

const localKey = (scope, id) => scope + ":" + id;

async function saveLocal(record, bytes) {
  const key = localKey(record.owner, record.score_id);
  fallback.set(key, { record, bytes });
  try {
    await localTransaction(["scores", "files"], "readwrite", transaction => {
      transaction.objectStore("scores").put(record);
      transaction.objectStore("files").put(bytes, [record.owner, record.score_id]);
    });
    fallback.delete(key);
    return true;
  } catch {
    return false;
  }
}

async function localScores(scope) {
  const records = await localTransaction(["scores"], "readonly",
    transaction => transaction.objectStore("scores").index("owner").getAll(scope)).catch(() => []);
  const combined = new Map(records.map(record => [record.score_id, record]));
  for (const { record } of fallback.values()) {
    if (record.owner === scope) combined.set(record.score_id, record);
  }
  return [...combined.values()];
}

function localFile(scope, id) {
  return fallback.get(localKey(scope, id))?.bytes ??
    localTransaction(["files"], "readonly",
      transaction => transaction.objectStore("files").get([scope, id])).catch(() => undefined);
}

function encode(bytes) {
  const raw = new Uint8Array(bytes);
  const chunks = [];
  for (let offset = 0; offset < raw.length; offset += 24576) {
    chunks.push(btoa(String.fromCharCode(...raw.subarray(offset, offset + 24576))));
  }
  return chunks.join("");
}

async function cloudScores(scope) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from(table)
      .select("score_id,filename,kind,saved_at").eq("owner_id", scope)
      .order("saved_at", { ascending: false }).order("score_id").range(offset, offset + 499);
    if (error) throw error;
    rows.push(...data.map(row => ({ ...row, owner: scope })));
    if (data.length < 500) return rows;
  }
}

async function upload(record) {
  const bytes = await localFile(record.owner, record.score_id);
  if (!bytes) throw new Error("The score file is missing from this device.");
  const { owner: owner_id, pending, ...metadata } = record;
  const { error } = await client.from(table).upsert({ ...metadata, owner_id, file_base64: encode(bytes) },
    { onConflict: "owner_id,score_id", ignoreDuplicates: true });
  if (error) throw error;
  await saveLocal({ ...record, pending: false }, bytes);
}

function render(records, message) {
  current = records.sort((a, b) => b.saved_at.localeCompare(a.saved_at));
  status.textContent = current.length ? message : "No saved scores. " + message;
  syncDevice.hidden = owner === device || !current.some(record => record.owner === device);
  if (!dialog.open) return;
  const focus = document.activeElement?.dataset.score;
  list.replaceChildren(...current.map(record => {
    const item = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.dataset.score = record.score_id;
    open.textContent = record.filename;
    const type = document.createElement("small");
    type.textContent = record.kind === "piano" ? "Piano tabs" : "Chord sheet";
    open.append(type);
    open.addEventListener("click", () => reopen(record, open));
    item.append(open);
    return item;
  }));
  if (focus) list.querySelector('[data-score="' + CSS.escape(focus) + '"]')?.focus();
}

function refresh() {
  const request = ++refreshNumber;
  const scope = owner;
  const perform = async () => {
    if (request !== refreshNumber) return;
    const guest = await localScores(device);
    const records = new Map(guest.map(record => [record.score_id, record]));
    let message = cloudStatus;
    if (scope !== device && scope === owner) {
      const local = await localScores(scope);
      for (const record of local) records.set(record.score_id, record);
      if (request === refreshNumber && scope === owner) render([...records.values()], "Checking Alex OS…");
      try {
        for (const record of local.filter(entry => entry.pending)) {
          if (scope !== owner) return;
          await upload(record);
        }
        for (const record of await cloudScores(scope)) records.set(record.score_id, record);
        message = "Synced with Alex OS.";
      } catch {
        message = "Sync is unavailable. Scores on this device are still available.";
      }
    }
    if (request === refreshNumber && scope === owner) render([...records.values()], message);
  };
  refreshing = refreshing.then(perform, perform);
  return refreshing;
}

async function reopen(record, open) {
  const scope = owner;
  open.disabled = true;
  try {
    let bytes = await localFile(record.owner, record.score_id);
    if (!bytes && scope === record.owner && scope !== device) {
      const { data, error } = await client.from(table).select("file_base64")
        .eq("owner_id", scope).eq("score_id", record.score_id).single();
      if (error) throw error;
      const binary = atob(data.file_base64);
      const decoded = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index++) decoded[index] = binary.charCodeAt(index);
      bytes = decoded.buffer;
      if (scope === owner) await saveLocal(record, bytes);
    }
    if (scope !== owner || !dialog.open) return;
    if (!bytes) throw new Error("Missing file.");
    if (!await reader.reopen(new File([bytes], record.filename))) throw new Error("Unreadable file.");
    dialog.close();
  } catch {
    status.textContent = "Could not reopen this score. If it is on another device, reconnect and try again.";
  } finally {
    open.disabled = false;
  }
}

async function remember({ filename, kind, bytes }) {
  const scope = owner;
  const digest = await crypto.subtle.digest("SHA-256", await new Blob([kind, "\0", filename, "\0", bytes]).arrayBuffer());
  const score_id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  const record = { owner: scope, score_id, filename, kind, saved_at: new Date().toISOString(), pending: scope !== device };
  const saved = await saveLocal(record, bytes);
  await refresh();
  if (!saved && scope === device && scope === owner) {
    cloudStatus = "Browser storage is unavailable. Scores are available until this page is closed.";
    await refresh();
  }
}

button.addEventListener("click", () => {
  list.replaceChildren();
  status.hidden = false;
  status.textContent = "Loading saved scores…";
  refresh();
});
signIn.hidden = false;
signIn.addEventListener("click", () => authDialog.showModal());
authForm.addEventListener("submit", async event => {
  if (event.submitter?.formMethod === "dialog") return;
  event.preventDefault();
  if (!client) {
    authStatus.textContent = "Alex OS sign-in is unavailable. Try again when online.";
    return;
  }
  const email = new FormData(authForm).get("email").trim();
  sendLink.disabled = true;
  const expires = String(Date.now() + 60 * 60 * 1000);
  try {
    localStorage.setItem(pianoSignInReturnKey, expires);
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: new URL("../../quick-notes/index.html", location.href).href },
    });
    if (error) throw error;
    authStatus.textContent = "Open the email link in this browser to return to the reader.";
  } catch {
    try {
      if (localStorage.getItem(pianoSignInReturnKey) === expires) localStorage.removeItem(pianoSignInReturnKey);
    } catch { /* Browser storage is unavailable. */ }
    authStatus.textContent = "Could not send a sign-in link. Check your email address and connection.";
  } finally {
    sendLink.disabled = false;
  }
});
syncDevice.addEventListener("click", async () => {
  const scope = owner;
  const copies = current.filter(record => record.owner === device);
  syncDevice.disabled = true;
  try {
    for (const record of copies) {
      const bytes = await localFile(device, record.score_id);
      if (scope !== owner) return;
      if (bytes) await saveLocal({ ...record, owner: scope, pending: true }, bytes);
    }
    await refresh();
  } finally {
    syncDevice.disabled = false;
  }
});
reader.onImport(record => remember(record).catch(() => {
  cloudStatus = "Could not save this score.";
  refresh();
}));
window.addEventListener("online", refresh);
window.addEventListener("focus", () => { if (dialog.open) refresh(); });

async function startCloud() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/+esm");
  client = createClient(cloudConfig.url, cloudConfig.key, {
    auth: { flowType: "pkce", storageKey: "alex-os.quick-notes.auth" },
  });
  client.auth.onAuthStateChange((_event, session) => {
    const next = session?.user?.id ?? device;
    if (next !== owner) {
      current = [];
      list.replaceChildren();
    }
    owner = next;
    signIn.hidden = owner !== device;
    if (owner !== device && authDialog.open) authDialog.close();
    cloudStatus = "Scores are saved on this device.";
    setTimeout(refresh, 0);
  });
}

startCloud().catch(() => {
  cloudStatus = "Alex OS is unavailable. Scores are saved on this device.";
  refresh();
});
