// Piano and Guitar Tutor. Learn: one section at a time. Practice: the whole song over a backing track.
import * as M from "./music.js";
import * as store from "./store.js?v=2";
import { layout, draw } from "./draw.js";
import { Player, click, note, drum, loadKit, DRUM_SOUNDS, previewDrum } from "./player.js?v=3";
import { midiNoteReader, noteReader } from "./live-notes.js";

const $ = q => document.querySelector(q), app = $("#app"), dlg = $("#dlg"), audioEl = $("#audio");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";"), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const HOME = "../../../index.html", MUSIC = "../index.html";
const titleIcon = '<img class="app-icon app-title-icon" src="../../../assets/app-icons/piano-tab.svg" width="36" height="36" alt="">';

/* ---------- settings kept on this device ---------- */
const KEY = "piano-tab-reader.settings", P = { inst: "piano", view: "tab", metro: true, hear: true, loop: true, count: 1, lpct: 100, ppct: 100, src: "drums", auto: true, early: 1, size: 1, drumSounds: {} };
try { Object.assign(P, JSON.parse(localStorage.getItem(KEY)) || {}); } catch { /* defaults */ }
const keepSettings = () => { try { localStorage.setItem(KEY, JSON.stringify(P)); } catch { /* not saved */ } };

let scr = "library", list = [], doc = null, sec = 0, editing = false, request = 0, message = "";
let learn = null, prac = null;
let recordingRequest = 0;
const parsed = new Map();

