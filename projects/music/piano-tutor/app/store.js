// Songs live in this browser first and sync to Alex OS (Supabase) when signed in.
// A song is one small document. Its MIDI, Guitar Pro and text files sync too, stored once under a name made
// from their contents. Recordings (MP3) never leave the device they were added on.
import { connectAlexOs } from "./cloud.js";
import { readLegacyDevice, readLegacyCloud } from "./legacy.js";

const TABLE = "alex_os_practice_songs", FILES = "alex_os_practice_files", DEVICE = "device";
const memory = { songs: new Map(), files: new Map() };
let client, owner = DEVICE, notify = () => {}, running, again = false, timer;
let status = "Connecting to Alex OS…";
const db = new Promise(resolve => {
  try {
    const q = indexedDB.open("alex-os.songs", 1);
    q.onupgradeneeded = () => { q.result.createObjectStore("songs", { keyPath: ["owner", "id"] }); q.result.createObjectStore("files", { keyPath: ["owner", "f"] }); };
    q.onsuccess = () => { q.result.onversionchange = () => q.result.close(); resolve(q.result); };
    q.onerror = q.onblocked = () => resolve(null);
  } catch { resolve(null); }
});
const run = async (store, mode, act) => { const d = await db; if (!d) throw new Error("No browser storage"); return new Promise((ok, no) => { const tx = d.transaction(store, mode), q = act(tx.objectStore(store)); tx.oncomplete = () => ok(q?.result); tx.onabort = tx.onerror = () => no(tx.error); }); };
const mine = who => IDBKeyRange.bound([who], [who, []]);
const key = (o, id) => o + ":" + id;

async function putSong(row) {
  try { await run("songs", "readwrite", s => s.put(row)); memory.songs.delete(key(row.owner, row.id)); return true; }
  catch { memory.songs.set(key(row.owner, row.id), row); return false; }
}
async function rows(who = owner) {
  const list = new Map((await run("songs", "readonly", s => s.getAll(mine(who))).catch(() => [])).map(r => [r.id, r]));
  for (const r of memory.songs.values()) if (r.owner === who) list.set(r.id, r);
  return [...list.values()];
}
const row = async (id, who = owner) => memory.songs.get(key(who, id)) ?? run("songs", "readonly", s => s.get([who, id])).catch(() => undefined);

export const newId = () => crypto.randomUUID().replaceAll("-", "");
export const state = () => ({ status, owner, signedIn: owner !== DEVICE, canSignIn: Boolean(client) && owner === DEVICE });
export async function songs() { return (await rows()).filter(r => !r.deleted).sort((a, b) => b.at.localeCompare(a.at)).map(r => r.doc); }
export async function deviceSongs() { return owner === DEVICE ? [] : (await rows(DEVICE)).filter(r => !r.deleted).map(r => r.doc); }
export async function save(doc, at = new Date().toISOString()) {
  const kept = await putSong({ owner, id: doc.id, doc: structuredClone(doc), at, dirty: owner !== DEVICE, deleted: false });
  later(); return kept;
}
export async function remove(id) {
  const r = await row(id); if (!r) return;
  await putSong({ ...r, deleted: true, dirty: r.owner !== DEVICE, at: new Date().toISOString() });
  if (r.owner === owner) await dropFiles(r.doc);
  later();
}
export const fileIds = doc => [doc.sheet, doc.full, doc.drums, ...(doc.sections || []).flatMap(s => [s.piano, s.guitar])].filter(Boolean).map(x => x.f);

export async function putFile(file, who = owner) {
  const bytes = file instanceof Blob ? await file.arrayBuffer() : file.bytes;
  const f = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(b => b.toString(16).padStart(2, "0")).join("");
  const have = await getLocal(f, who); if (!have) await keep({ owner: who, f, bytes, sent: false });
  return { f, name: file.name.slice(0, 200) };
}
async function keep(rec) {
  try {
    await run("files", "readwrite", s => s.put(rec));
    memory.files.delete(key(rec.owner, rec.f));
    return true;
  } catch {
    memory.files.set(key(rec.owner, rec.f), rec);
    return false;
  }
}
const getLocal = (f, who) => Promise.resolve(memory.files.get(key(who, f)) ?? run("files", "readonly", s => s.get([who, f])).catch(() => undefined));
export async function getFile(ref) {
  const who = owner, have = await getLocal(ref.f, who); if (have) return have.bytes;
  if (who === DEVICE || !client) throw new Error("“" + ref.name + "” is on another device. Sign in from Alex OS to get it.");
  const { data, error } = await client.from(FILES).select("file_base64").eq("owner_id", who).eq("file_id", ref.f).single();
  if (error || !data) throw new Error("“" + ref.name + "” could not be downloaded. Check the connection and open the song again.");
  const bytes = decode(data.file_base64); await keep({ owner: who, f: ref.f, bytes, sent: true }); return bytes;
}
const encode = bytes => { const u = new Uint8Array(bytes), out = []; for (let i = 0; i < u.length; i += 24576) out.push(btoa(String.fromCharCode(...u.subarray(i, i + 24576)))); return out.join(""); };
const decode = text => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer;

