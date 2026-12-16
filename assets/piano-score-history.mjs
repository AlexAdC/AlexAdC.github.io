import { connectAlexOs } from "./quick-notes-cloud-config.mjs";

const reader = window.pianoScoreReader;
const get = id => document.getElementById(id);
const dialog = get("saved-dialog");
const list = get("saved-list");
const status = get("saved-status");
const syncDevice = get("sync-device-scores");
const chooser = get("song-dialog");
const form = get("song-form");
const destination = get("song-destination");
const songNameField = get("song-name-field");
const songName = get("song-name");
const songStatus = get("song-status");
const submit = get("save-song");
const cancel = get("cancel-song");
const deleteAll = get("delete-all-songs");
const deleteDialog = get("delete-song-dialog");
const confirmDelete = get("confirm-delete-song");
const cancelDelete = get("cancel-delete-song");
const table = "alex_os_song_files";
const deletedTable = "alex_os_deleted_songs";
const editTable = "alex_os_song_file_edits";
const device = "device";

const fallback = new Map();
const audioFallback = new Map();
const editFallback = new Map();
const deleted = new Map();
const database = openDatabase().catch(() => null);
let client, owner = device, active, unattachedAudio, pendingImport;
let cloudStatus = "Connecting to Alex OS…";
let current = [];
let removal;
let refreshNumber = 0;
let refreshing = Promise.resolve();

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("alex-os.piano-scores", 4);
    request.onupgradeneeded = ({ oldVersion }) => {
      const db = request.result;
      const fileKey = ["owner", "song_id", "kind", "score_id"];
      const edits = db.createObjectStore("scoreEdits", { keyPath: [...fileKey, "field"] });
      edits.createIndex("file", fileKey);
      edits.createIndex("pendingOwner", "pendingOwner");
      if (oldVersion < 3) {
        db.createObjectStore("deletedSongs", { keyPath: ["owner", "song_id"] }).createIndex("owner", "owner");
      }
      if (oldVersion >= 2) return;
      const records = db.createObjectStore("songFiles", { keyPath: ["owner", "song_id", "kind"] });
      records.createIndex("owner", "owner");
      db.createObjectStore("audio");
      if (!oldVersion) {
        db.createObjectStore("files");
      } else {
        const cursor = request.transaction.objectStore("scores").openCursor();
        cursor.onsuccess = () => {
          const item = cursor.result;
          if (!item) return;
          const record = item.value;
          const title = record.filename.replace(/\.[^.]+$/, "").replace(/_/g, " ").trim().slice(0, 160) || "Untitled song";
          records.add({ ...record, song_id: record.score_id, title });
          item.continue();
        };
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Close other Piano Tab Reader tabs to upgrade saved songs."));
  });
}

async function transaction(stores, mode, action) {
  const db = await database;
  if (!db) throw new Error("Browser storage is unavailable.");
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    const request = action(tx);
    tx.oncomplete = () => resolve(request?.result);
    tx.onabort = () => reject(tx.error);
  });
}

const songKey = song => song.owner + ":" + song.song_id;
const recordKey = record => [...entryKey(record)].join(":");
const entryKey = record => [record.owner, record.song_id, record.kind];
const audioKey = song => [song.owner, song.song_id];

function isDeleted(song) {
  return deleted.has(songKey(song)) ||
    (song.owner === device && owner !== device && deleted.has(songKey({ owner, song_id: song.song_id })));
}

async function loadLocalDeletions(scope) {
  const rows = await transaction(["deletedSongs"], "readonly",
    tx => tx.objectStore("deletedSongs").index("owner").getAll(scope)).catch(() => []);
  for (const row of rows) {
    if (!deleted.has(songKey(row))) deleted.set(songKey(row), row);
  }
}

async function saveDeletions(rows) {
  for (const row of rows) deleted.set(songKey(row), row);
  try {
    await transaction(["deletedSongs"], "readwrite", tx => {
      for (const row of rows) tx.objectStore("deletedSongs").put(row);
    });
    return true;
  } catch {
    return false;
  }
}