/* ---------- small pieces of screen ---------- */
const btn = (a, t, o = {}) => `<button type="button" data-a="${a}"${o.v != null ? ` data-v="${esc(o.v)}"` : ""}${o.p != null ? ` aria-pressed="${!!o.p}"` : ""} class="${o.c || ""}"${o.l ? ` aria-label="${esc(o.l)}"` : ""}>${t}</button>`;
const seg = (a, items, cur, l) => `<div class="seg" role="group" aria-label="${l}">${items.map(([v, t, c]) => btn(a, t, { v, p: v === cur, c: c || "" })).join("")}</div>`;
const pct = () => (scr === "learn" ? P.lpct : P.ppct);
const LIMIT = { learn: [40, 150], practice: [50, 200] };
const tempoBox = () => `<div class="tempo">${btn("slow", "−", { c: "sq", l: "Slower by 5%" })}<output id="tempo"></output>${btn("fast", "+", { c: "sq", l: "Faster by 5%" })}<input id="speed" type="range" min="${LIMIT[scr][0]}" max="${LIMIT[scr][1]}" step="5" value="${pct()}" aria-label="Speed">${btn("reset", "100%", { l: "Reset speed to 100%", c: "hide-s" })}</div>`;
const restart = () => btn("restart", ICON.start, { c: "sq again", l: "Back to the beginning" });
const noteStrip = '<div id="note-strip" class="note-strip" role="group" aria-label="Live notes" hidden><strong>Live notes</strong><span id="playing-notes"></span></div>';
const countBox = () => `<div class="lab">Count-in ${seg("count", [[0, "Off"], [1, "1 bar"], [2, "2"]], P.count, "Bars counted before the music starts")}</div>`;
const ICON = { start: '<svg width="20" height="20" aria-hidden="true"><path d="M2 1h4v18H2zM19 1v18L7 10z" fill="currentColor"/></svg>', play: '<svg width="18" height="20" viewBox="0 0 18 20" aria-hidden="true"><path d="M2 1l15 9-15 9z" fill="currentColor"/></svg>', pause: '<svg width="16" height="20" aria-hidden="true"><path d="M1 1h5v18H1zM10 1h5v18h-5z" fill="currentColor"/></svg>', full: '<svg width="20" height="20" aria-hidden="true"><path d="M2 7V2h5M13 2h5v5M18 13v5h-5M7 18H2v-5" fill="none" stroke="currentColor" stroke-width="2.4"/></svg>' };
const CONTROL_GLYPHS = {
  learn: '<path d="M12 6v14m0-14c-2.5-2-5.5-2.5-9-1v13c3.5-1.5 6.5-1 9 2 2.5-3 5.5-3.5 9-2V5c-3.5-1.5-6.5-1-9 1Z"/>',
  piano: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 5v8m6-8v8M9 16v3m6-3v3"/><path d="M9 8v3m6-3v3" stroke-width="3"/>',
  guitar: '<path d="m14 11 5.5-5.5 2-1 .5 2-1 2-5.5 5.5a3 3 0 0 1-.7 3.9l-2.6 2.6a5.6 5.6 0 0 1-7.9-7.9L7 9.9a3 3 0 0 1 4.3 0Z"/><circle cx="10" cy="15" r="1.5"/><path d="m14 11-2.9 2.9"/>',
  tab: '<path d="M4 5h16M4 10h16M4 15h16M4 20h16"/><rect x="8" y="7" width="4" height="6" rx=".8" fill="currentColor"/><rect x="14" y="12" width="4" height="6" rx=".8" fill="currentColor"/>',
  sheet: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/><path d="M10 15V5l6-1v9"/><ellipse cx="8.5" cy="15" rx="1.6" ry="1.15" fill="currentColor"/><ellipse cx="14.5" cy="13" rx="1.6" ry="1.15" fill="currentColor"/>',
};
const control = (name, label) => {
  const icon = CONTROL_GLYPHS[name]
    ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CONTROL_GLYPHS[name]}</svg>`
    : ICON[name];
  return `<span class="icon-label">${icon}<span>${label}</span></span>`;
};
const say = text => { message = text; const m = $(".msg"); if (m) m.remove(); if (text) { const e = document.createElement("p"); e.className = "msg"; e.setAttribute("role", "alert"); e.innerHTML = `<span>${esc(text)}</span>${btn("hush", "Close")}`; ($(".top") || app.firstElementChild)?.after(e); relayout(); } };
function top() {
  const p = scr === "practice" && doc.sheet;
  return `<header class="top"><div>${btn("lib", "‹ Songs")}<h1>${esc(doc.title)}</h1></div>
 <div class="seg mode" role="group" aria-label="Song mode">${btn("scr", control("learn", "Learn"), { v: "learn", p: scr === "learn" })}${btn("scr", control("play", "Play"), { v: "practice", p: scr === "practice", l: "Play mode" })}</div>
 <div>${p ? btn("size", "A−", { v: -1, l: "Smaller lyrics" }) + btn("size", "Fit", { v: 0, p: P.size === 1, c: "tog", l: "Standard size" }) + btn("size", "A+", { v: 1, l: "Larger lyrics" }) + btn("full", ICON.full, { c: "sq", l: "Full screen on or off" }) + btn("timing", "Timing", { l: "Page timing" }) : ""}${btn("scr", "Files", { v: "files", p: scr === "files", c: "tog" })}</div></header>`;
}
function render() {
  if (player.on) player.pause(); player.pos = 0; app.className = ""; if (scr !== "learn") editing = false;
  document.title = (scr === "library" ? "" : doc.title + " · ") + "Piano and Guitar Tutor · Alex OS";
  ({ library: rLibrary, learn: rLearn, practice: rPractice, files: rFiles })[scr](); paintPlay(); paintTempo(); if (message) say(message);
}
const revealSection = () => $(".sections [data-a=sec][aria-pressed=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
const relayout = () => { if (scr === "learn") layoutLearn(); else if (scr === "practice") layoutSheet(); };
function paintPlay() { document.querySelectorAll("[data-a=play]").forEach(b => { const sq = b.classList.contains("sq"); b.innerHTML = (player.on ? ICON.pause : ICON.play) + (sq ? "" : player.on ? "Pause" : "Play"); b.setAttribute("aria-label", player.on ? "Pause" : "Play"); }); if (!player.on) lamps(-1); }
const lamps = b => document.querySelectorAll(".beats i").forEach((e, i) => e.classList.toggle("on", i === b));
function nowBpm() { const m = scr === "learn" ? learn : prac; if (!m?.bars) return doc?.bpm || 100; return m.bars[Math.min(m.bars.length - 1, player.bars === m.bars ? player.barAt(player.pos) : 0)].bpm * (m.k || 1); }
function paintTempo() { const o = $("#tempo"); if (!o || !doc) return; const t = `<b>${Math.round(nowBpm() * pct() / 100)} BPM</b><small>${pct()}% speed</small>`; if (o.innerHTML !== t) o.innerHTML = t; const r = $("#speed"); if (+r.value !== pct()) r.value = pct(); }

/* ---------- songs ---------- */
function rLibrary() {
  const s = store.state();
  app.innerHTML = `<main class="page"><div class="hd"><h1>${titleIcon}Piano and Guitar Tutor</h1><nav class="library-actions" aria-label="Piano and Guitar Tutor actions"><a class="btn" href="${HOME}">Alex OS</a><a class="btn" href="${MUSIC}">Music</a>${btn("drumsetup", "Drum sounds")}${btn("newsong", "Add song", { c: "go" })}</nav></div>
 <div class="sync"><span id="sync" role="status">${esc(s.status)}</span><a id="sync-sign-in" href="${HOME}#workspace-account"${s.canSignIn ? "" : " hidden"}>Sign in on Alex OS</a><span id="moves"></span></div>
 ${list.map(d => { const n = d.sections.length, has = [n ? n + (n === 1 ? " section" : " sections") + " to learn" : "", d.sheet && "chord sheet", Object.keys(tidy(d).recs).length && "recording", d.drums && "drums"].filter(Boolean).join(", "); return `<section class="song"><div><h2>${esc(d.title)}</h2><p>${has ? has[0].toUpperCase() + has.slice(1) + "." : "No files yet."}</p></div><div class="acts">${btn("open", control("learn", "Learn"), { v: d.id + "|learn" })}${btn("open", control("play", "Play"), { v: d.id + "|practice" })}${btn("delsong", "Delete", { v: d.id, c: "delete-song", l: "Delete " + d.title })}</div></section>`; }).join("")
 || `<section class="empty" style="height:auto;padding:70px 20px"><h2>Add your first song</h2><p>Give it a name, then upload a file for each section you want to learn and the chord sheet for the whole song.</p><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">${btn("newsong", "Add song", { c: "go" })}${btn("sample", "Try the sample song")}</div></section>`}</main>`;
  store.deviceSongs().then(d => { const m = $("#moves"); if (m && d.length) m.innerHTML = btn("move", `Move ${d.length} ${d.length === 1 ? "song" : "songs"} from this device to Alex OS`); });
}
/* recordings used to be a single one */
const REC = { full: "Full song", piano: "Backing track for piano", guitar: "Backing track for guitar", vocals: "Backing track for lyrics" }, WITHOUT = { full: "Everything, as recorded", piano: "The song without the piano, to play it yourself", guitar: "The song without the guitar, to play it yourself", vocals: "The song without the voice, to sing over it" };
function tidy(d) { d.sections ||= []; d.recs ||= {}; if (d.audio) { d.recs.full ||= d.audio; delete d.audio; } return d; }
async function saveDoc() { const kept = await store.save(doc); if (!kept) say("This browser is not letting the app store data. The song is only available until you close the page."); list = await store.songs(); }
async function openSong(id, where) { doc = tidy(structuredClone(list.find(d => d.id === id))); sec = 0; scr = where; prac = learn = null; message = ""; render(); }

/* ---------- reading files ---------- */
const ext = n => (/\.([^.]+)$/.exec(n) || ["", ""])[1].toLowerCase(), GP = ["gp", "gp3", "gp4", "gp5", "gpx", "gp7", "gp8"], TXT = ["txt", "tab", "cho", "pro", "crd", "chordpro"], MID = ["mid", "midi"];
const decode = b => { const h = new Uint8Array(b, 0, Math.min(2, b.byteLength)); let t = new TextDecoder(h[0] === 255 && h[1] === 254 ? "utf-16le" : h[0] === 254 && h[1] === 255 ? "utf-16be" : "utf-8").decode(b); if (t.includes("\uFFFD")) t = new TextDecoder("windows-1252").decode(b); return t; };
let alpha; const guitarPro = () => (alpha ||= import("./lib/alphatab-1.10.0.core.min.js").catch(e => { alpha = null; throw new Error("The Guitar Pro reader could not be loaded. Check the connection and try again."); }));
async function parse(bytes, name) { const e = ext(name); if (MID.includes(e)) return M.readMidi(bytes); if (GP.includes(e)) return M.readGuitarPro(await guitarPro(), bytes); return { source: decode(bytes) }; }
async function read(ref) { if (!parsed.has(ref.f)) { const p = store.getFile(ref).then(b => parse(b, ref.name)); parsed.set(ref.f, p); p.catch(() => parsed.delete(ref.f)); if (parsed.size > 24) parsed.delete(parsed.keys().next().value); } return parsed.get(ref.f); }
function makePart(file, ref, inst) { if (file.gp) return M.gpPart(file, ref); if (file.source !== undefined) return M.textTab(file.source); return (inst === "piano" ? M.pianoPart : M.guitarPart)(file, ref); }

/* ---------- learn ---------- */
/* sections whose other instrument already has a MIDI that can give this one too */
const other = k => (k === "piano" ? "guitar" : "piano"), fromMidi = () => doc.sections.some(x => !x[P.inst] && x[other(P.inst)] && MID.includes(ext(x[other(P.inst)].name)));
async function rLearn() {
  const S = doc.sections; sec = clamp(sec, 0, Math.max(0, S.length - 1)); const x = S[sec], ref = x?.[P.inst], me = ++request; learn = null;
  const editable = ref && !TXT.includes(ext(ref.name));
  app.innerHTML = top() + (S.length ? `<div class="learn-tools">
    ${seg("inst", [["piano", control("piano", "Piano")], ["guitar", control("guitar", "Guitar")]], P.inst, "Instrument")}
    <nav class="sections" aria-label="Sections">
      ${S.map((y, i) => btn("sec", esc(y.name), { v: i, p: i === sec, c: y[P.inst] ? "" : "miss" })).join("")}
      ${btn("addsec", "+ Section", { c: "add" })}
      ${editable ? btn("edit", editing ? "Done editing" : "Edit", { p: editing, c: "tog", l: "Edit notes" }) : ""}
    </nav>
    ${P.inst === "piano" ? seg("view", [["tab", control("tab", "Tab")], ["notes", control("sheet", "Sheet")]], P.view, "Piano format") : ""}
  </div>` : "")
  + (editable ? noteStrip : "") + `<main class="stage" id="stage">${!S.length ? `<div class="empty"><h2>Add the first section to learn</h2><p>Upload a MIDI of the full song and divide it into sections, or add one file per section. A MIDI gives you both the piano and the guitar part. Guitar Pro files and text tabs give you the guitar.</p><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">${btn("addsec", "Add section", { c: "go" })}${btn("cut", "Divide a song MIDI")}</div></div>`
    : !ref ? `<div class="empty"><h2>No ${P.inst} part for ${esc(x.name)}</h2><p>${P.inst === "piano" ? "Upload a MIDI file." : "Upload a MIDI, Guitar Pro file or text tab."}</p><div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">${fromMidi() ? btn("both", `Make the ${P.inst} parts from the MIDI`, { c: "go" }) : ""}${btn("addfile", `Add ${P.inst} part`, { v: P.inst + "|" + sec, c: fromMidi() ? "" : "go" })}</div></div>`
    : `<div class="score${editing ? " edit" : ""}" id="score"><div class="load">Opening ${esc(ref.name)}…</div></div>`}<div class="count" hidden></div></main>`
  + (ref ? `<footer class="ctl">${btn("play", "", { c: "play" })}${restart()}<div class="beats" aria-hidden="true"></div>${tempoBox()}${btn("tg", "Metronome", { v: "metro", p: P.metro, c: "tog" })}${editable ? btn("tg", "Hear notes", { v: "hear", p: P.hear, c: "tog" }) : ""}${btn("tg", "Loop", { v: "loop", p: P.loop, c: "tog" })}${countBox()}</footer>` : "");
  revealSection();
  if (!ref) return;
  try {
    const part = makePart(await read(ref), ref, P.inst); if (me !== request) return;
    if (part.text) { const d = 60 / doc.bpm * doc.beats; learn = { part, page: 0, bars: Array.from({ length: part.bars }, (_, i) => ({ no: i + 1, num: doc.beats, den: 4, len: doc.beats * M.U, dur: d, sec: i * d, bpm: doc.bpm })) }; }
    else learn = { part, page: 0, bars: part.bars };
    loadLearn(); $(".beats").innerHTML = "<i></i>".repeat(Math.min(12, learn.bars[0].num)); layoutLearn(); paintTempo();
  } catch (e) { if (me === request) $("#score").innerHTML = `<div class="empty"><h2>This file could not be opened</h2><p>${esc(e.message)}</p>${btn("addfile", "Replace file", { v: P.inst + "|" + sec })}</div>`; }
}
function partNotes(part) {
  const notes = [];
  for (const bar of part.bars) {
    const secondsPerUnit = bar.dur / bar.len;
    for (const hand of ["r", "l", "g"]) {
      for (const event of bar[hand] || []) {
        if (event.tie) continue;
        const pitches = hand === "g" ? event.n.filter(n => n[2] !== "x").map(n => part.tuning[n[0] - 1] + n[1]) : event.n;
        const start = bar.sec + event.t * secondsPerUnit, duration = (event.full || event.d) * secondsPerUnit;
        if (pitches.length) notes.push({ start, end: start + duration, duration, pitches, volume: hand === "g" ? .15 : .18 });
      }
    }
  }
  return notes.sort((a, b) => a.start - b.start);
}
function notesOf(notes, on = () => true) {
  return notes.map(({ start, duration, pitches, volume }) => ({
    s: start,
    play: (time, rate) => on() && pitches.forEach(pitch => note(time, pitch, duration * rate, volume)),
  }));
}
function paintNotes(time, status = "Ready") {
  const strip = $("#note-strip"), read = scr === "learn" ? learn?.notes : prac?.notes;
  if (!strip) return;
  strip.hidden = !read;
  if (!read) return;
  const notes = time == null ? [] : read(time);
  const value = notes.length ? notes.join(" ") : time == null ? status : "Rest";
  const output = $("#playing-notes");
  if (output.dataset.value === value) return;
  output.dataset.value = value;
  output.classList.toggle("rest", !notes.length);
  if (!notes.length) { output.textContent = value; return; }
  output.replaceChildren(...notes.map(name => {
    const label = document.createElement("span");
    label.textContent = name;
    return label;
  }));
}
function loadLearn() {
  const ev = [], { part, bars } = learn;
  for (const b of bars) {
    for (let n = 0; n < b.num; n++) ev.push({ s: b.sec + n * b.dur / b.num, play: t => P.metro && click(t, n === 0) });
  }
  const notes = part.text ? [] : partNotes(part);
  learn.notes = noteReader(notes, part.key);
  ev.push(...notesOf(notes, () => P.hear));
  ev.sort((a, b) => a.s - b.s); const l = bars.at(-1); player.load({ events: ev, end: l.sec + l.dur, bars, loop: () => P.loop }); player.setRate(P.lpct / 100);
  paintNotes();
}
function layoutLearn() {
  const el = $("#score"); if (!el || !learn) return; const W = el.clientWidth, H = el.clientHeight - 4; if (W < 50 || H < 50) return;
  if (learn.part.text) return drawText(el, W);
  learn.L = layout(learn.part, P.inst === "guitar" ? "g" : P.view === "tab" ? "t" : "n", W, H); learn.page = clamp(learn.page, 0, learn.L.pages.length - 1); drawLearn();
}
function drawLearn() {
  const el = $("#score"), { L } = learn; learn.geo = draw(el, L, learn.page);
  el.insertAdjacentHTML("beforeend", `<div class="head"></div>` + (L.pages.length > 1 ? `<div class="pg">Page ${learn.page + 1} of ${L.pages.length}. Tap the sides to turn</div>` : ""));
  el.setAttribute("aria-label", `Bars ${learn.bars[L.pages[learn.page][0][0]].no} to ${learn.bars[L.pages[learn.page].at(-1).at(-1)].no}`); markLearn(player.pos);
}
function drawText(el, W) {
  const p = learn.part, fs = clamp((W - 10) / p.wide / .605, 11, 30);
  el.innerHTML = `<div class="tt" style="font-size:${fs}px"><p class="note" style="font-family:var(--sans);padding:6px 0">Text tabs have no rhythm, so the red box follows the bars, not each note.</p>${p.blocks.map((b, i) => `<pre data-b="${i}">${esc(b.lines.join("\n"))}</pre>`).join("")}<div class="nowbar" hidden></div></div>`; markLearn(player.pos);
}
function markLearn(s) {
  const i = player.bars === learn.bars ? player.barAt(s) : 0, b = learn.bars[i];
  if (learn.part.text) {
    const k = learn.part.blocks.findIndex(x => x.rows && i >= x.bar && i < x.bar + x.cols.length), n = $(".nowbar"), pre = $(`[data-b="${k}"]`); if (!pre) return; const x = learn.part.blocks[k], c = x.cols[i - x.bar], cs = getComputedStyle(pre), fs = parseFloat(cs.fontSize), lh = fs * 1.35; learn.cw ||= (() => { const r = document.createRange(), t = pre.firstChild, first = x.lines.reduce((a, l) => (l.length > a.length ? l : a)), at = x.lines.join("\n").indexOf(first); r.setStart(t, at); r.setEnd(t, at + first.length); return r.getBoundingClientRect().width / first.length / fs; })();
    n.hidden = false; n.style.cssText = `left:${c[0] * fs * learn.cw}px;width:${(c[1] - c[0]) * fs * learn.cw}px;top:${pre.offsetTop + x.top * lh - 3}px;height:${x.rows * lh + 6}px`;
    if (player.on && learn.block !== k) { learn.block = k; pre.parentNode.scrollTo({ top: Math.max(0, pre.offsetTop - 40), behavior: "smooth" }); } return;
  }
  const pg = learn.L.pages.findIndex(q => q.some(r => r.includes(i))); if (player.on && pg !== learn.page) { learn.page = pg; drawLearn(); return; }
  const g = learn.geo[i], h = $(".head"); if (!h) return; h.hidden = !g || editing; if (g) h.style.cssText = `transform:translate(${g.x(clamp((s - b.sec) / b.dur, 0, 1) * b.len)}px,${g.y}px);height:${g.h}px`;
}

/* ---------- practice ---------- */
/* the band is the drum MIDI, or the full-song MIDI that was divided into sections */
function bandRef() { return doc.drums || doc.full || null; }
async function rPractice() {
  const me = ++request; prac = null;
  if (!doc.sheet) { app.innerHTML = top() + `<main class="stage"><div class="empty"><h2>Add the chord sheet</h2><p>Use a .txt or .tab file with the chords written above the lyrics.</p>${btn("addfile", "Add chord sheet", { v: "sheet", c: "go" })}</div></main>`; return; }
  app.innerHTML = top() + `<main class="stage"><div class="load">Opening the song…</div></main>`;
  try {
    const text = await read(doc.sheet), ref = bandRef(); let band = null, warn = "";
    if (ref) try { band = await read(ref); } catch (e) { warn = e.message; }
    if (me !== request) return;
    let midi = band;
    if (!band?.parts.some(part => !part.drum) && doc.full && doc.full.f !== ref?.f) {
      try { midi = await read(doc.full); } catch (e) { warn ||= e.message; }
    }
    if (me !== request) return;
    const localAudio = await store.audioHere(doc.id);
    if (me !== request) return;
    buildPractice(text.source, band, localAudio.filter(kind => doc.recs[kind]), midi); drawPractice(); if (warn) say(warn);
    if (prac.hasDrums) loadKit(); if (recKind()) loadRecording(me, recKind());
  } catch (e) { if (me === request) app.innerHTML = top() + `<main class="stage"><div class="empty"><h2>This song could not be opened</h2><p>${esc(e.message)}</p>${btn("scr", "Song files", { v: "files" })}</div></main>`; }
}
function buildPractice(source, band, here, midi) {
  const sheet = M.readSheet(source, doc.title), drums = band ? M.drumTrack(band) : null, hasDrums = Boolean(drums?.hits.length);
  if ((P.src === "drums" && !hasDrums) || (P.src.startsWith("rec:") && !here.includes(P.src.slice(4))) || P.src === "recording") P.now = P.src !== "drums" && here.length ? "rec:" + here[0] : hasDrums ? "drums" : here.length ? "rec:" + here[0] : "click"; else P.now = P.src;
  const rec = doc.recs[recKind()] || Object.values(doc.recs).find(x => x.dur);
  const base = band ? band.bars[0].bpm : doc.bpm, beats = band ? band.bars[0].num : doc.beats;
  const recBars = rec?.dur ? Math.max(1, Math.round((rec.dur - (rec.offset || 0)) * (rec.bpm || base) / 60 / beats)) : 0;
  const total = band ? band.bars.length : recBars, auto = M.lineBars(sheet, { harmony: band && M.harmonyOf(band), total }), timing = M.lineBars(sheet, { saved: doc.timing, harmony: band && M.harmonyOf(band), total });
  const { end, prog } = M.placeSheet(sheet, timing, b => band?.bars[b]?.num || beats), bars = [], n = Math.max(1, end, total);
  for (let i = 0; i < n; i++) { const b = band?.bars[i], l = bars.at(-1), src = b || (l && band ? l : { num: beats, den: 4, len: beats * M.U, dur: beats * 60 / base, bpm: base }); bars.push({ no: i + 1, num: src.num, den: src.den, len: src.len, dur: src.dur, bpm: src.bpm, sec: l ? l.sec + l.dur : 0 }); }
  const groups = sheet.secs.filter(x => x.end > x.start).map(x => ({ name: x.name, a: x.start, z: x.end })); if (groups[0]?.a > 0) groups.unshift({ name: "Lead-in", a: 0, z: groups[0].a }); if (end < n) groups.push({ name: "End", a: Math.min(end, n), z: n });
  prac = { here, sheet, drums, hasDrums, bars, prog, timing, auto, band, base, groups, midi, notes: midi && midiNoteReader(midi, bars), midiBars: band?.bars.length || 0, recBars, pages: prac?.pages || [], page: 0, k: 1 };
}
const recKind = () => (P.now?.startsWith("rec:") ? P.now.slice(4) : "");
const quiet = b => !prac.drums?.busy[b];
function loadPractice() {
  const { bars, drums } = prac, l = bars.at(-1), ev = [], rec = doc.recs[recKind()]; prac.k = rec ? (rec.bpm || prac.base) / prac.base : 1; const k = prac.k, off = rec?.offset || 0;
  if (!rec) { bars.forEach((b, i) => { if (P.now === "click" || quiet(i)) for (let n = 0; n < b.num; n++) ev.push({ s: b.sec + n * b.dur / b.num, play: t => click(t, n === 0) }); }); if (P.now === "drums") for (const h of drums.hits) ev.push({ s: h.sec, play: t => drum(t, h.pitch, h.vel, P.drumSounds) }); ev.sort((a, b) => a.s - b.s); }
  player.load({ events: ev, bars, end: l.sec + l.dur, media: rec ? { el: audioEl, sec: () => (audioEl.currentTime - off) * k, at: s => Math.max(0, s / k + off), min: -off * k, rate: r => { audioEl.preservesPitch = audioEl.webkitPreservesPitch = true; audioEl.defaultPlaybackRate = audioEl.playbackRate = clamp(r / k, .25, 4); } } : null });
  if (rec) player.end = Math.max(player.end, rec.dur ? (rec.dur - off) * k : 0); player.setRate(P.ppct / 100 * k);
}
async function loadRecording(me, kind) {
  const load = ++recordingRequest;
  const song = doc.id, rec = await store.getAudio(song, kind);
  if (load !== recordingRequest || me !== request || !rec) return false;
  const id = song + ":" + kind + ":" + rec.name + rec.bytes.byteLength;
  if (audioEl.dataset.f === id) return true;
  audioEl.onloadedmetadata = () => { const r = doc?.id === song && doc.recs[kind]; if (r && !r.dur && Number.isFinite(audioEl.duration)) { r.dur = audioEl.duration; saveDoc(); if (scr === "practice" && !player.on && !doc.timing && !prac?.band) rPractice(); } };
  if (audioEl.src) URL.revokeObjectURL(audioEl.src);
  audioEl.src = URL.createObjectURL(new Blob([rec.bytes], { type: "audio/mpeg" }));
  audioEl.dataset.f = id;
  audioEl.load();
  return true;
}
const lengthOf = file => new Promise((ok, no) => { const a = new Audio(), u = URL.createObjectURL(file); a.preload = "metadata"; a.onloadedmetadata = () => { URL.revokeObjectURL(u); ok(a.duration); }; a.onerror = () => { URL.revokeObjectURL(u); no(new Error("This MP3 could not be read. Choose a different file.")); }; a.src = u; });
function drawPractice() {
  const { hasDrums, groups, here } = prac, dr = P.now === "drums", opt = (v, t) => `<option value="${v}"${v === P.now ? " selected" : ""}>${t}</option>`, away = store.KINDS.filter(k => doc.recs[k] && !here.includes(k));
  app.innerHTML = top() + (prac.notes ? noteStrip : "") + `<main class="stage" id="stage"><div class="sheet" id="sheet"></div><div class="edge l" aria-hidden="true">‹</div><div class="edge r" aria-hidden="true">›</div><div class="count" hidden></div></main>
 <div class="strip" id="strip"><div class="mini">${btn("play", "", { c: "play sq" })}${restart()}${btn("full", ICON.full, { c: "sq", l: "Full screen on or off" })}</div>${groups.map((g, i) => `<div class="s" data-g="${i}" style="flex:${g.z - g.a}">${btn("jump", esc(g.name) || "&nbsp;", { v: g.a, l: "Go to " + (g.name || "bar " + (g.a + 1)) })}<div class="bars">${Array.from({ length: g.z - g.a }, (_, j) => `<i data-b="${g.a + j}" class="${dr && quiet(g.a + j) || P.now === "click" ? "k" : ""}"></i>`).join("")}</div></div>`).join("")}</div>
 <footer class="ctl">${btn("play", "", { c: "play" })}${restart()}<select id="src" aria-label="What plays behind you">${here.map(k => opt("rec:" + k, REC[k])).join("")}${hasDrums ? opt("drums", "Drums") : ""}${opt("click", "Click only")}<optgroup label="Add">${away.map(k => opt("rec+" + k, "Choose the MP3: " + REC[k].toLowerCase())).join("")}${opt("rec+", "Recording…")}${hasDrums ? "" : opt("drums+", "Drums…")}</optgroup></select>${hasDrums ? btn("drumsetup", "Drum sounds") : ""}${tempoBox()}${countBox()}${btn("tg", "Auto-turn", { v: "auto", p: P.auto, c: "tog" })}${dr ? `<div class="key"><span><i></i>Drums</span><span><i class="k"></i>No drums, click plays</span></div>` : ""}</footer>`;
  loadPractice(); paintPlay(); paintTempo(); paintNotes(); layoutSheet();
}
function lineHTML(l, peek) {
  if (l.k === "tab") return `<div class="tabln" data-l="${l.i}">${esc(l.text)}</div>`; let j = 0; const hit = () => (peek ? "" : ` data-c="${l.i}.${j++}"`);
  if (l.k === "ch") return `<div class="ln ch" data-l="${l.i}">${l.ch.map(c => `<b${hit()}>${esc(c)}</b>`).join("")}</div>`;
  /* one box per word, so long lines break between words and each chord stays over its syllable */
  const words = [[]]; l.parts.forEach(([c, t]) => (t.match(/\S+\s*|\s+/g) || [""]).forEach((b, i) => { words.at(-1).push([i ? "" : c, b]); if (/\s$/.test(b)) words.push([]); }));
  return `<div class="ln${l.ch.length ? "" : " nochord"}" data-l="${l.i}">${words.filter(w => w.length).map(w => `<span class="w">${w.map(([c, t]) => `<span class="p"><b${c ? hit() : ""}>${esc(c)}</b>${esc(t) || "&nbsp;"}</span>`).join("")}</span>`).join("")}</div>`;
}
function linesHTML(lines, peek) { let s = -1; return lines.map(l => { const x = prac.sheet.secs[l.s]; let h = ""; if (l.s !== s) { s = l.s; if (x.name) h = `<div class="sec">${btn("jump", esc(x.name), { v: x.start, l: "Go to " + x.name })}${x.lines[0] !== l ? " (continued)" : ""}</div>`; } return h + lineHTML(l, peek); }).join(""); }
/* A named verse or chorus always gets a page of its own. The lyrics share one size,
   and a long verse is made smaller until all of it fits. Intros and solos join the next page if there is room. */
function layoutSheet() {
  const el = $("#sheet"); if (!el || !prac) return; const st = getComputedStyle(el), W = el.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight), H = el.clientHeight - parseFloat(st.paddingTop) - 6; if (W < 50 || H < 50) return;
  const keep = prac.pages[prac.page]?.lines[0].i, { secs, lines } = prac.sheet, box = document.createElement("div"); box.style.cssText = `position:absolute;visibility:hidden;width:${W}px;left:0;top:0`; el.parentNode.append(box);
  const longest = Math.max(1, ...lines.filter(l => l.k === "tab").map(l => l.text.length)), tabSize = fs => clamp(W / longest / .605, 9, fs * .55);
  const tall = (ls, fs) => { box.style.setProperty("--fs", fs + "px"); box.style.setProperty("--tab", tabSize(fs) + "px"); box.innerHTML = linesHTML(ls); return box.offsetHeight; };
  box.style.setProperty("--fs", "40px"); box.innerHTML = lines.filter(l => l.k === "ly").map(l => lineHTML(l)).join(""); const wide = [...box.children].map(e => { e.style.cssText = "display:inline-block;white-space:nowrap"; return e.getBoundingClientRect().width; }).sort((a, b) => a - b), w = wide[Math.floor((wide.length - 1) * .95)] || W / 2;
  const small = W < 700, floor = small ? 11 : 15, cap = clamp(Math.min(40 * W / w, H / 8.2) * .88, small ? 16 : 34, 72) * P.size;
  const fit = ls => { if (tall(ls, cap) <= H) return cap; let a = 8, z = cap; for (let i = 0; i < 8; i++) { const m = (a + z) / 2; if (tall(ls, m) <= H) a = m; else z = m; } return Math.floor(a * 2) / 2; };
  const pages = [], sung = x => x.lines.some(l => l.k === "ly"); let wait = [];
  const push = ls => { const fs = fit(ls); if (fs >= Math.min(floor, cap) || ls.length < 2) { pages.push({ lines: ls, fs }); return; } const n = Math.ceil(ls.length / 2); push(ls.slice(0, n)); push(ls.slice(n)); };
  const flush = () => { if (!wait.length) return; const p = pages.at(-1); if (p && tall([...p.lines, ...wait], p.fs) <= H) p.lines = [...p.lines, ...wait]; else push(wait); wait = []; };
  for (const x of secs) {
    if (!sung(x)) { if (wait.length && fit([...wait, ...x.lines]) < cap * .85) flush(); wait = [...wait, ...x.lines]; continue; }
    const alone = fit(x.lines); if (wait.length) { if (fit([...wait, ...x.lines]) >= alone * .82) { pages.push({ lines: [...wait, ...x.lines], fs: fit([...wait, ...x.lines]) }); wait = []; continue; } push(wait); wait = []; }
    const p = pages.at(-1); if (!x.name && p && !secs[p.lines.at(-1).s].name && tall([...p.lines, ...x.lines], cap) <= H) { p.lines = [...p.lines, ...x.lines]; continue; } push(x.lines);
  }
  flush(); box.remove(); Object.assign(prac, { pages, H, tabSize }); prac.page = Math.max(0, player.on ? pageAt(player.pos) : pages.findIndex(p => p.lines.some(l => l.i === keep))); drawSheet();
}
function drawSheet() {
  const el = $("#sheet"), p = prac.pages[prac.page]; if (!p) return; el.style.setProperty("--fs", p.fs + "px"); el.style.setProperty("--tab", prac.tabSize(p.fs) + "px"); el.innerHTML = linesHTML(p.lines);
  const nx = prac.pages[prac.page + 1], last = el.lastElementChild; if (nx && nx.lines[0].k !== "tab") { const o = document.createElement("div"); o.className = "peek"; o.setAttribute("aria-hidden", "true"); const used = last.offsetTop + last.offsetHeight; for (let n = Math.min(4, nx.lines.length); n > 0; n--) { o.innerHTML = linesHTML(nx.lines.slice(0, n), true); el.append(o); if (used + o.offsetHeight + 6 <= prac.H + 10) break; o.remove(); } }
  $(".edge.l").classList.toggle("off", !prac.page); $(".edge.r").classList.toggle("off", prac.page >= prac.pages.length - 1); if (!player.on) $("#live").textContent = `Page ${prac.page + 1} of ${prac.pages.length}`; markSheet(player.pos, true);
}
/* page that should be up at a moment; it turns a little before its first bar */
function pageAt(s) { let r = 0; const b = prac.bars[player.barAt(Math.max(0, s))], lead = P.early * b.dur / b.num + .02; prac.pages.forEach((p, i) => { const q = prac.bars[Math.min(prac.bars.length - 1, p.lines[0].start)]; if (i && q.sec <= s + lead) r = i; }); return r; }
function markSheet(s, drawn) {
  const i = player.barAt(Math.max(0, s)), b = prac.bars[i], at = i + clamp((s - b.sec) / b.dur, 0, .999);
  if (player.on && P.auto && !drawn) { const a = pageAt(s); if (prac.auto4 !== a) { prac.auto4 = a; if (prac.page !== a) { prac.page = a; drawSheet(); return; } } }
  const live = player.on || s > 0, l = live && prac.sheet.lines.find(x => x.bars && i >= x.start && i < x.start + x.bars), id = l ? l.i : -1; let c = ""; if (l) { let j = -1; l.at.forEach((t, n) => { if (t <= at + .01) j = n; }); c = l.i + "." + j; }
  const k = id + "/" + c + "/" + i; if (prac.mark === k && !drawn) return; prac.mark = k;
  document.querySelectorAll("#sheet>.ln").forEach(e => e.classList.toggle("now", +e.dataset.l === id)); document.querySelectorAll("[data-c]").forEach(e => e.classList.toggle("hit", e.dataset.c === c));
  document.querySelectorAll(".bars i").forEach(e => { const n = +e.dataset.b; e.classList.toggle("done", n < i); e.classList.toggle("now", n === i); }); document.querySelectorAll(".strip .s").forEach(e => { const g = prac.groups[e.dataset.g]; e.classList.toggle("now", i >= g.a && i < g.z); });
}
function setFull(v) { if (app.classList.contains("full") !== v) { app.classList.toggle("full", v); layoutSheet(); } }

/* ---------- playing ---------- */
const player = new Player({
  frame({ s, count, waiting }) { const c = $(".count"); if (waiting) { if (count && c) { c.hidden = false; if (c.textContent !== String(count)) c.textContent = count; } lamps(count - 1); paintNotes(null, count ? "Count-in" : "Ready"); return; } if (c && !c.hidden) c.hidden = true; const b = player.bars[player.barAt(s)]; lamps(Math.floor((s - b.sec) / b.dur * b.num + .001)); scr === "learn" ? markLearn(s) : markSheet(s); paintNotes(s); paintTempo(); },
  stopped(why) { stopped(); if (why === "end" && scr === "practice" && prac) { prac.page = 0; drawSheet(); } if (why === "error") say("The recording could not be played. Add the MP3 again under Files."); },
});
function stopped() { const c = $(".count"); if (c) c.hidden = true; paintPlay(); paintNotes(null, player.pos ? "Paused" : "Ready"); if (scr === "practice" && prac) { if (!recKind()) setFull(false); markSheet(player.pos, true); } else if (learn) markLearn(player.pos); }
function toggle() {
  if (player.on) { player.pause(); stopped(); return; } if (!(scr === "learn" ? learn : prac)) return; if (scr === "practice" && recKind() && !audioEl.dataset.f?.startsWith(doc.id + ":" + recKind() + ":")) { say("The recording is still loading. Try again in a moment."); return; }
  if (editing) { editing = false; $("#score").classList.remove("edit"); const e = $("[data-a=edit]"); if (e) { e.textContent = "Edit"; e.setAttribute("aria-pressed", false); } }
  const b = player.bars[player.barAt(player.pos)]; if (scr === "practice") prac.auto4 = null; player.play(b.sec, P.count); if (scr === "practice" && !recKind()) setFull(true); paintPlay();
}
/* move the playhead. If the song is playing it carries on from there */
function seek(s) {
  if (!(scr === "learn" ? learn : prac)) return; const on = player.on; if (on) player.pause(); player.pos = s; const c = $(".count"); if (c) c.hidden = true; if (!on) lamps(-1);
  if (scr === "practice") { const i = player.barAt(s); let p = 0; prac.pages.forEach((q, j) => { if (q.lines[0].start <= i) p = j; }); prac.page = s ? p : 0; prac.auto4 = null; drawSheet(); }
  else { const i = player.barAt(s); if (learn.L) { learn.page = Math.max(0, learn.L.pages.findIndex(q => q.some(x => x.includes(i)))); drawLearn(); } else { $(".tt")?.scrollTo({ top: 0 }); learn.block = null; markLearn(s); } }
  if (on) { player.play(s, 0); paintPlay(); }
  else paintNotes(null, s ? "Paused" : "Ready");
}
function speed(v) { const [a, z] = LIMIT[scr]; P[scr === "learn" ? "lpct" : "ppct"] = clamp(v, a, z); player.setRate(pct() / 100 * (scr === "practice" ? prac?.k || 1 : 1)); paintTempo(); keepSettings(); }
function turnPage(d) {
  if (scr === "practice" && prac?.pages.length) { const t = prac.page + d; if (t < 0 || t >= prac.pages.length) return; prac.page = t; if (!player.on) player.pos = prac.bars[Math.min(prac.bars.length - 1, prac.pages[t].lines[0].start)].sec; if (!t && !player.on) player.pos = 0; drawSheet(); }
  else if (scr === "learn" && learn?.L?.pages.length > 1) { const t = learn.page + d; if (t < 0 || t >= learn.L.pages.length) return; learn.page = t; if (!player.on) player.pos = learn.bars[learn.L.pages[t][0][0]].sec; drawLearn(); }
}

/* ---------- song files ---------- */
function rFiles() {
  const cell = (x, i, k) => { const r = x[k]; return r ? `<span class="f">${esc(r.name)}</span>${r.from ? `<small>Bars ${r.from}–${r.to}</small>` : "<br>"}${btn("addfile", "Replace", { v: k + "|" + i, c: "lnk" })}${TXT.includes(ext(r.name)) ? "" : btn("options", "Options", { v: k + "|" + i, c: "lnk" })}${btn("rm", "Remove", { v: k + "|" + i, c: "lnk" })}` : btn("addfile", "+ " + (k === "piano" ? "Piano" : "Guitar"), { v: k + "|" + i, c: "add" }); };
  const line = (k, t, h, r, more = "") => `<tr><th>${t}<small style="display:block;font-weight:400;color:var(--soft);font-size:14px">${h}</small></th><td>${r ? `<span class="f">${esc(r.name)}</span>` : ""}</td><td class="rt">${r ? more : ""} ${btn("addfile", r ? "Replace" : "+ Add", { v: k, c: r ? "" : "add" })}${r ? " " + btn("rm", "Remove", { v: k }) : ""}</td></tr>`;
  const midi = bandRef();
  app.innerHTML = top() + `<main class="page"><input id="title" class="name" aria-label="Song name" maxlength="160" value="${esc(doc.title)}"><h2>Learn: the sections</h2>
 ${doc.sections.length ? `<table><thead><tr><th>Section</th><th>Piano</th><th>Guitar</th></tr></thead><tbody>${doc.sections.map((x, i) => `<tr><th>${btn("rename", esc(x.name), { v: i, c: "lnk", l: "Rename " + x.name })}</th><td>${cell(x, i, "piano")}</td><td>${cell(x, i, "guitar")}</td></tr>`).join("")}</tbody></table>` : ""}<div class="acts2">${btn("addsec", "+ Section", { c: "add" })}${btn("cut", "Divide a song MIDI")}</div>
 <h2>Practice: the full song</h2><table><tbody>${line("sheet", "Chord sheet", ".txt or .tab, chords above the lyrics", doc.sheet, btn("edittext", "Edit text"))}${store.KINDS.filter(k => doc.recs[k]).map(k => `<tr><th>${REC[k]}<small style="display:block;font-weight:400;color:var(--soft);font-size:14px">.mp3, only on this device</small></th><td><span class="f">${esc(doc.recs[k].name)}</span></td><td class="rt"><span data-here="${k}">${btn("match", "Match to bars", { v: k })}</span> ${btn("addrec", "Replace", { v: k })} ${btn("rmrec", "Remove", { v: k })}</td></tr>`).join("")}${store.KINDS.every(k => doc.recs[k]) ? "" : `<tr><th>${Object.keys(doc.recs).length ? "Another recording" : "Recording"}<small style="display:block;font-weight:400;color:var(--soft);font-size:14px">.mp3 of the full song, or a backing track</small></th><td></td><td class="rt">${btn("addrec", "+ Add", { v: "", c: "add" })}</td></tr>`}${line("drums", "Drums", ".mid of the song. Bars without drums get a click", doc.drums || (doc.full && { name: doc.full.name + " (the song you divided)" }))}</tbody></table>
 <h2>Tempo</h2>${midi ? `<p class="note" style="margin-top:6px">Tempo and bars are read from ${esc(midi.name)}.</p>` : `<p class="row" style="padding:0"><label class="lab">BPM <input id="bpm" type="number" inputmode="numeric" min="30" max="300" value="${doc.bpm}" style="width:100px"></label><label class="lab">Beats per bar <input id="beats" type="number" inputmode="numeric" min="2" max="12" value="${doc.beats}" style="width:84px"></label></p><p class="note">There is no MIDI of the full song, so the page turns use this tempo.</p>`}
 <p style="margin-top:40px">${btn("delsong", "Delete song", { v: doc.id })}</p></main>`;
  store.audioHere(doc.id).then(here => document.querySelectorAll("[data-here]").forEach(m => { if (!here.includes(m.dataset.here)) m.innerHTML = `<small class="note">Not on this device yet</small>`; }));
}

/* ---------- dialogs, always centred ---------- */
const open = h => { dlg.innerHTML = h; if (!dlg.open) dlg.showModal(); };
const ends = t => `<p class="err" role="alert" hidden></p><div class="end">${btn("close", "Cancel")}<button class="go">${t}</button></div>`;
const fail = m => { const e = dlg.querySelector(".err"); if (e) { e.textContent = m; e.hidden = !m; if (m) e.scrollIntoView({ block: "nearest" }); } };
const dots = l => l.map(x => "." + x).join(",");
const ACC = { piano: [MID, "A .mid file with just this section"], guitar: [[...MID, ...GP, ...TXT], "A .mid, Guitar Pro or .txt/.tab file with just this section"], sheet: [TXT, "A .txt or .tab file with the chords above the lyrics"], mp3: [["mp3"], "An .mp3 file"], drums: [MID, "A .mid of the song with its drum track. If it also has the other instruments, the pages follow their chords"] };
/* Files with an unknown type are greyed out on iPad when a list of endings is given, so the ending is checked afterwards */
const accept = k => (k === "mp3" ? ' accept=".mp3,audio/mpeg"' : /iP(ad|hone)|Macintosh.*Mobile/.test(navigator.userAgent) || navigator.maxTouchPoints > 1 ? "" : ` accept="${dots(ACC[k][0])}"`);
const picker = (id, k, need) => `<div class="pick"><input id="${id}" type="file"${accept(k)} aria-label="File"${need ? " required" : ""}></div>`;
const NAMES = `<datalist id="s-list">${["Intro", "Verse", "Pre-chorus", "Chorus", "Bridge", "Solo", "Outro"].map(x => `<option value="${x}">`).join("")}</datalist>`, WHAT = { piano: "piano part", guitar: "guitar part", sheet: "chord sheet", mp3: "recording", drums: "drums" };
const sheetBox = (id, title) => `<div class="fld"><b>${title}</b>${picker(id + "-file", "sheet")}<label class="fld" for="${id}-paste">Or paste it here</label><textarea id="${id}-paste" class="paste" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="[Verse 1]&#10;G              D&#10;Words of the first line"></textarea></div>`;
/* a pasted sheet wins over a file, because it is what the person can see */
async function sheetFrom(id, title) { const text = $("#" + id + "-paste").value, f = $("#" + id + "-file").files[0]; if (text.trim()) { M.readSheet(text, title); return { name: (title.replace(/[\\/:*?"<>|]/g, " ").trim() || "Chord sheet") + ".txt", bytes: new TextEncoder().encode(text).buffer }; } return f ? check(f, "sheet") : null; }
const dRec = (kind = "") => open(`<form data-f="rec"><h2 id="dlg-t">${doc.recs[kind] ? "Replace" : "Add"} recording</h2><fieldset class="kinds"><legend>What is in this MP3?</legend>${store.KINDS.map(k => `<label><input type="radio" name="kind" value="${k}"${k === (kind || store.KINDS.find(x => !doc.recs[x]) || "full") ? " checked" : ""}><span><b>${REC[k]}</b><small>${WITHOUT[k]}${doc.recs[k] && k !== kind ? ". Replaces " + esc(doc.recs[k].name) : ""}</small></span></label>`).join("")}</fieldset>${picker("a-file", "mp3", true)}<p class="note">The MP3 stays on this device and is not uploaded.</p>${ends("Save recording")}</form>`);
const newRecordings = () => `<details class="recordings">
  <summary>MP3 recordings (optional)</summary>
  <div class="recording-inputs">
    ${store.KINDS.map(kind => `<label class="fld">${REC[kind]}
      <input type="file" name="recording-${kind}" accept=".mp3,audio/mpeg">
    </label>`).join("")}
  </div>
  <p class="note">MP3 files stay on this device.</p>