/* recordings: one of each kind per song, only on this device */
export const KINDS = ["full", "piano", "guitar", "vocals"];
const mp3 = (id, kind) => "mp3:" + id + ":" + kind, older = id => "mp3:" + id;
export async function putAudio(id, kind, file, who = owner) {
  const bytes = file instanceof Blob ? await file.arrayBuffer() : file.bytes;
  const kept = await keep({ owner: who, f: mp3(id, kind), name: file.name, bytes, sent: true });
  navigator.storage?.persist?.().catch(() => {});
  return kept;
}
export const getAudio = async (id, kind, who = owner) => await getLocal(mp3(id, kind), who) ?? (kind === "full" ? getLocal(older(id), who) : undefined);
export async function audioHere(id) { const l = await Promise.all(KINDS.map(k => getAudio(id, k))); return KINDS.filter((_, i) => l[i]); }
export async function dropAudio(id, kind, who = owner) { for (const f of kind ? [mp3(id, kind), ...(kind === "full" ? [older(id)] : [])] : [older(id), ...KINDS.map(k => mp3(id, k))]) { memory.files.delete(key(who, f)); await run("files", "readwrite", s => s.delete([who, f])).catch(() => {}); } }

async function dropFiles(doc) {
  const who = owner;
  if (doc.id) await dropAudio(doc.id, null, who);
  const used = new Set((await rows(who)).filter(r => !r.deleted).flatMap(r => fileIds(r.doc)));
  const gone = fileIds(doc).filter(f => !used.has(f));
  for (const f of gone) { memory.files.delete(key(who, f)); await run("files", "readwrite", s => s.delete([who, f])).catch(() => {}); }
}
export async function moveDeviceSongs() {
  const who = owner; if (who === DEVICE) return;
  for (const r of (await rows(DEVICE)).filter(x => !x.deleted)) {
    if (who !== owner) return;
    const cached = await row(r.id, who);
    if (cached?.deleted) continue;
    for (const f of new Set(fileIds(r.doc))) {
      const file = await getLocal(f, DEVICE);
      if (file && !await getLocal(f, who) && !await keep({ ...file, owner: who, sent: false })) {
        throw new Error("This browser could not store the copied files. Your original song is still on this device.");
      }
    }
    for (const k of KINDS) {
      const rec = await getAudio(r.id, k, DEVICE);
      if (rec && !await getAudio(r.id, k, who) && !await keep({ ...rec, f: mp3(r.id, k), owner: who })) {
        throw new Error("This browser could not store the copied recording. Your original song is still on this device.");
      }
    }
    if (!cached && !await putSong({ ...r, owner: who, dirty: true })) {
      throw new Error("This browser could not store the copied song. Your original song is still on this device.");
    }
    if (who === owner) await putSong({ ...r, deleted: true });
  }
  await sync();
}

/* ---------- sync ---------- */
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 1200); };
const say = text => { status = text; notify({ status: true }); };
const time = t => Date.parse(t);
export function sync() { if (running) { again = true; return running; } running = go().finally(() => { running = null; if (again) { again = false; sync(); } }); return running; }
async function go() {
  const who = owner; if (who === DEVICE || !client) return;
  const checkAccount = () => { if (who !== owner) throw { gone: true }; };
  const ok = r => { checkAccount(); if (r.error) throw r.error; return r.data; };
  const pullSong = async r => {
    if (r.deleted) await dropAudio(r.song_id, null, who);
    await putSong({ owner: who, id: r.song_id, doc: r.doc, at: r.updated_at, dirty: false, deleted: r.deleted });
  };
  let changed = false;
  try {
    say("Syncing…");
    const remote = [];
    for (let n = 0; ; n += 500) { const d = ok(await client.from(TABLE).select("song_id,updated_at,deleted").eq("owner_id", who).order("song_id").range(n, n + 499)); remote.push(...d); if (d.length < 500) break; }
    const local = new Map((await rows(who)).map(r => [r.id, r]));
    const pull = remote.filter(r => {
      const cached = local.get(r.song_id);
      return !cached || (r.deleted && !cached.deleted) || time(r.updated_at) > time(cached.at);
    });
    for (let n = 0; n < pull.length; n += 20) {
      const d = ok(await client.from(TABLE).select("song_id,doc,updated_at,deleted").eq("owner_id", who).in("song_id", pull.slice(n, n + 20).map(r => r.song_id)));
      for (const r of d) {
        const now = await row(r.song_id, who);
        if (now && !(r.deleted && !now.deleted) && time(now.at) >= time(r.updated_at)) continue;
        await pullSong(r);
        changed = true;
      }
    }
    let problem = "";
    try {
      if (await importOld(who, new Set([...remote.map(r => r.song_id), ...local.keys()]))) changed = true;
    } catch (error) {
      console.warn("Earlier songs could not be loaded:", error.message);
      problem = "Some songs from the previous reader could not be brought over yet.";
    }
    for (const r of (await rows(who)).filter(x => x.dirty)) {
      checkAccount();
      if (!r.deleted) {
        const files = await Promise.all([...new Set(fileIds(r.doc))].map(f => getLocal(f, who)));
        if (files.some(file => file?.bytes.byteLength > 20 * 1024 * 1024)) {
          problem = "A file in “" + r.doc.title + "” exceeds 20 MB. This version of the song is saved on this device.";
          continue;
        }
        for (const file of files) {
          if (!file || file.sent) continue;
          checkAccount();
          ok(await client.from(FILES).upsert({ owner_id: who, file_id: file.f, file_base64: encode(file.bytes) },
            { onConflict: "owner_id,file_id", ignoreDuplicates: true }));
          await keep({ ...file, sent: true });
        }
      }
      checkAccount();
      const saved = ok(await client.from(TABLE).upsert({
        owner_id: who, song_id: r.id, title: r.doc.title.trim().slice(0, 160) || "Untitled song",
        doc: r.deleted ? {} : r.doc, deleted: r.deleted, updated_at: r.at
      }, { onConflict: "owner_id,song_id" }).select("updated_at").maybeSingle());
      const now = await row(r.id, who);
      if (now?.at !== r.at) continue;
      if (saved) {
        await putSong({ ...now, dirty: false });
      } else {
        const newest = ok(await client.from(TABLE).select("song_id,doc,updated_at,deleted")
          .eq("owner_id", who).eq("song_id", r.id).single());
        if ((await row(r.id, who))?.at !== r.at) continue;
        await pullSong(newest);
        changed = true;
      }
    }
    checkAccount();
    status = problem || "Synced with Alex OS.";
  } catch (e) {
    if (e?.gone) return; console.warn("Sync stopped:", e?.message || e);
    const missing = ["PGRST205", "42P01"].includes(e?.code);
    status = "Sync is unavailable. Songs are saved on this device.";
    if (missing && await importOld(who, new Set((await rows(who)).map(r => r.id))).catch(() => false)) changed = true;
  }
  notify({ status: true, songs: changed });
}