async function syncDeletions(scope) {
  const pending = [...deleted.values()].filter(row => row.owner === scope && row.pending);
  for (let offset = 0; offset < pending.length && scope === owner; offset += 200) {
    const batch = pending.slice(offset, offset + 200);
    const payload = batch.map(row => ({ owner_id: scope, song_id: row.song_id }));
    const { error } = await client.from(deletedTable).upsert(payload,
      { onConflict: "owner_id,song_id", ignoreDuplicates: true });
    if (error) throw error;
    await saveDeletions(batch.map(row => ({ ...row, pending: false })));
  }
  for (let offset = 0; scope === owner; offset += 500) {
    const { data, error } = await client.from(deletedTable).select("song_id").eq("owner_id", scope)
      .order("song_id").range(offset, offset + 499);
    if (error) throw error;
    const fresh = data.map(row => ({ ...row, owner: scope, pending: false }))
      .filter(row => !deleted.has(songKey(row)) || deleted.get(songKey(row)).pending);
    if (fresh.length) await saveDeletions(fresh);
    if (data.length < 500) break;
  }
}

async function persist(record, bytes) {
  const key = recordKey(record);
  const local = { record, bytes };
  fallback.set(key, local);
  try {
    await transaction(["songFiles", "files"], "readwrite", tx => {
      tx.objectStore("songFiles").put(record);
      tx.objectStore("files").put({ score_id: record.score_id, bytes }, entryKey(record));
    });
    if (fallback.get(key) === local) fallback.delete(key);
    return true;
  } catch {
    return false;
  }
}

async function cachedRecords(scope) {
  const records = await transaction(["songFiles"], "readonly",
    tx => tx.objectStore("songFiles").index("owner").getAll(scope)).catch(() => []);
  const combined = new Map(records.map(record => [recordKey(record), record]));
  for (const { record } of fallback.values()) {
    if (record.owner === scope) combined.set(recordKey(record), record);
  }
  return [...combined.values()];
}

async function localBytes(record) {
  const inMemory = fallback.get(recordKey(record));
  if (inMemory?.record.score_id === record.score_id) return inMemory.bytes;
  return transaction(["files"], "readonly",
    tx => tx.objectStore("files").get(entryKey(record))).then(stored => {
    if (stored?.score_id === record.score_id) return stored.bytes;
    if (record.song_id === record.score_id) {
      return transaction(["files"], "readonly", tx => tx.objectStore("files").get([record.owner, record.score_id]));
    }
  }).catch(() => undefined);
}

async function saveMp3(song, file) {
  audioFallback.set(songKey(song), file);
  try {
    await transaction(["audio"], "readwrite", tx => tx.objectStore("audio").put(file, audioKey(song)));
    if (audioFallback.get(songKey(song)) === file) audioFallback.delete(songKey(song));
    return true;
  } catch {
    return false;
  }
}

function mp3For(song) {
  return audioFallback.get(songKey(song)) ??
    transaction(["audio"], "readonly", tx => tx.objectStore("audio").get(audioKey(song))).catch(() => undefined);
}

async function savedAudioKeys() {
  const keys = await transaction(["audio"], "readonly", tx => tx.objectStore("audio").getAllKeys()).catch(() => []);
  return new Set(keys.map(key => key.join(":")));
}

const editFileKey = row => [...entryKey(row), row.score_id];
const editKey = row => [...editFileKey(row), row.field];

async function localEdits(index, key) {
  const rows = await transaction(["scoreEdits"], "readonly",
    tx => tx.objectStore("scoreEdits").index(index).getAll(key)).catch(() => []);
  const combined = new Map(rows.map(row => [editKey(row).join(":"), row]));
  for (const [id, row] of editFallback) {
    if (index === "file" ? editFileKey(row).join(":") === key.join(":") : row.pendingOwner === key) {
      combined.set(id, row);
    }
  }
  return [...combined.values()];
}