</details>`;
const dSong = () => open(`<form data-f="song"><h2 id="dlg-t">Add song</h2><label class="fld">Song name<input id="n-title" type="text" required maxlength="160" autocomplete="off"></label>${sheetBox("n", "Chord sheet (optional)")}<label class="fld">MIDI of the song, to divide into sections (optional)${picker("n-midi", "drums")}</label>${newRecordings()}${ends("Add song")}</form>`);
function dDrums() {
  if (player.on) { player.pause(); stopped(); }
  open(`<form data-f="drums"><h2 id="dlg-t">Drum sounds</h2>
    <div class="drum-sounds">
      ${DRUM_SOUNDS.map(({ voice, label, sounds }) => `
        <label for="drum-${voice}">${label}</label>
        <select id="drum-${voice}" name="${voice}">
          ${sounds.map(({ label: sound }, index) => `<option value="${index}"${index === P.drumSounds?.[voice] ? " selected" : ""}>${sound}</option>`).join("")}
        </select>
        ${btn("hearsound", ICON.play, { v: voice, c: "sq", l: "Preview " + label.toLowerCase() })}
      `).join("")}
    </div>
    ${ends("Save drum sounds")}
  </form>`);
}
const dFile = v => { const [k, i] = v.split("|"), to = i != null ? " " + (doc.sections[i][k] ? "in " : "to ") + esc(doc.sections[i].name) : "", had = i != null ? doc.sections[i][k] : { sheet: doc.sheet, drums: doc.drums }[k]; open(k === "sheet" ? `<form data-f="sheet"><h2 id="dlg-t">${had ? "Replace" : "Add"} chord sheet</h2>${sheetBox("a", "File")}${ends((had ? "Replace" : "Add") + " chord sheet")}</form>` : `<form data-f="file" data-k="${k}" data-i="${i ?? ""}"><h2 id="dlg-t">${had ? "Replace" : "Add"} ${WHAT[k]}${to}</h2><p class="note">${ACC[k][1]}.</p>${picker("a-file", k, true)}${ends((had ? "Replace " : "Add ") + WHAT[k])}</form>`); };
const dSection = () => open(`<form data-f="sec"><h2 id="dlg-t">Add section</h2><label class="fld">Section<input id="s-name" type="text" list="s-list" maxlength="40" autocomplete="off"></label>${NAMES}<label class="fld">File${picker("s-file", "guitar")}</label><p class="note">A MIDI makes the piano and the guitar part. Guitar Pro files and text tabs make the guitar part. You choose the bars next, and you can leave the name empty to divide a full song into all its sections.</p>${ends("Continue")}</form>`);
const dRename = i => open(`<form data-f="rename" data-i="${i}"><h2 id="dlg-t">Section</h2><label class="fld">Name<input id="r-name" type="text" required maxlength="40" value="${esc(doc.sections[i].name)}"></label><div class="acts2" style="margin:0">${+i ? btn("shift", "Move earlier", { v: i + "|-1" }) : ""}${+i < doc.sections.length - 1 ? btn("shift", "Move later", { v: i + "|1" }) : ""}${btn("rmsec", "Remove section", { v: i })}</div>${ends("Save name")}</form>`);
const dText = async () => { const t = (await read(doc.sheet)).source; open(`<form data-f="text"><h2 id="dlg-t">Edit chord sheet</h2><label class="fld">Chords above the lyrics, or inside them as [G]. Section names go in brackets, such as [Verse 1].<textarea id="e-text" spellcheck="false" autocapitalize="off">${esc(t)}</textarea></label>${ends("Save changes")}</form>`); };
async function dOptions(v) {
  const [k, i] = v.split("|"), r = doc.sections[i][k]; try { const p = makePart(await read(r), r, k);
    open(`<form data-f="options" data-k="${k}" data-i="${i}"><h2 id="dlg-t">${esc(doc.sections[i].name)}, ${k}</h2><label class="fld">Track<select id="o-track"><option value="">Choose automatically</option>${p.tracks.map(t => `<option value="${esc(t.id)}"${t.id === r.track ? " selected" : ""}>${esc(t.name)}</option>`).join("")}</select></label><div class="two"><label class="fld">First bar<input id="o-from" type="number" inputmode="numeric" min="1" max="${p.total}" value="${p.from}"></label><label class="fld">Last bar<input id="o-to" type="number" inputmode="numeric" min="1" max="${p.total}" value="${p.to}"></label></div><p class="note">The file has ${p.total} bars.</p>${Object.keys(r.edits || {}).length ? `<div>${btn("unedit", "Undo all note changes", { v })}</div>` : ""}${ends("Save options")}</form>`); } catch (e) { say(e.message); } }
/* ---------- dividing a MIDI or Guitar Pro file into sections ---------- */
let div = null; const ear = new Player({ frame() {}, stopped() { hush(); } }), hush = () => { ear.pause(); dlg.querySelectorAll("[data-a=hearrow]").forEach(b => { b.innerHTML = ICON.play; b.setAttribute("aria-label", "Listen to this section"); }); };
const dCut = () => open(`<form data-f="cut"><h2 id="dlg-t">Divide a song into sections</h2><p class="note">Choose a MIDI or Guitar Pro file of the full song. Next you write the bars of each section, or let the app divide it.</p>${picker("c-file", "guitar", true)}${ends("Continue")}</form>`);
function startDivide(got, k, target, name) {
  const song = got.file.gp ? M.gpSong(got.file) : got.file, music = M.barsWithMusic(song), a = music.indexOf(true) + 1, z = music.lastIndexOf(true) + 1; if (!a) throw new Error("This file has no notes to learn. If it is a drum track, add it under Practice.");
  const gp = Boolean(got.file.gp), free = target != null && !doc.sections[target][other(k)]; div = { got, make: gp ? "guitar" : target == null || free ? "both" : k, k, target, song, music, first: a, last: z, track: { piano: "", guitar: "" }, said: "", rows: [{ name: target != null ? doc.sections[target].name : name || "", from: a, to: z }] }; dDivide(); if (target == null && !name) ACT.autodivide();
}
const SAID = { sheet: "Divided by following your chord sheet through the song.", markers: "Divided by the section names in the file.", repeats: "The file has no section names, so the app listened for parts that repeat. Each part is here once. Play them and rename them.", preview: "The app found no names or repeats in this file. Write the sections yourself." };
function dDivide() {
  const n = div.song.bars.length, list = div.got.file.gp ? M.gpTracks(div.got.file) : M.trackList(div.song);
  open(`<form data-f="divide" novalidate><h2 id="dlg-t">Divide into sections</h2><p class="note">${esc(div.got.name)} has ${n} bars${div.first > 1 || div.last < n ? `, with music from bar ${div.first} to ${div.last}` : ""}. Write the first and last bar of each section, or divide it automatically.${div.got.file.gp ? "" : " Each section gets a piano part and a guitar part unless you change that below."}</p>
 <div class="lab" style="flex-wrap:wrap">${btn("autodivide", "Divide automatically")}${btn("whole", "One section")}</div><p class="note" id="d-said" role="status">${esc(div.said)}</p><div class="dmap" id="d-map" aria-hidden="true"></div>
 <div class="drows"><span>Section</span><span>First bar</span><span>Last bar</span><span></span>${div.rows.map((x, i) => `<input type="text" list="s-list" maxlength="40" autocomplete="off" data-r="${i}" data-k="name" aria-label="Section ${i + 1} name" value="${esc(x.name)}"><input type="number" inputmode="numeric" min="1" max="${n}" data-r="${i}" data-k="from" aria-label="Section ${i + 1} first bar" value="${x.from}"><input type="number" inputmode="numeric" min="1" max="${n}" data-r="${i}" data-k="to" aria-label="Section ${i + 1} last bar" value="${x.to}"><div class="st">${btn("hearrow", ICON.play, { v: i, c: "sq", l: "Listen to this section" })}${btn("droprow", "×", { v: i, c: "sq", l: "Remove section " + (i + 1) })}</div>`).join("")}</div>${NAMES}
 <div>${btn("addrow", "+ Section", { c: "add" })}</div>
 <div class="three"><label class="fld">Make<select id="d-make"><option value="both">Piano and guitar</option><option value="piano">Piano only</option><option value="guitar">Guitar only</option></select></label>${["piano", "guitar"].map(k => `<label class="fld" data-for="${k}">${k === "piano" ? "Piano" : "Guitar"} track<select id="d-${k}"><option value="">Choose automatically</option>${list.map(t => `<option value="${esc(t.id)}">${esc(t.name)}</option>`).join("")}</select></label>`).join("")}</div>
 <details><summary>Paste a list instead</summary><p class="note">One section per line, such as Verse | 5-12, or a JSON list. An AI can write it from the MIDI.</p><textarea id="d-paste" style="height:110px" spellcheck="false" aria-label="List of sections"></textarea><div class="lab" style="flex-wrap:wrap">${btn("uselist", "Use this list")}${btn("prompt", "Copy a prompt for an AI")}<span class="note" id="c-note"></span></div></details>${ends("Save sections")}</form>`);
  $("#d-make").value = div.make; $("#d-make").disabled = Boolean(div.got.file.gp); for (const k of ["piano", "guitar"]) $("#d-" + k).value = div.track[k]; showTracks(); drawMap();
}
function drawMap() { const n = div.song.bars.length, el = $("#d-map"); if (el) el.innerHTML = `<div class="dbars">${div.music.map(m => `<i class="${m ? "" : "k"}"></i>`).join("")}</div>${div.rows.map(x => (x.from >= 1 && x.to >= x.from && x.to <= n ? `<span style="left:${(x.from - 1) / n * 100}%;width:${(x.to - x.from + 1) / n * 100}%">${esc(x.name)}</span>` : "")).join("")}`; }
const makes = () => (div.make === "both" ? ["piano", "guitar"] : [div.make]), showTracks = () => dlg.querySelectorAll("[data-for]").forEach(e => { e.hidden = !makes().includes(e.dataset.for); });
function dTiming() {
  const at = dlg.querySelector(".lt")?.scrollTop || 0, t = prac.timing, sum = t.bars.reduce((a, b) => a + b, 0) + t.lead, from = prac.midiBars ? "MIDI" : prac.recBars ? "recording" : "", n = prac.midiBars || prac.recBars;
  const how = { saved: "You set these bars by hand.", chords: "The bars were found by following the chords through the MIDI.", length: `The bars were estimated from the length of the ${from}.`, guess: "The bars are a guess. Add a MIDI of the song, or correct them here." }[t.how]; let s = -1;
  open(`<div class="g"><h2 id="dlg-t">Page timing</h2><p style="margin:0">${how} The chord sheet takes <b>${sum} bars</b>${from ? ` and the ${from} has <b>${from === "recording" ? "about " : ""}${n}</b>` : ""}.</p>
 <div class="lab" style="flex-wrap:wrap">Every sung line ${seg("per", [[1, "1 bar"], [2, "2"], [4, "4"], [8, "8"]], null, "Bars in every sung line")}${doc.timing ? btn("autotime", "Back to automatic") : ""}</div>
 <div class="lt"><span>Before the first line</span><div class="st">${btn("lb", "−", { v: "lead|-1", c: "sq", l: "One bar less" })}<output>${t.lead} bar${t.lead === 1 ? "" : "s"}</output>${btn("lb", "+", { v: "lead|1", c: "sq", l: "One bar more" })}</div>${prac.sheet.lines.map((l, i) => { const x = prac.sheet.secs[l.s], h = l.s !== s && x.name ? `<div class="hd2">${esc(x.name)}</div>` : ""; s = l.s; return l.k === "tab" ? h : h + `<span>${esc(l.k === "ch" ? l.ch.join("  ") : l.parts.map(p => p[1]).join(""))}</span><div class="st">${btn("lb", "−", { v: i + "|-1", c: "sq", l: "One bar less" })}<output>${t.bars[i]} bar${t.bars[i] === 1 ? "" : "s"}</output>${btn("lb", "+", { v: i + "|1", c: "sq", l: "One bar more" })}</div>`; }).join("")}</div>
 <div class="lab" style="flex-wrap:wrap">Turn the page ${seg("early", [[0, "On the bar"], [1, "1 beat early"], [2, "2 beats early"], [4, "4 beats early"]], P.early, "When the page turns")}</div><div class="end">${btn("done", "Done", { c: "go" })}</div></div>`); dlg.querySelector(".lt").scrollTop = at;
}
async function setTiming(lead, bars) { doc.timing = { lead: Math.max(0, lead), bars }; await retime(); }
async function retime() { const text = (await read(doc.sheet)).source, page = prac.page; buildPractice(text, prac.band, prac.here, prac.midi); drawPractice(); prac.page = clamp(page, 0, prac.pages.length - 1); drawSheet(); saveDoc(); dTiming(); }
let taps = [];
async function dMatch(kind) {
  if (!await loadRecording(request, kind)) { dRec(kind); return; } taps = []; const base = Math.round((bandRef() ? (await read(bandRef())).bars[0].bpm : doc.bpm) * 10) / 10;
  open(`<form data-f="match" data-k="${kind}"><h2 id="dlg-t">Match the recording to the bars</h2><p class="note">The pages follow the recording once the app knows its tempo and where bar 1 starts.</p><div class="lab">${btn("mplay", "Play recording")}<output id="m-pos">0.0 s</output></div><div class="two"><label class="fld">Bar 1 starts at (seconds)<input id="m-off" type="number" inputmode="decimal" step="0.01" min="0" value="${doc.recs[kind].offset || 0}"></label><label class="fld">BPM of the recording<input id="m-bpm" type="number" inputmode="decimal" step="0.1" min="30" max="300" value="${doc.recs[kind].bpm || base}"></label></div><div class="lab" style="flex-wrap:wrap">${btn("mstart", "Bar 1 is now")}${btn("mtap", "Tap on every beat")}<span class="note" id="m-note"></span></div>${ends("Save match")}</form>`);
  audioEl.playbackRate = 1; audioEl.ontimeupdate = () => { const o = $("#m-pos"); if (o) o.textContent = audioEl.currentTime.toFixed(1) + " s"; };
}
const HAND = { r: "right hand", l: "left hand", g: "guitar", C: "chord" };
function dNote(i, lane, u) {
  const b = learn.bars[i], beat = M.U * 4 / b.den, where = `Bar ${b.no}, ${!(u % beat) ? "beat" : u % beat === beat / 2 ? "half past beat" : "after beat"} ${Math.floor(u / beat) + 1}`, e = (lane === "C" ? b.chords : b[lane]).find(x => x.t === u); const body = lane === "C" ? `<label class="fld">Chord<input id="q-text" type="text" maxlength="16" autocapitalize="off" autocomplete="off" value="${esc(e?.name || "")}"></label>`
    : lane === "g" ? `<p class="note">Write the fret for each string and leave the others empty.</p><div class="strings">${learn.part.tuning.map((m, s) => `<label>${esc(M.spell(m))}<input type="text" inputmode="numeric" maxlength="2" data-s="${s + 1}" value="${e?.n.find(n => n[0] === s + 1)?.[1] ?? ""}"></label>`).join("")}</div>`
    : `<label class="fld">Notes with their octave, such as C4 Eb4 G4. Leave it empty for silence.<input id="q-text" type="text" maxlength="80" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(e ? e.n.map(p => M.spell(p, learn.part.key)).join(" ") : "")}"></label>`;
  open(`<form data-f="note" data-k="${lane}|${b.no}|${u}"><h2 id="dlg-t">${where}, ${HAND[lane]}</h2>${body}${ends("Save change")}</form>`); dlg.querySelector("input")?.select();
}