/* ---------- songs from the first Piano Tab Reader. Their old records are only read, never changed ---------- */
const DONE = "alex-os.songs.imported";
const flags = () => { try { return JSON.parse(localStorage.getItem(DONE)) || {}; } catch { return {}; } };
const flag = id => { try { localStorage.setItem(DONE, JSON.stringify({ ...flags(), [id]: 1 })); } catch { /* checked again next time */ } };
const imported = new Set();
async function importOld(who, known) {
  if (imported.has(who)) return false;
  let changed = false; const seen = flags();
  const device = await readLegacyDevice(who).catch(() => ({ songs: [], deleted: new Set() }));
  const cloud = who === DEVICE || !client ? null : await readLegacyCloud(client, who, id => !known.has(id) && !device.deleted.has(id));
  if (cloud?.ids) device.songs = device.songs.filter(s => s.pending || cloud.ids.has(s.id)); // deleted on another device
  const byId = new Map(); for (const s of [...device.songs, ...(cloud?.songs || [])]) byId.set(s.id, { ...byId.get(s.id), ...s, audio: s.audio ?? byId.get(s.id)?.audio });
  for (const s of byId.values()) {
    if (who !== owner) break;
    if (!known.has(s.id) && s.build) {
      const { doc, files } = s.build(); for (const [slot, file] of Object.entries(files)) { const ref = await putFile(file, who); if (slot === "sheet") doc.sheet = ref; if (slot === "piano") { doc.full = ref; doc.sections.forEach(x => { x.piano = { ...x.piano, ...ref }; }); } }
      await putSong({ owner: who, id: s.id, doc, at: new Date(s.at).toISOString(), dirty: who !== DEVICE, deleted: false }); changed = true;
    }
    const mark = who + ":" + s.id; // recordings stay where they are, so each device keeps the ones it has
    if (s.audio && !seen[mark]) { const r = await row(s.id, who); if (r && !r.deleted) { await putAudio(s.id, "full", s.audio, who); if (!r.doc.recs?.full && !r.doc.audio) { r.doc.recs = { ...r.doc.recs, full: { name: s.audio.name || "Recording.mp3", offset: 0 } }; await putSong({ ...r, at: new Date().toISOString(), dirty: who !== DEVICE }); } changed = true; } flag(mark); }
  }
  if (who === owner) imported.add(who);
  return changed;
}

export async function start(onChange) {
  notify = onChange;
  if (await importOld(DEVICE, new Set((await rows(DEVICE)).map(r => r.id))).catch(() => false)) notify({ songs: true });
  addEventListener("online", () => sync()); document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
  try {
    client = await connectAlexOs();
    client.auth.onAuthStateChange((_e, session) => {
      const next = session?.user?.id ?? DEVICE; const moved = next !== owner; owner = next;
      if (owner === DEVICE) status = "Songs are saved on this device. Sign in to sync them.";
      else if (moved) status = "Checking Alex OS…";
      if (moved || owner === DEVICE) notify({ songs: true, status: true, account: moved });
      if (moved) setTimeout(sync, 0);
    });
  } catch { say("Alex OS cannot be reached. Songs are saved on this device."); }
}