async function saveEdit(row) {
  const key = editKey(row).join(":");
  editFallback.set(key, row);
  try {
    await transaction(["scoreEdits"], "readwrite", tx => tx.objectStore("scoreEdits").put(row));
    if (editFallback.get(key) === row) editFallback.delete(key);
    return true;
  } catch {
    return false;
  }
}

async function cacheEdits(rows, sent = false) {
  await transaction(["scoreEdits"], "readwrite", tx => {
    const store = tx.objectStore("scoreEdits");
    for (const row of rows) {
      const request = store.get(editKey(row));
      request.onsuccess = () => {
        const current = request.result;
        if (sent ? current?.updated_at === row.updated_at && current?.value === row.value : !current?.pendingOwner) {
          store.put({ ...row, pendingOwner: undefined });
        }
      };
    }
  }).catch(() => {});
}

async function syncEdits(scope, records) {
  const available = new Map(records.map(row => [recordKey(row), row.score_id]));
  const pending = (await localEdits("pendingOwner", scope)).filter(row =>
    available.get(recordKey(row)) === row.score_id && !isDeleted(row));
  for (let offset = 0; offset < pending.length && scope === owner; offset += 200) {
    const batch = pending.slice(offset, offset + 200);
    const payload = batch.map(({ owner: owner_id, pendingOwner, ...row }) => ({ ...row, owner_id }));
    const { error } = await client.from(editTable).upsert(payload,
      { onConflict: "owner_id,song_id,kind,score_id,field" });
    if (error) throw error;
    for (const row of batch) {
      const key = editKey(row).join(":");
      if (editFallback.get(key) === row) editFallback.set(key, { ...row, pendingOwner: undefined });
    }
    await cacheEdits(batch, true);
  }
}

async function editsFor(record) {
  if (!record) return new Map();
  const merged = new Map();
  if (record.owner !== device && record.owner === owner && !record.pending) {
    try {
      const rows = [];
      for (let offset = 0; record.owner === owner; offset += 500) {
        const { data, error } = await client.from(editTable).select("field,value,updated_at")
          .eq("owner_id", record.owner).eq("song_id", record.song_id).eq("kind", record.kind)
          .eq("score_id", record.score_id).order("field").range(offset, offset + 499);
        if (error) throw error;
        rows.push(...data);
        if (data.length < 500) break;
      }
      if (record.owner === owner) {
        const { owner, song_id, kind, score_id } = record;
        await cacheEdits(rows.map(row => ({ owner, song_id, kind, score_id, ...row })));
        for (const row of rows) merged.set(row.field, row.value);
      }
    } catch { /* Cached edits are available offline. */ }
  }
  for (const row of await localEdits("file", editFileKey(record))) {
    if (row.pendingOwner || !merged.has(row.field)) merged.set(row.field, row.value);
  }
  return merged;
}

function encode(bytes) {
  const raw = new Uint8Array(bytes);
  const chunks = [];
  for (let offset = 0; offset < raw.length; offset += 24576) {
    chunks.push(btoa(String.fromCharCode(...raw.subarray(offset, offset + 24576))));
  }
  return chunks.join("");
}

async function remoteRecords(scope) {
  const rows = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client.from(table)
      .select("song_id,title,kind,score_id,filename,saved_at").eq("owner_id", scope)
      .order("song_id").order("kind").range(offset, offset + 499);
    if (error) throw error;
    rows.push(...data.map(row => ({ ...row, owner: scope, pending: false })));
    if (data.length < 500) return rows;
  }
}

function sameRevision(first, second) {
  return first?.score_id === second.score_id && first?.saved_at === second.saved_at;
}