function validateFile(file, kind) {
  if (!file) throw new Error("Choose a file.");
  if (!ACC[kind][0].includes(ext(file.name))) {
    throw new Error({ piano: "Choose a .mid file.", guitar: "Choose a .mid, Guitar Pro, .txt or .tab file.", sheet: "Choose a .txt or .tab file.", mp3: "Choose an .mp3 file.", drums: "Choose a .mid file." }[kind]);
  }
  const max = kind === "mp3" ? 100 : kind === "sheet" ? 1 : 20;
  if (!file.size) throw new Error("This file is empty.");
  if (file.size > max * 1048576) throw new Error("Choose a file smaller than " + max + " MB.");
}
async function check(file, kind) {
  validateFile(file, kind);
  const bytes = await file.arrayBuffer();
  const parsed = await parse(bytes.slice(0), file.name);
  const result = { name: file.name, bytes, file: parsed };
  if (kind === "sheet") M.readSheet(parsed.source);
  else if (kind !== "drums") result.part = makePart(parsed, {}, kind);
  return result;
}
async function recordingDuration(file) {
  validateFile(file, "mp3");
  const seconds = await lengthOf(file);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("This MP3 has no playable duration.");
  return seconds;
}
const uid = () => store.newId().slice(0, 10);
const FORM = {
  drums(form) {
    const values = new FormData(form);
    P.drumSounds = Object.fromEntries(DRUM_SOUNDS.map(({ voice }) => [voice, Number(values.get(voice))]));
    keepSettings();
    dlg.close();
    return true;
  },
  async song(form) {
    const { owner } = store.state();
    const title = $("#n-title").value.trim();
    if (!title) throw new Error("Write a song name.");
    const midi = $("#n-midi").files[0];
    const sheet = await sheetFrom("n", title);
    const full = midi && await check(midi, "drums");
    if (full) makePart(full.file, {}, "piano");

    const recordings = [];
    for (const kind of store.KINDS) {
      const file = form.elements["recording-" + kind].files[0];
      if (!file) continue;
      try {
        recordings.push({ kind, file, dur: await recordingDuration(file) });
      } catch (error) {
        throw new Error(REC[kind] + ": " + error.message);
      }
    }

    const song = { v: 1, id: store.newId(), title, bpm: 100, beats: 4, sections: [], recs: {} };
    try {
      if (sheet) song.sheet = await store.putFile(sheet, owner);
      for (const { kind, file, dur } of recordings) {
        if (!await store.putAudio(song.id, kind, file, owner)) {
          throw new Error("This browser could not save the MP3 files. Free some space or add them later.");
        }
        song.recs[kind] = { name: file.name, dur, offset: 0 };
      }
      if (owner !== store.state().owner) throw new Error("Your Alex OS account changed. Add the song again.");
    } catch (error) {
      await store.dropAudio(song.id, null, owner);
      throw error;
    }

    doc = song;
    sec = 0;
    scr = full ? "learn" : sheet ? "practice" : "files";
    if (recordings.length) P.src = "rec:" + recordings[0].kind;
    await saveDoc();
    if (full) { render(); startDivide(full); return true; }
  },
  async file(fm) {
    const k = fm.dataset.k, i = fm.dataset.i, got = await check($("#a-file").files[0], k); if (i !== "" && !got.file.source) { startDivide(got, k, +i); return true; }
    const ref = await store.putFile(got);
    if (k === "drums") { doc.drums = ref; delete doc.timing; P.src = "drums"; doc.bpm = Math.round(got.file.bars[0].bpm); doc.beats = got.file.bars[0].num; if (!M.drumTrack(got.file).hits.length) message = "This MIDI has no drum track, so the click plays in every bar. Its tempo and bars are used for the page turns."; } else doc.sections[i][k] = ref; await saveDoc(); },
  async sheet() { const g = await sheetFrom("a", doc.title); if (!g) throw new Error("Choose a file or paste the chord sheet."); doc.sheet = await store.putFile(g); delete doc.timing; await saveDoc(); },
  async rec(fm) {
    const kind = fm.elements.kind.value, f = $("#a-file").files[0], dur = await recordingDuration(f), like = [doc.recs[kind], ...Object.values(doc.recs)].find(x => x && x.dur && Math.abs(x.dur - dur) < 1.5) || (doc.recs[kind] && !doc.recs[kind].dur ? doc.recs[kind] : null);
    await store.putAudio(doc.id, kind, f); delete audioEl.dataset.f; doc.recs[kind] = { offset: like?.offset || 0, ...(like?.bpm ? { bpm: like.bpm } : {}), name: f.name, dur }; P.src = "rec:" + kind; await saveDoc(); },
  async sec() {
    const name = $("#s-name").value.trim(), f = $("#s-file").files[0], got = f && await check(f, "guitar"); if (got && !got.file.source) { startDivide(got, null, null, name); return true; }
    if (!name) throw new Error(f ? "Write a section name for this text tab." : "Write a section name, or choose a file."); const x = { id: uid(), name }; if (got) { x.guitar = await store.putFile(got); P.inst = "guitar"; } doc.sections.push(x); sec = doc.sections.length - 1; await saveDoc();
  },
  async rename(fm) { const n = $("#r-name").value.trim(); if (!n) throw new Error("Write a section name."); doc.sections[fm.dataset.i].name = n; await saveDoc(); },
  async text() { const t = $("#e-text").value, before = M.readSheet((await read(doc.sheet)).source, doc.title).lines.length, now = M.readSheet(t, doc.title).lines.length; doc.sheet = await store.putFile({ name: /\.(txt|tab)$/i.test(doc.sheet.name) ? doc.sheet.name : doc.sheet.name + ".txt", bytes: new TextEncoder().encode(t).buffer }); if (before !== now) delete doc.timing; await saveDoc(); },
  async options(fm) { const r = doc.sections[fm.dataset.i][fm.dataset.k], from = +$("#o-from").value, to = +$("#o-to").value, max = +$("#o-to").max; if (!(from >= 1 && to >= from && to <= max)) throw new Error("Use bars from 1 to " + max + "."); const track = $("#o-track").value; const next = { ...r, from, to, track: track || undefined }; if (next.track !== r.track) delete next.edits; makePart(await read(r), next, fm.dataset.k); doc.sections[fm.dataset.i][fm.dataset.k] = next; await saveDoc(); },
  async cut() { const f = $("#c-file").files[0]; if (f && TXT.includes(ext(f.name))) throw new Error("Choose a MIDI or Guitar Pro file. A text tab has no bars to divide."); const got = await check(f, "guitar"); startDivide(got); return true; },
  async divide() {
    const n = div.song.bars.length, ks = makes(), rows = div.rows; hush(); if (!rows.length) throw new Error("Add at least one section.");
    rows.forEach((x, i) => { x.name = x.name.trim(); if (!x.name) throw new Error(`Write a name for section ${i + 1}.`); if (!(Number.isInteger(x.from) && Number.isInteger(x.to) && x.from >= 1 && x.to >= x.from && x.to <= n)) throw new Error(`${x.name} needs a first and last bar between 1 and ${n}.`); if (!div.music.slice(x.from - 1, x.to).some(Boolean)) throw new Error(`${x.name} has no notes in bars ${x.from} to ${x.to}.`); });
    for (const k of ks) makePart(div.got.file, { track: div.track[k] || undefined, from: rows[0].from, to: rows[0].to }, k); const ref = await store.putFile(div.got); let open1 = null;
    const mine = (y, k) => !y[k] || y[k].f === ref.f;
    rows.forEach((x, i) => {
      const target = i === 0 && div.target != null ? doc.sections[div.target] : null, same = doc.sections.filter(y => y.name.toLowerCase() === x.name.toLowerCase()); let to = target || same.find(y => ks.every(k => mine(y, k))) || same.find(y => ks.some(k => mine(y, k)));
      if (!to) doc.sections.push(to = { id: uid(), name: same.length ? x.name + " (" + (same.length + 1) + ")" : x.name });
      for (const k of ks) { const was = to[k], track = div.track[k]; if (was && was.f !== ref.f && !(target && k === div.k)) continue; to[k] = { ...ref, from: x.from, to: x.to, ...(track ? { track } : {}), ...(was?.edits && was.f === ref.f && (was.track || "") === track ? { edits: was.edits } : {}) }; }
      open1 ??= doc.sections.indexOf(to);
    });
    /* a full song also gives Practice its tempo, bars and drums */
    const used = rows.reduce((a, x) => a + x.to - x.from + 1, 0), whole = rows.length > 1 || used < (div.last - div.first + 1) * .6; if (!div.got.file.gp && whole) { doc.full = ref; if (!doc.drums) { doc.bpm = Math.round(div.song.bars[0].bpm); doc.beats = div.song.bars[0].num; delete doc.timing; } }
    if (!ks.includes(P.inst)) P.inst = ks[0]; if (div.target != null && div.k) P.inst = div.k; sec = open1; scr = "learn"; div = null; await saveDoc();
  },
  async match(fm) { const o = +$("#m-off").value, b = +$("#m-bpm").value; if (!(o >= 0)) throw new Error("Write the second where bar 1 starts."); if (!(b >= 30 && b <= 300)) throw new Error("Write a BPM from 30 to 300."); const was = doc.recs[fm.dataset.k]; for (const x of Object.values(doc.recs)) if (x === was || (x.dur && was.dur && Math.abs(x.dur - was.dur) < 1.5)) Object.assign(x, { offset: o, bpm: b }); if (!bandRef()) doc.bpm = b; await saveDoc(); },
  async note(fm) {
    const key = fm.dataset.k, lane = key[0], r = doc.sections[sec][P.inst]; let v;
    if (lane === "C") { v = $("#q-text").value.trim(); if (v && !M.chordTones(v)) throw new Error("Write a chord such as Am, F#7 or G/B."); } else if (lane === "g") { v = [...dlg.querySelectorAll("[data-s]")].filter(i => i.value.trim()).map(i => { const f = +i.value; if (!Number.isInteger(f) || f < 0 || f > 24) throw new Error("Write frets from 0 to 24."); return [+i.dataset.s, f]; }); } else v = M.noteNumbers($("#q-text").value);
    r.edits = { ...r.edits, [key]: v }; await saveDoc(); dlg.close(); const page = learn.page, part = makePart(await read(r), r, P.inst); learn = { part, page, bars: part.bars }; loadLearn(); layoutLearn(); return true;
  },
};
let busy = false;
dlg.addEventListener("submit", async e => { e.preventDefault(); if (busy) return; busy = true; const fm = e.target, go = fm.querySelector(".go"), t = go.textContent; go.disabled = true; try { if (!await FORM[fm.dataset.f](fm)) { dlg.close(); keepSettings(); render(); } } catch (x) { fail(x.message || "This did not work. Try again."); } finally { busy = false; go.disabled = false; go.textContent = t; } });
dlg.addEventListener("close", () => { if (ear.on) hush(); div = null; if (!player.on) { audioEl.pause(); audioEl.ontimeupdate = null; } });

