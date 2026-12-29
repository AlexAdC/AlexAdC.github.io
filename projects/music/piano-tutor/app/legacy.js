// Reads songs saved by the first Piano Tab Reader and turns them into the new format.
import { readMidi, findSections, parseRanges, U } from "./music.js";

const NAME = "alex-os.piano-scores";
const saved = files => Object.values(files).some(r => r.score_id !== r.song_id);
async function openOld() {
  if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === NAME)) return null;
  return new Promise(resolve => {
    const q = indexedDB.open(NAME); let fresh = false;
    q.onupgradeneeded = () => { fresh = true; q.transaction.abort(); };
    q.onsuccess = () => resolve(q.result); q.onerror = () => resolve(null); q.onblocked = () => { if (!fresh) resolve(null); };
  });
}
export async function readLegacyDevice(owner) {
  const db = await openOld(), none = { songs: [], deleted: new Set() }; if (!db) return none;
  try {
    const has = n => db.objectStoreNames.contains(n); if (!has("songFiles")) return none;
    const all = (n, keys) => !has(n) ? Promise.resolve([]) : new Promise((ok, no) => { const s = db.transaction(n).objectStore(n), q = keys ? s.getAllKeys() : s.getAll(); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const get = (n, k) => new Promise((ok, no) => { const q = db.transaction(n).objectStore(n).get(k); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
    const deleted = new Set((await all("deletedSongs")).filter(r => r.owner === owner).map(r => r.song_id)), edits = await all("scoreEdits"), audio = (await all("audio", true)).map(k => k.join(":")), groups = new Map();
    for (const r of await all("songFiles")) if (r.owner === owner && !deleted.has(r.song_id)) { if (!groups.has(r.song_id)) groups.set(r.song_id, {}); groups.get(r.song_id)[r.kind] = r; }
    const songs = [];
    for (const [id, files] of groups) {
      if (!saved(files)) continue; const got = {};
      for (const [kind, r] of Object.entries(files)) { const b = await get("files", [r.owner, r.song_id, r.kind]); if (b?.score_id === r.score_id) got[kind] = { name: r.filename, bytes: b.bytes, edits: edits.filter(e => e.owner === owner && e.song_id === id && e.kind === kind && e.score_id === r.score_id) }; }
      const mp3 = audio.includes(owner + ":" + id) ? await get("audio", [owner, id]) : null, first = Object.values(files)[0];
      if (Object.keys(got).length === Object.keys(files).length) songs.push({ ...entry(id, first.title, Object.values(files).map(r => r.saved_at).sort().at(-1), got, mp3), pending: Object.values(files).some(r => r.pending) });
      else if (mp3) songs.push({ id, audio: mp3 });
    }
    return { songs, deleted };
  } finally { db.close(); }
}
export async function readLegacyCloud(client, owner, wanted) {
  const data = [];
  for (let offset = 0; ; offset += 500) {
    const { data: page, error } = await client.from("alex_os_song_files")
      .select("song_id,title,kind,score_id,filename,saved_at").eq("owner_id", owner)
      .order("song_id").order("kind").range(offset, offset + 499);
    if (error) throw error;
    data.push(...page);
    if (page.length < 500) break;
  }
  const groups = new Map(); for (const r of data) if (wanted(r.song_id)) { if (!groups.has(r.song_id)) groups.set(r.song_id, {}); groups.get(r.song_id)[r.kind] = r; }
  const songs = [];
  for (const [id, files] of groups) {
    if (!saved(files)) continue; const got = {};
    for (const [kind, r] of Object.entries(files)) {
      const a = await client.from("alex_os_song_files").select("file_base64").eq("owner_id", owner).eq("song_id", id).eq("kind", kind).single(); if (a.error) throw a.error;
      const e = await client.from("alex_os_song_file_edits").select("field,value").eq("owner_id", owner).eq("song_id", id).eq("kind", kind).eq("score_id", r.score_id);
      got[kind] = { name: r.filename, bytes: Uint8Array.from(atob(a.data.file_base64), c => c.charCodeAt(0)).buffer, edits: e.data || [] };
    }
    songs.push(entry(id, Object.values(files)[0].title, Object.values(files).map(r => r.saved_at).sort().at(-1), got));
  }
  return { songs, ids: new Set(data.map(r => r.song_id)) };
}
const entry = (id, title, at, got, audio) => ({ id, at, audio, build: () => convert(id, title, got) });

export function convert(id, title, got) {
  const doc = { v: 1, id, title, bpm: 100, beats: 4, sections: [] }, files = {};
  if (got.chords) files.sheet = { name: got.chords.name, bytes: editedSheet(got.chords) };
  if (got.piano) {
    files.piano = { name: got.piano.name, bytes: got.piano.bytes };
    try {
      const midi = readMidi(got.piano.bytes.slice(0)), own = got.piano.edits.find(e => e.field === "practice-sections" && e.value); let list;
      try { list = own && parseRanges(own.value, midi.bars.length); } catch { /* use the automatic sections */ }
      list ||= findSections(midi).sections; const edits = pianoEdits(got.piano.edits, midi);
      doc.bpm = Math.round(midi.bars[0].bpm); doc.beats = midi.bars[0].num;
      doc.sections = list.map(s => ({ id: s.name + "-" + s.from, name: s.name, piano: { from: s.from, to: s.to, edits: Object.fromEntries(Object.entries(edits).filter(([k]) => { const b = +k.split("|")[1]; return b >= s.from && b <= s.to; })) } }));
    } catch { doc.sections = [{ id: "song", name: "Full song", piano: {} }]; }
  }
  return { doc, files };
}
function editedSheet({ name, bytes, edits }) {
  const lines = edits.filter(e => /^line:\d+$/.test(e.field)); if (!lines.length) return bytes;
  const head = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength)); let text = new TextDecoder(head[0] === 255 && head[1] === 254 ? "utf-16le" : "utf-8").decode(bytes); if (text.includes("\uFFFD")) text = new TextDecoder("windows-1252").decode(bytes);
  const rows = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n"), n = t => t.toLowerCase().replace(/[\W_]+/g, " ").trim(), title = name.replace(/\.(?:txt|tab)$/i, "").replace(/_/g, " ").trim();
  const blank = () => { while (rows.length && !rows[0].trim()) rows.shift(); }; blank(); if (rows.length && n(rows[0]) === n(title)) rows.shift(); blank();
  for (const e of lines) { const i = +e.field.slice(5) - 1; if (i < rows.length) rows[i] = e.value; }
  return new TextEncoder().encode(rows.join("\n")).buffer;
}
/* the old app numbered positions by a grid that changed from bar to bar */
function pianoEdits(edits, midi) {
  const out = {}, notes = midi.parts.filter(p => !p.drum).flatMap(p => p.notes), semis = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const pianos = midi.parts.filter(p => !p.drum && p.program <= 7), use = pianos.length ? pianos.flatMap(p => p.notes) : notes;
  for (const e of edits) {
    const m = /^(rh|lh|chord):(\d+):(\d+)$/.exec(e.field); if (!m) continue; const b = midi.bars[m[2] - 1]; if (!b) continue;
    const hits = use.filter(n => n.tick >= b.start && n.tick < b.stop), off = (n, g) => { const s = (n.tick - b.start) / midi.division * g; return Math.abs(s - Math.round(s)) / g > .045; }, grid = [4, 6, 8, 12].find(g => hits.every(n => !off(n, g))) || 12;
    const at = Math.round(m[3] * U / grid);
    if (m[1] === "chord") { out["C|" + m[2] + "|" + at] = e.value; continue; }
    const list = e.value.trim().split(/[\s,]+/).filter(Boolean).map(x => { const q = /^([a-g])([#♯b♭]?)(-?\d+)$/i.exec(x); return q ? (+q[3] + 1) * 12 + semis[q[1].toUpperCase()] + (!q[2] ? 0 : /[#♯]/.test(q[2]) ? 1 : -1) : null; });
    if (!list.includes(null)) out[m[1][0] + "|" + m[2] + "|" + at] = list.sort((a, b) => a - b);
  }
  return out;
}