async function cacheMetadata(records, sent = false) {
  await transaction(["songFiles"], "readwrite", tx => {
    const store = tx.objectStore("songFiles");
    for (const record of records) {
      const request = store.get(entryKey(record));
      request.onsuccess = () => {
        if (sent ? sameRevision(request.result, record) : !request.result?.pending) {
          store.put({ ...record, pending: false });
        }
      };
    }
  }).catch(() => {});
}

async function upload(record) {
  const bytes = await localBytes(record);
  if (!bytes) throw new Error("The score file is missing from this device.");
  const { owner: owner_id, pending, ...metadata } = record;
  const { error } = await client.from(table).upsert({ ...metadata, owner_id, file_base64: encode(bytes) },
    { onConflict: "owner_id,song_id,kind" });
  if (error) throw error;
  const pendingLocal = fallback.get(recordKey(record));
  if (sameRevision(pendingLocal?.record, record)) pendingLocal.record.pending = false;
  await cacheMetadata([record], true);
}

function groupSongs(records) {
  const songs = new Map();
  for (const record of records) {
    const key = songKey(record);
    let song = songs.get(key);
    if (!song) {
      song = { owner: record.owner, song_id: record.song_id, title: record.title, saved_at: record.saved_at, files: {} };
      songs.set(key, song);
    }
    song.files[record.kind] = record;
    if (record.saved_at > song.saved_at) song.saved_at = record.saved_at;
  }
  const accountIds = new Set([...songs.values()].filter(song => song.owner !== device).map(song => song.song_id));
  return [...songs.values()].filter(song => song.owner !== device || !accountIds.has(song.song_id))
    .sort((a, b) => b.saved_at.localeCompare(a.saved_at));
}

function render(records, audioKeys, message, syncing) {
  current = groupSongs(records.filter(record => !isDeleted(record)));
  if (active && isDeleted(active)) clearLoadedSong();
  const saved = current.filter(isSavedSong);
  status.textContent = saved.length ? message : "No saved songs. " + message;
  syncDevice.hidden = owner === device || !saved.some(song => song.owner === device);
  deleteAll.hidden = current.length === 0;
  deleteAll.disabled = syncing;
  if (chooser.open) populateChooser();
  if (!dialog.open) return;
  const focus = document.activeElement?.dataset.song;
  const scroll = list.scrollTop;
  list.replaceChildren(...saved.map(song => {
    const item = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button";
    open.className = "saved-song";
    open.dataset.song = songKey(song);
    const title = document.createElement("span");
    title.className = "saved-song-title";
    title.textContent = song.title;
    const tags = document.createElement("span");
    tags.className = "song-tags";
    for (const [label, available] of [
      ["Piano tab", song.files.piano],
      ["Chord sheet", song.files.chords],
      ["MP3", audioKeys.has(songKey(song)) || audioFallback.has(songKey(song))],
    ]) {
      if (!available) continue;
      const tag = document.createElement("span");
      tag.className = "song-tag";
      tag.textContent = label;
      tags.append(tag);
    }
    open.append(title, tags);
    open.addEventListener("click", () => reopen(song, open));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-song";
    remove.textContent = "Delete";
    remove.setAttribute("aria-label", "Delete " + song.title);
    remove.addEventListener("click", () => askToDelete([song], false));
    item.append(open, remove);
    return item;
  }));
  list.scrollTop = scroll;
  if (focus) list.querySelector('[data-song="' + CSS.escape(focus) + '"]')?.focus({ preventScroll: true });
}

function isSavedSong(song) {
  // Migrated standalone scores reused their file ID as their song ID.
  return Object.values(song.files).some(record => record.score_id !== song.song_id);
}