/* ---------- actions ---------- */
const press = b => b.parentNode.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b));
const ACT = {
  async lib() { scr = "library"; message = ""; player.pause(); list = await store.songs(); render(); }, open(v) { const [id, w] = v.split("|"); openSong(id, w); }, scr(v) { scr = v; message = ""; render(); }, play: toggle, restart() { seek(0); }, jump(v) { if (prac) seek(prac.bars[Math.min(prac.bars.length - 1, +v)].sec); }, hush() { say(""); relayout(); },
  sec(v) { sec = +v; render(); }, inst(v) { P.inst = v; editing = false; keepSettings(); render(); }, view(v) { P.view = v; if (v === "notes") editing = false; keepSettings(); render(); }, edit() { editing = !editing; if (editing && P.inst === "piano") P.view = "tab"; render(); },
  tg(v, b) { P[v] = !P[v]; b.setAttribute("aria-pressed", P[v]); if (prac) prac.auto4 = null; keepSettings(); }, count(v, b) { P.count = +v; press(b); keepSettings(); },
  src(v) {
    const [a, k] = v.split("+"); if (k !== undefined) { $("#src").value = P.now; return a === "rec" ? dRec(k) : dFile("drums"); }
    const p = prac.page, pos = player.pos; if (player.on) { player.pause(); stopped(); } P.src = P.now = v; keepSettings(); drawPractice(); player.pos = pos; prac.page = Math.min(p, prac.pages.length - 1); drawSheet(); if (recKind()) loadRecording(request, recKind()); if (v === "drums") loadKit(); },
  slow() { speed(pct() - 5); }, fast() { speed(pct() + 5); }, reset() { speed(100); }, size(v) { P.size = +v === 0 ? 1 : clamp(Math.round((P.size + .08 * v) * 100) / 100, .5, 1.8); $('[data-a=size][data-v="0"]').setAttribute("aria-pressed", P.size === 1); layoutSheet(); keepSettings(); },
  full() { setFull(!app.classList.contains("full")); }, timing() { if (prac) dTiming(); }, early(v) { P.early = +v; keepSettings(); dTiming(); }, per(v) { setTiming(prac.timing.lead, prac.sheet.lines.map((l, i) => (l.k === "ly" ? +v : prac.timing.bars[i]))); }, lb(v) { const [i, d] = v.split("|"), t = prac.timing; if (i === "lead") setTiming(t.lead + +d, [...t.bars]); else { const b = [...t.bars]; b[i] = clamp(b[i] + +d, 0, 64); setTiming(t.lead, b); } }, autotime() { delete doc.timing; retime(); }, done() { dlg.close(); },
  close() { dlg.close(); }, newsong: dSong, drumsetup: dDrums, addsec: dSection,
  async hearsound(voice, button) {
    button.disabled = true;
    try {
      await previewDrum(voice, Number(dlg.querySelector("#drum-" + voice).value));
    } catch (error) {
      fail(error.message || "This drum sound could not be played.");
    } finally {
      button.disabled = false;
    }
  }, addfile: dFile, edittext: () => dText().catch(e => say(e.message)), options: dOptions, cut: dCut, rename: dRename, match: v => dMatch(v).catch(e => say(e.message)),
  async rm(v) { const [k, i] = v.split("|"); if (i != null) { delete doc.sections[i][k]; if (!doc.sections[i].piano && !doc.sections[i].guitar) doc.sections.splice(i, 1); } else { if (k === "drums" && !doc.drums) delete doc.full; delete doc[k]; } if (k === "sheet") delete doc.timing; await saveDoc(); render(); },
  addrec: dRec, async rmrec(k) { await store.dropAudio(doc.id, k); delete audioEl.dataset.f; delete doc.recs[k]; await saveDoc(); render(); },
  async both() { const a = P.inst, b = other(a); let n = 0; for (const x of doc.sections) if (!x[a] && x[b] && MID.includes(ext(x[b].name))) { const part = { f: x[b].f, name: x[b].name, ...(x[b].from ? { from: x[b].from, to: x[b].to } : {}) }; makePart(await read(part), part, a); x[a] = part; n++; } if (n) { await saveDoc(); render(); } },
  async rmsec(i) { doc.sections.splice(i, 1); dlg.close(); await saveDoc(); render(); }, async shift(v) { const [i, d] = v.split("|").map(Number), [x] = doc.sections.splice(i, 1); doc.sections.splice(i + d, 0, x); dlg.close(); await saveDoc(); render(); }, async unedit(v) { const [k, i] = v.split("|"); delete doc.sections[i][k].edits; dlg.close(); await saveDoc(); render(); },
  async autodivide() { const sheet = doc.sheet ? await read(doc.sheet).then(x => M.readSheet(x.source, doc.title)).catch(() => null) : null; if (!div) return; const found = M.divide(div.song, sheet); if (found.sections.length) div.rows = found.sections.map(x => ({ ...x })); div.said = SAID[found.source]; hush(); dDivide(); },
  whole() { div.rows = [{ name: div.rows[0]?.name || "", from: div.first, to: div.last }]; div.said = ""; hush(); dDivide(); }, addrow() { const l = div.rows.at(-1), n = div.song.bars.length, a = Math.min(n, l ? (l.to || 0) + 1 : div.first); div.rows.push({ name: "", from: a, to: Math.min(n, a + 7) }); dDivide(); [...dlg.querySelectorAll("[data-k=name]")].at(-1).focus(); }, droprow(i) { div.rows.splice(i, 1); hush(); dDivide(); },
  uselist() { try { div.rows = M.parseRanges($("#d-paste").value, div.song.bars.length); div.said = ""; dDivide(); } catch (e) { fail(e.message); } },
  hearrow(i, b) {
    const was = ear.on && ear.row === i; hush(); if (was) return; const x = div.rows[i], k = makes().includes(P.inst) ? P.inst : makes()[0], track = div.track[k] || undefined; try { if (!(x.from >= 1 && x.to >= x.from && x.to <= div.song.bars.length)) throw new Error("Write the bars first."); const part = makePart(div.got.file, { track, from: x.from, to: x.to }, k), l = part.bars.at(-1); ear.load({ events: notesOf(partNotes(part)), bars: part.bars, end: l.sec + l.dur }); ear.setRate(1); ear.play(0, 0); ear.row = i; b.innerHTML = ICON.pause; b.setAttribute("aria-label", "Stop"); fail(""); } catch (e) { fail(e.message); } },
  async prompt() { const t = `Analyze the MIDI I supplied for piano or guitar practice. Select one representative occurrence of each main section, such as intro, verse, chorus, bridge, solo or outro. Use the original bar numbers, starting at 1 and counting pickup or silent bars. The song has ${div.song.bars.length} bars. Return only one line per section in this format: Verse | 5-12`; try { await navigator.clipboard.writeText(t); $("#c-note").textContent = "Copied. Paste the answer in the box above."; } catch { $("#c-note").textContent = t; } },
  mplay(v, b) { if (audioEl.paused) { audioEl.play().then(() => (b.textContent = "Pause recording")).catch(() => fail("The recording could not be played.")); } else { audioEl.pause(); b.textContent = "Play recording"; } }, mstart() { $("#m-off").value = audioEl.currentTime.toFixed(2); },
  mtap() { const n = performance.now(); if (taps.length && n - taps.at(-1) > 2500) taps = []; taps.push(n); if (taps.length < 4) { $("#m-note").textContent = "Keep tapping…"; return; } const b = 60000 * (taps.length - 1) / (n - taps[0]); $("#m-bpm").value = b.toFixed(1); $("#m-note").textContent = taps.length + " taps"; },
  delsong(id) {
    const song = list.find(entry => entry.id === id);
    if (!song) return;
    open(`<div class="g"><h2 id="dlg-t">Delete ${esc(song.title)}?</h2><p style="margin:0">This removes the song from your library${store.state().signedIn ? " on all your devices" : ""} and removes its recordings from this device. It cannot be undone.</p><div class="end">${btn("close", "Cancel")}${btn("delyes", "Delete song", { v: id, c: "go" })}</div></div>`);
  },
  async delyes(id, button) {
    button.disabled = true;
    try {
      await store.remove(id);
      dlg.close();
      await ACT.lib();
    } finally {
      button.disabled = false;
    }
  },
  async move(v, b) { b.disabled = true; try { await store.moveDeviceSongs(); ACT.lib(); } finally { b.disabled = false; } }, async sample() { await addSample(); list = await store.songs(); render(); },
};
async function addSample() {
  const all = await (await fetch(new URL("./sample.json", import.meta.url))).json(), get = n => store.putFile({ name: n, bytes: Uint8Array.from(atob(all[n]), c => c.charCodeAt(0)).buffer }), d = { v: 1, id: store.newId(), title: "Auld Lang Syne", bpm: 88, beats: 4, sections: [], sheet: await get("auld-lang-syne.txt"), drums: await get("auld-lang-syne-band.mid") };
  for (const [n, g] of [["Intro", "intro-guitar.gp"], ["Verse", "verse-guitar.gp"], ["Chorus", "chorus-guitar.mid"], ["Solo", "solo-guitar.mid"], ["Outro", "outro-guitar.txt"]]) d.sections.push({ id: uid(), name: n, piano: await get(n.toLowerCase() + "-piano.mid"), guitar: await get(g) }); await store.save(d);
}
document.addEventListener("click", e => {
  const b = e.target.closest("[data-a]"); if (b) { Promise.resolve(ACT[b.dataset.a](b.dataset.v, b)).catch?.(x => say(x.message)); return; }
  const i = e.target.closest(".bars i"); if (i && prac) seek(prac.bars[+i.dataset.b].sec);
});
document.addEventListener("input", e => { const t = e.target; if (t.id === "speed") speed(+t.value); if (div && t.dataset.r) { div.rows[t.dataset.r][t.dataset.k] = t.dataset.k === "name" ? t.value : t.value === "" ? 0 : +t.value; drawMap(); } });
document.addEventListener("change", e => { const t = e.target; if (t.id === "src") ACT.src(t.value); if (div && t.id === "d-make") { div.make = t.value; hush(); showTracks(); } if (div && /^d-(piano|guitar)$/.test(t.id)) { div.track[t.id.slice(2)] = t.value; hush(); } if (t.id === "bpm") { doc.bpm = clamp(+t.value || 100, 30, 300); t.value = doc.bpm; saveDoc(); } if (t.id === "beats") { doc.beats = clamp(Math.round(+t.value) || 4, 2, 12); t.value = doc.beats; saveDoc(); } if (t.id === "title") { doc.title = t.value.trim() || doc.title; t.value = doc.title; $(".top h1").textContent = doc.title; saveDoc(); } });
/* tap the sides or swipe to turn; in edit mode a tap picks a note */
let pt; document.addEventListener("pointerdown", e => { pt = e.isPrimary && e.target.closest("#stage") && !e.target.closest("button") ? [e.clientX, e.clientY] : null; });
document.addEventListener("pointercancel", () => { pt = null; });
document.addEventListener("pointerup", e => {
  if (!pt) return; const dx = e.clientX - pt[0], dy = e.clientY - pt[1]; pt = null; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) { turnPage(dx < 0 ? 1 : -1); return; } if (Math.abs(dx) > 12 || Math.abs(dy) > 12) return;
  if (editing && learn?.geo) { const r = $("#score").getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; for (const [i, g] of Object.entries(learn.geo)) { const lane = x >= g.left && x < g.right && g.lanes.find(l => y >= l[1] && y < l[2]); if (!lane) continue; const b = learn.bars[i], step = lane[0] === "C" ? M.beatLen(b) : 12, spots = [...new Set([...Array.from({ length: Math.ceil(b.len / step) }, (_, n) => n * step), ...(lane[0] === "C" ? b.chords : b[lane[0]]).map(q => q.t)])], ev = lane[0] === "C" ? null : b[lane[0]].find(q => x >= g.x(q.t) - (lane[0] === "g" ? 12 : 0) && x < g.x(q.t) + (lane[0] === "g" ? 14 : (g.x(q.t + q.d) - g.x(q.t)) * .9)); const u = ev ? ev.t : spots.reduce((a, c) => (Math.abs(g.x(c) + (lane[0] === "g" ? 0 : 6) - x) < Math.abs(g.x(a) + (lane[0] === "g" ? 0 : 6) - x) ? c : a)); dNote(+i, lane[0], u); return; } return; }
  turnPage(e.clientX < innerWidth / 2 ? -1 : 1);
});
document.addEventListener("keydown", e => { if (dlg.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return; const d = { ArrowRight: 1, PageDown: 1, ArrowLeft: -1, PageUp: -1 }[e.key]; if (d) { e.preventDefault(); turnPage(d); } if (e.key === " " && e.target.tagName !== "BUTTON" && $("[data-a=play]")) { e.preventDefault(); toggle(); } });
let rz; const ro = new ResizeObserver(() => { clearTimeout(rz); rz = setTimeout(() => { revealSection(); relayout(); }, 60); }); ro.observe(document.body);

/* ---------- start ---------- */
async function changed(c) {
  if (c.account) {
    request++;
    parsed.clear();
    if (dlg.open) dlg.close();
    if (audioEl.src) { audioEl.pause(); audioEl.removeAttribute("src"); audioEl.load(); }
    doc = null;
    scr = "library";
  }
  if (c.songs) { list = await store.songs(); const now = doc && list.find(d => d.id === doc.id); if (scr === "library") { if (!dlg.open) render(); return; } if (now && JSON.stringify(tidy(structuredClone(now))) !== JSON.stringify(doc) && !player.on && !dlg.open) { doc = tidy(structuredClone(now)); render(); } }
  const syncStatus = $("#sync");
  if (syncStatus) {
    const state = store.state();
    syncStatus.textContent = state.status;
    $("#sync-sign-in").hidden = !state.canSignIn;
  }
}
list = await store.songs();
render();
store.start(changed);
document.fonts?.ready.then(relayout);