function refresh() {
  const request = ++refreshNumber;
  const scope = owner;
  const perform = async () => {
    if (request !== refreshNumber) return;
    await Promise.all([loadLocalDeletions(device), scope !== device && loadLocalDeletions(scope)]);
    const [guest, audioKeys] = await Promise.all([cachedRecords(device), savedAudioKeys()]);
    const publish = (records, message, syncing = false) => {
      if (request === refreshNumber && scope === owner) render([...guest, ...records], audioKeys, message, syncing);
    };
    if (scope === device) {
      publish([], cloudStatus);
      return;
    }
    const local = await cachedRecords(scope);
    publish(local, "Checking Alex OS…", true);
    try {
      await syncDeletions(scope);
      for (const record of local.filter(entry => entry.pending && !isDeleted(entry))) {
        if (scope !== owner) return;
        await upload(record);
      }
      const remote = await remoteRecords(scope);
      if (scope !== owner) return;
      await cacheMetadata(remote);
      await syncEdits(scope, remote);
      const combined = new Map(remote.map(record => [recordKey(record), record]));
      for (const record of await cachedRecords(scope)) {
        if (record.pending || !combined.has(recordKey(record))) combined.set(recordKey(record), record);
      }
      publish([...combined.values()], "Synced with Alex OS.");
    } catch {
      publish(await cachedRecords(scope), "Sync is unavailable. Songs saved on this device are still available.");
    }
  };
  refreshing = refreshing.then(perform, perform);
  return refreshing;
}

async function scoreFile(record) {
  if (!record) return;
  let bytes = await localBytes(record);
  if (!bytes && owner === record.owner && owner !== device) {
    const { data, error } = await client.from(table).select("file_base64")
      .eq("owner_id", record.owner).eq("song_id", record.song_id).eq("kind", record.kind)
      .eq("score_id", record.score_id).single();
    if (error) throw error;
    const binary = atob(data.file_base64);
    const decoded = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) decoded[index] = binary.charCodeAt(index);
    bytes = decoded.buffer;
    if (owner === record.owner) {
      await transaction(["files"], "readwrite",
        tx => tx.objectStore("files").put({ score_id: record.score_id, bytes }, entryKey(record))).catch(() => {});
    }
  }
  if (!bytes) throw new Error("Missing file.");
  return new File([bytes], record.filename);
}

let openNumber = 0;

async function show(song, imported) {
  const request = ++openNumber;
  const scope = owner;
  const keepAudio = Boolean(imported && active && songKey(active) === songKey(song));
  const [piano, chords, audio, pianoEdits, chordEdits] = await Promise.allSettled([
    imported?.kind === "piano" ? imported : scoreFile(song.files.piano),
    imported?.kind === "chords" ? imported : scoreFile(song.files.chords),
    keepAudio ? undefined : mp3For(song),
    editsFor(song.files.piano),
    editsFor(song.files.chords),
  ]);
  if (request !== openNumber || scope !== owner) return false;
  const isCurrent = () => request === openNumber && scope === owner && !isDeleted(song);
  if (!await reader.showSong({ title: song.title, piano: piano.value, chords: chords.value,
    audio: audio.value, preferred: imported?.kind, isCurrent, keepAudio,
    savedEdits: { piano: pianoEdits.value ?? new Map(), chords: chordEdits.value ?? new Map() } })) return false;
  active = song;
  unattachedAudio = undefined;
  if (piano.status === "rejected" || chords.status === "rejected") {
    reader.setMessage("One score file could not be reopened. Reconnect to Alex OS and try again.");
  }
  return true;
}

async function reopen(song, open) {
  open.disabled = true;
  try {
    if (await show(song)) dialog.close();
  } catch {
    status.textContent = "Could not reopen this song. If it is on another device, reconnect and try again.";
  } finally {
    open.disabled = false;
  }
}

function availableSongs() {
  return active && !isDeleted(active) && !current.some(song => songKey(song) === songKey(active)) ? [active, ...current] : current;
}

function populateChooser(preferred = destination.value) {
  const songs = availableSongs();
  destination.replaceChildren(new Option("New song", ""), ...songs.map(song => new Option(song.title, songKey(song))));
  destination.value = songs.some(song => songKey(song) === preferred) ? preferred : "";
  updateChooser();
}

function updateChooser() {
  const song = availableSongs().find(candidate => songKey(candidate) === destination.value);
  songNameField.hidden = Boolean(song);
  songName.disabled = Boolean(song);
  songName.required = !song;
  submit.textContent = song?.files[pendingImport?.kind] ? "Replace file" : "Add to song";
  songStatus.textContent = "";
}

function chooseSong(parsed) {
  if (submit.disabled) return;
  pendingImport = parsed;
  get("song-file-name").textContent = parsed.filename;
  songName.value = parsed.name.slice(0, 160);
  populateChooser(active ? songKey(active) : "");
  if (!chooser.open) chooser.showModal();
  refresh();
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (!pendingImport || submit.disabled) return;
  const scope = owner;
  const imported = pendingImport;
  const target = availableSongs().find(song => songKey(song) === destination.value);
  const title = target?.title ?? songName.value.trim();
  if (!title) {
    songStatus.textContent = "Enter a song name.";
    return;
  }
  const normalizedTitle = value => value.normalize("NFKC").trim().toLowerCase();
  if (!target && current.some(song => isSavedSong(song) && normalizedTitle(song.title) === normalizedTitle(title))) {
    songStatus.textContent = "That song is already saved. Select it from the list to add this file.";
    return;
  }
  submit.disabled = true;
  cancel.disabled = true;
  try {
    const digest = await crypto.subtle.digest("SHA-256", await new Blob([
      imported.kind, "\0", imported.filename, "\0", imported.bytes,
    ]).arrayBuffer());
    if (scope !== owner || pendingImport !== imported || (target && isDeleted(target))) return;
    const score_id = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
    const song_id = target?.song_id ?? crypto.randomUUID().replaceAll("-", "");
    const songOwner = target?.owner ?? scope;
    const record = { owner: songOwner, song_id, title, kind: imported.kind, score_id,
      filename: imported.filename, pending: songOwner !== device, saved_at: new Date().toISOString() };
    const song = { owner: songOwner, song_id, title, saved_at: record.saved_at,
      files: { ...target?.files, [record.kind]: record } };
    const saved = await persist(record, imported.bytes);
    const audioSaved = !unattachedAudio || await saveMp3(song, unattachedAudio);
    if (scope !== owner || pendingImport !== imported) return;
    pendingImport = undefined;
    chooser.close();
    if (await show(song, imported)) {
      dialog.close();
      if (!saved || !audioSaved) {
        reader.setMessage(!audioSaved ? "The MP3 could not be saved on this device. It is still available for this session."
          : "Browser storage is unavailable. The score is available for this session.");
      }
    }
    refresh();
  } catch {
    songStatus.textContent = "Could not save this song. Try again.";
  } finally {
    submit.disabled = false;
    cancel.disabled = false;
  }
});

destination.addEventListener("change", updateChooser);
cancel.addEventListener("click", () => chooser.close());
chooser.addEventListener("cancel", event => { if (submit.disabled) event.preventDefault(); });
chooser.addEventListener("close", () => { pendingImport = undefined; });

get("saved-scores").addEventListener("click", () => {
  list.replaceChildren();
  status.hidden = false;
  status.textContent = "Loading saved songs…";
  deleteAll.hidden = true;
  refresh();
});

function clearLoadedSong() {
  openNumber++;
  active = undefined;
  unattachedAudio = undefined;
  reader.clearSong();
}

function askToDelete(songs, all) {
  if (!songs.length) return;
  removal = { songs, all, scope: owner };
  get("delete-song-title").textContent = all ? "Delete all songs?" : "Delete song?";
  get("delete-song-description").textContent = all
    ? "Remove all available songs and their associated files from Saved?"
    : "Remove " + songs[0].title + " and its associated files from Saved?";
  confirmDelete.textContent = all ? "Delete all" : "Delete song";
  deleteDialog.showModal();
}

deleteAll.addEventListener("click", () => askToDelete(current, true));
cancelDelete.addEventListener("click", () => deleteDialog.close());
deleteDialog.addEventListener("cancel", event => { if (confirmDelete.disabled) event.preventDefault(); });
confirmDelete.addEventListener("click", async () => {
  if (!removal || removal.scope !== owner || confirmDelete.disabled) return;
  const { songs, all } = removal;
  const ids = new Map();
  for (const song of songs) {
    ids.set(songKey(song), { owner: song.owner, song_id: song.song_id, pending: song.owner !== device });
    if (song.owner !== device) {
      ids.set(songKey({ owner: device, song_id: song.song_id }), { owner: device, song_id: song.song_id, pending: false });
    }
  }
  confirmDelete.disabled = true;
  cancelDelete.disabled = true;
  try {
    openNumber++;
    const persisted = await saveDeletions([...ids.values()]);
    if (all || (active && isDeleted(active))) clearLoadedSong();
    deleteDialog.close();
    await refresh();
    if (!persisted) status.textContent = "Browser storage is unavailable. The removal is visible for this session.";
  } finally {
    confirmDelete.disabled = false;
    cancelDelete.disabled = false;
  }
});

syncDevice.addEventListener("click", async () => {
  const scope = owner;
  const songs = current.filter(song => song.owner === device && isSavedSong(song));
  syncDevice.disabled = true;
  try {
    for (const song of songs) {
      const copy = { ...song, owner: scope, files: {} };
      const audio = await mp3For(song);
      if (scope !== owner) return;
      if (audio) await saveMp3(copy, audio);
      for (const record of Object.values(song.files)) {
        const bytes = await localBytes(record);
        if (scope !== owner) return;
        if (!bytes) continue;
        const copied = { ...record, owner: scope, pending: true };
        copy.files[record.kind] = copied;
        await persist(copied, bytes);
        for (const row of await localEdits("file", editFileKey(record))) {
          if (scope !== owner) return;
          await saveEdit({ ...row, owner: scope, pendingOwner: scope });
        }
      }
      if (active && songKey(active) === songKey(song)) active = copy;
    }
    await refresh();
  } finally {
    syncDevice.disabled = false;
  }
});

reader.connect({
  chooseSong,
  async rememberEdit(kind, field, value) {
    const record = active?.files[kind];
    if (!record || isDeleted(record) || (record.owner !== device && record.owner !== owner)) return false;
    const { owner: scope, song_id, score_id } = record;
    const pendingOwner = scope === device ? undefined : scope;
    const saved = await saveEdit({ owner: scope, song_id, kind, score_id, field, value,
      updated_at: new Date().toISOString(), pendingOwner });
    if (pendingOwner) refresh();
    return saved;
  },
  async rememberAudio(file) {
    if (!active) {
      unattachedAudio = file;
      return;
    }
    const song = active;
    if (!await saveMp3(song, file) && active === song) {
      reader.setMessage("The MP3 could not be saved on this device. It is still available for this session.");
    }
  },
});
window.addEventListener("online", refresh);
window.addEventListener("focus", () => { if (dialog.open || chooser.open) refresh(); });

async function startCloud() {
  client = await connectAlexOs();
  client.auth.onAuthStateChange((_event, session) => {
    const next = session?.user?.id ?? device;
    if (next !== owner) {
      openNumber++;
      if (active && active.owner !== device) clearLoadedSong();
      current = [];
      list.replaceChildren();
      if (chooser.open) chooser.close();
      if (deleteDialog.open) deleteDialog.close();
    }
    owner = next;
    cloudStatus = next === device ? "Sign in from Alex OS home to sync songs across devices." : "Connecting to Alex OS…";
    setTimeout(refresh, 0);
  });
}

startCloud().catch(() => {
  cloudStatus = "Alex OS is unavailable. Songs are saved on this device.";
  refresh();
});
get("saved-scores").click();
