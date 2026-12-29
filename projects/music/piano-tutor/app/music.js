// Reads MIDI, Guitar Pro, text tabs and chord sheets. No DOM in here, so it can be tested on its own.
export const U = 48; // time units in a quarter note: 12 = sixteenth, 16 = triplet eighth
const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const byT = (a, b) => a.t - b.t;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/* ---------- MIDI ---------- */
export function readMidi(buffer) {
  const view = new DataView(buffer), decoder = new TextDecoder();
  let pos = 0, limit = view.byteLength;
  const need = n => { if (n < 0 || n > limit - pos) throw new Error("The MIDI file ends unexpectedly."); };
  const u8 = () => { need(1); return view.getUint8(pos++); };
  const u16 = () => { need(2); pos += 2; return view.getUint16(pos - 2); };
  const u32 = () => { need(4); pos += 4; return view.getUint32(pos - 4); };
  const read = n => { need(n); pos += n; return new Uint8Array(buffer, pos - n, n); };
  const vlq = () => { let v = 0; for (let i = 0; i < 4; i++) { const b = u8(); v = v * 128 + (b & 127); if (b < 128) return v; } throw new Error("The MIDI file contains an invalid event length."); };
  if (limit < 14 || u32() !== 0x4d546864) throw new Error("Choose a standard .mid or .midi file.");
  const size = u32(); need(size);
  if (size < 6) throw new Error("The MIDI header is incomplete.");
  const format = u16(), count = u16(), division = u16();
  if (format > 1) throw new Error("This app reads MIDI formats 0 and 1.");
  if (!division || division & 0x8000) throw new Error("This MIDI uses timecode timing. Export it with ticks per quarter note.");
  pos = 8 + size;
  const parts = [], meters = [], tempos = [], markers = [], keys = [];
  let index = 0, notes = 0;
  while (index < count && pos < view.byteLength) {
    const type = u32(), length = u32(); need(length);
    const end = pos + length;
    if (type !== 0x4d54726b) { pos = end; continue; }
    limit = end;
    let tick = 0, running = null, name = "";
    const channels = new Map(), active = new Map(), programs = new Uint8Array(16);
    const finish = (ch, pitch, start, stop) => {
      if (!channels.has(ch)) channels.set(ch, { ch, notes: [], programs: new Map() });
      const c = channels.get(ch);
      c.notes.push({ tick: start.tick, end: Math.max(start.tick + 1, stop), pitch, vel: start.vel });
      c.programs.set(start.program, (c.programs.get(start.program) || 0) + 1);
      if (++notes > 200000) throw new Error("This MIDI has too many notes.");
    };
    while (pos < end) {
      tick += vlq();
      let status = u8();
      if (status < 128) { if (running === null) throw new Error("The MIDI contains a note event with no status byte."); pos--; status = running; }
      if (status === 255) {
        const meta = u8(), data = read(vlq());
        if (meta === 3 && !name) name = decoder.decode(data).replace(/\0/g, "").trim();
        if ([1, 6, 7].includes(meta) && data.length <= 160) { const m = sectionMarker(decoder.decode(data).replace(/\0/g, ""), meta !== 1); if (m) markers.push({ tick, name: m }); }
        if (meta === 0x58 && data.length >= 2 && data[0] && data[1] <= 6) meters.push({ tick, num: data[0], den: 2 ** data[1] });
        if (meta === 0x59 && data.length === 2) keys.push((data[0] << 24) >> 24);
        if (meta === 0x51 && data.length === 3) { const us = data[0] * 65536 + data[1] * 256 + data[2]; if (us) tempos.push({ tick, bpm: 6e7 / us }); }
        if (meta === 0x2f) break;
      } else if (status === 240 || status === 247) { read(vlq()); running = null; }
      else if (status < 240) {
        running = status;
        const ch = status & 15, cmd = status >> 4, a = u8(), b = cmd === 12 || cmd === 13 ? 0 : u8();
        if (a > 127 || b > 127) throw new Error("The MIDI contains malformed channel data.");
        if (cmd === 12) programs[ch] = a;
        if (cmd !== 8 && cmd !== 9) continue;
        const key = ch * 128 + a;
        if (cmd === 9 && b) { if (!active.has(key)) active.set(key, []); active.get(key).push({ tick, vel: b, program: programs[ch] }); }
        else if (active.get(key)?.length) finish(ch, a, active.get(key).shift(), tick);
      } else throw new Error("The MIDI contains an unsupported system event.");
    }
    for (const [key, starts] of active) for (const s of starts) finish(key >> 7, key & 127, s, tick);
    for (const c of channels.values()) parts.push({
      id: String(parts.length), name: name || "Track " + (index + 1), channel: c.ch + 1, drum: c.ch === 9,
      program: [...c.programs].sort((a, b) => b[1] - a[1])[0][0], notes: c.notes.sort((a, b) => a.tick - b.tick),
    });
    pos = end; limit = view.byteLength; index++;
  }
  if (index !== count) throw new Error("Some tracks are missing from this MIDI.");
  if (!parts.length) throw new Error("This MIDI has no notes.");
  const sort = list => list.sort((a, b) => a.tick - b.tick);
  const midi = { division, parts, meters: sort(meters), tempos: sort(tempos), markers: sort(markers), key: keys[0] };
  midi.bars = midiBars(midi);
  return midi;
}
function midiBars(midi) {
  const { division, meters, tempos } = midi;
  const end = Math.max(...midi.parts.map(p => p.notes.reduce((m, n) => Math.max(m, n.tick + 1, n.end), 1)));
  const map = [{ tick: 0, sec: 0, bpm: 120 }];
  for (const t of tempos) { const l = map.at(-1), sec = l.sec + (t.tick - l.tick) / division * 60 / l.bpm; if (t.tick === l.tick) l.bpm = t.bpm; else map.push({ tick: t.tick, sec, bpm: t.bpm }); }
  midi.secAt = tick => { let i = map.length - 1; while (i && map[i].tick > tick) i--; return map[i].sec + (tick - map[i].tick) / division * 60 / map[i].bpm; };
  const bars = [];
  let start = 0, m = 0, num = 4, den = 4;
  const lastOn = Math.max(...midi.parts.map(p => p.notes.at(-1).tick));
  while (start < end && (start <= lastOn || !bars.length)) {
    if (bars.length >= 2000) throw new Error("This MIDI is longer than 2,000 bars.");
    while (meters[m]?.tick <= start) ({ num, den } = meters[m++]);
    const stop = Math.min(start + Math.max(1, Math.round(division * num * 4 / den)), meters[m]?.tick ?? Infinity);
    const sec = midi.secAt(start), dur = midi.secAt(stop) - sec, len = (stop - start) / division * U;
    bars.push({ no: bars.length + 1, start, stop, num, den, len, sec, dur, bpm: len / U * 60 / dur });
    start = stop;
  }
  return bars;
}
const barIndex = (bars, tick) => { let a = 0, b = bars.length - 1; while (a < b) { const c = (a + b + 1) >> 1; if (bars[c].start <= tick) a = c; else b = c - 1; } return a; };

/* ---------- section names and automatic cutting (kept from the first Piano Tab Reader) ---------- */
export function sectionMarker(text, allowEnd) {
  const label = text.trim().replace(/^\[|\]$/g, "").trim().replace(/[_-]+/g, " ");
  if (allowEnd && /^(?:end(?: of song)?|fine)$/i.test(label)) return "End";
  const m = /^(intro(?:duction)?|verse|pre\s*chorus|chorus|post\s*chorus|refrain|bridge|(?:piano |keyboard |guitar |synth )?solo|interlude|breakdown|instrumental|outro|coda|hook|riff|theme|part [a-z]|section [a-z])(?:\s*\d+|\s+[a-z])?$/i.exec(label);
  if (!m) return "";
  const type = m[1].toLowerCase().replace(/^(pre|post)\s*chorus$/, "$1-Chorus");
  return type === "refrain" ? "Chorus" : type === "introduction" ? "Intro" : type.replace(/\b[a-z]/g, c => c.toUpperCase());
}
/* sections of a full song: from the chord sheet if its chords can be followed, from names in the file, or from repeats */
export function divide(midi, sheet) {
  if (sheet && !midi.markers.some(m => m.name !== "End")) {
    const h = harmonyOf(midi), a = h && lineBars(sheet, { harmony: h });
    if (a?.how === "chords") {
      placeSheet(sheet, a); const seen = new Set(), list = [];
      for (const x of sheet.secs) { const name = x.name.replace(/\s*(?:\d+|x\s*\d+|\(.*\))\s*$/i, "").trim(); if (!name || x.end <= x.start || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase()); list.push({ name: name.slice(0, 40), from: x.start + 1, to: Math.min(midi.bars.length, x.end) }); }
      if (list.length > 1) return { source: "sheet", sections: list };
    }
  }
  return findSections(midi);
}
export const barsWithMusic = midi => { const has = midi.bars.map(() => false); for (const p of pitched(midi)) for (const n of p.notes) if (n.tick < midi.bars.at(-1).stop) has[barIndex(midi.bars, n.tick)] = true; return has; };
export function findSections(midi) {
  const { bars } = midi, notes = pitched(midi).flatMap(p => p.notes), sig = bars.map(() => []);
  for (const n of notes) { const i = barIndex(bars, n.tick), b = bars[i]; sig[i].push(Math.round(96 * (n.tick - b.start) / (b.stop - b.start)) + ":" + n.pitch); }
  const music = sig.map(s => s.length > 0);
  const bounds = [];
  for (const { tick, name } of midi.markers) { if (tick >= bars.at(-1).stop) break; const i = barIndex(bars, tick); if (bounds.at(-1)?.i !== i) bounds.push({ name, i }); }
  if (bounds.some(b => b.name !== "End")) {
    if (bounds[0].i > 0) bounds.unshift({ name: "Opening", i: 0 });
    const used = new Set();
    return { source: "markers", sections: bounds.flatMap(({ name, i }, k) => { const stop = bounds[k + 1]?.i ?? bars.length; if (name === "End" || used.has(name) || !music.slice(i, stop).some(Boolean)) return []; used.add(name); return [{ name, from: i + 1, to: stop }]; }) };
  }
  const first = music.indexOf(true), last = music.lastIndexOf(true);
  if (first < 0) return { source: "preview", sections: [] };
  if (last - first < 8) return { source: "preview", sections: [{ name: "Part A", from: first + 1, to: last + 1 }] };
  const found = parts(midi, sig, first, last), many = found.length > 1;
  return { source: many ? "repeats" : "preview", sections: many ? found : [{ name: "Part A", from: first + 1, to: Math.min(last + 1, first + 8) }] };
}
/* Songs are built from four-bar phrases. Compare them, join the ones that always come together, and keep each different part once. */
function parts(midi, sig, first, last) {
  const { bars } = midi, UNIT = 4, feel = bars.map(() => new Float64Array(15));
  for (const p of midi.parts) for (const n of p.notes) { const f = feel[barIndex(bars, n.tick)]; if (p.drum) f[12 + (n.pitch < 37 ? 0 : n.pitch < 42 ? 1 : 2)] += .5; else f[n.pitch % 12] += Math.min(1, (n.end - n.tick) / midi.division / 2); }
  const phrases = []; for (let b = first; b <= last; b += UNIT) { const to = Math.min(last, b + UNIT - 1), ev = new Set(), f = new Float64Array(15); for (let k = b; k <= to; k++) { sig[k].forEach(x => ev.add(k - b + "/" + x)); feel[k].forEach((v, q) => { f[q] += v; }); } phrases.push({ from: b + 1, to: to + 1, ev, f }); }
  const cos = (a, b) => { let x = 0, y = 0, z = 0; for (let i = 0; i < 15; i++) { x += a[i] * b[i]; y += a[i] ** 2; z += b[i] ** 2; } return x / Math.sqrt(y * z || 1); };
  const like = (a, b) => { let both = 0; for (const x of a.ev) if (b.ev.has(x)) both++; const same = both / Math.max(1, a.ev.size + b.ev.size - both), drums = x => x.f[12] + x.f[13] + x.f[14] > .9; return (a.to - a.from === b.to - b.from ? .6 : .3) * same + .4 * cos(a.f, b.f) - (drums(a) !== drums(b) ? .1 : 0); };
  const kinds = []; let seq = phrases.map(p => { let best = -1, top = .7; kinds.forEach((k, i) => { const v = like(k, p); if (v > top) { top = v; best = i; } }); if (best < 0) best = kinds.push(p) - 1; return { id: String(best), from: p.from, to: p.to }; });
  for (;;) {
    const pairs = new Map(); for (let i = 0; i + 1 < seq.length; i++) { const a = seq[i], b = seq[i + 1], k = a.id + "+" + b.id; if (b.to - a.from + 1 > UNIT * 2) continue; const q = pairs.get(k) || { n: 0, end: -1, at: i }; if (i > q.end) { q.n++; q.end = i + 1; } pairs.set(k, q); }
    const best = [...pairs].filter(([, q]) => q.n > 1).sort((a, b) => b[1].n - a[1].n || a[1].at - b[1].at)[0]; if (!best) break;
    const out = []; for (let i = 0; i < seq.length; i++) { const a = seq[i], b = seq[i + 1]; if (b && a.id + "+" + b.id === best[0]) { out.push({ id: "(" + best[0] + ")", from: a.from, to: b.to }); i++; } else out.push(a); } seq = out;
  }
  const times = id => seq.filter(x => x.id === id).length, joined = [];
  for (const x of seq) { const l = joined.at(-1); if (l && times(l.id) === 1 && times(x.id) === 1 && l.to - l.from + 1 === UNIT && joined.length > 1 && x !== seq.at(-1) && x.to - l.from + 1 <= UNIT * 2) { l.to = x.to; continue; } joined.push({ ...x }); }
  const seen = new Set(), list = joined.filter(x => !seen.has(x.id) && seen.add(x.id)); let letter = 0;
  return list.map(x => { const once = times(x.id) === 1, name = once && x.from === first + 1 && x.to - x.from < UNIT * 2 ? "Intro" : once && x.to === last + 1 ? "Outro" : "Part " + String.fromCharCode(65 + letter++ % 26); return { name, from: x.from, to: x.to }; });
}

/* ---------- choosing tracks ---------- */
const pitched = midi => midi.parts.filter(p => !p.drum);
const isGuitar = p => (p.program >= 24 && p.program <= 31) || /guit|gtr/i.test(p.name);
const isBass = p => (p.program >= 32 && p.program <= 39) || /\bbass\b/i.test(p.name);
const median = list => list.map(n => n.pitch).sort((a, b) => a - b)[list.length >> 1];
export const trackList = midi => pitched(midi).map(p => ({ id: p.id, name: p.name + " (" + p.notes.length + " notes)" }));
function pianoHands(midi, track) {
  const all = pitched(midi);
  if (!all.length) throw new Error("This MIDI only has drums. Add it under Practice.");
  const one = all.find(p => p.id === track), pianos = all.filter(p => p.program <= 7 && !isGuitar(p) && !isBass(p));
  const use = one ? [one] : pianos.length ? pianos : all;
  if (use.length === 2) { const [a, b] = [...use].sort((x, y) => median(y.notes) - median(x.notes)); return [a.notes, b.notes]; }
  const notes = use.flatMap(p => p.notes).sort((a, b) => a.tick - b.tick);
  return [notes.filter(n => n.pitch >= 60), notes.filter(n => n.pitch < 60)];
}

/* ---------- rhythm: put played notes on a readable grid ---------- */
function rhythm(notes, bars, division) {
  const groups = new Map(), win = new Map(), abs = [];
  let at = 0; for (const b of bars) { abs.push(at); at += b.len; }
  const items = notes.map(n => { const i = barIndex(bars, n.tick), b = bars[i], x = (n.tick - b.start) / division * U; return { n, i, x, w: i + ":" + Math.floor((x + 3) / U) }; }).filter(o => o.n.tick < bars.at(-1).stop);
  for (const o of items) { if (!win.has(o.w)) win.set(o.w, []); win.get(o.w).push(o.x); }
  const grids = new Map();
  for (const [w, xs] of win) {
    const err = g => xs.reduce((s, x) => s + Math.abs(x - Math.round(x / g) * g), 0) / xs.length;
    const e16 = err(12), e3 = err(16);
    grids.set(w, e16 <= 1.3 ? 12 : e3 < e16 * .6 && e3 < 2 ? 16 : err(6) < e16 * .5 ? 6 : 12);
  }
  for (const o of items) {
    const g = grids.get(o.w), t = abs[o.i] + Math.round(o.x / g) * g;
    if (t >= at) continue;
    const off = t + Math.max(3, (o.n.end - o.n.tick) / division * U);
    let e = groups.get(t); if (!e) groups.set(t, e = { t, n: new Map(), off, g });
    e.off = Math.max(e.off, off); e.n.set(o.n.pitch, 1);
  }
  const ev = [...groups.values()].sort(byT);
  return ev.map((e, i) => {
    const next = ev[i + 1]?.t ?? at, room = next - e.t, held = e.off - e.t;
    const g = Math.max(e.g, 6);
    const d = held >= room * .55 || room - held <= 12 ? (held > room || ev[i + 1] ? room : Math.min(room, Math.max(g, Math.round(held / 12) * 12))) : clamp(Math.round(held / g) * g, g, room);
    return { t: e.t, d, n: [...e.n.keys()].sort((a, b) => a - b) };
  });
}
/* cut events at bar lines; "tie" marks the rest of a note that started earlier */
function perBar(events, bars) {
  const out = bars.map(() => []); let i = 0, start = 0;
  const starts = bars.map(b => (start += b.len) - b.len), end = start;
  for (const e of events) {
    while (i < bars.length - 1 && starts[i + 1] <= e.t) i++;
    let t = e.t, left = Math.min(e.d, end - e.t), k = i, first = true;
    while (left > 0 && k < bars.length) { const d = Math.min(left, starts[k] + bars[k].len - t); out[k].push({ t: t - starts[k], d, n: e.n, tie: !first, more: left > d, full: first ? e.d : left }); first = false; left -= d; t += d; k++; }
  }
  return out;
}

/* ---------- keys and note names ---------- */
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88], MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
export function findKey(notes) {
  const w = new Float64Array(12); for (const n of notes) w[n.pitch % 12] += Math.min(4, (n.end - n.tick) / 240 + .5);
  let best = -Infinity, key = 0;
  const corr = (p, r) => { const mw = w.reduce((a, b) => a + b) / 12, mp = p.reduce((a, b) => a + b) / 12; let s = 0, a = 0, b = 0; for (let i = 0; i < 12; i++) { const x = w[(i + r) % 12] - mw, y = p[i] - mp; s += x * y; a += x * x; b += y * y; } return s / Math.sqrt(a * b || 1); };
  const fifths = r => { const f = (r * 7) % 12; return f > 6 ? f - 12 : f; };
  for (let r = 0; r < 12; r++) { const M = corr(MAJOR, r), m = corr(MINOR, r); if (M > best) { best = M; key = fifths(r); } if (m > best) { best = m; key = fifths((r + 3) % 12); } }
  return key;
}
export const vexKey = k => ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"][clamp(k, -7, 7) + 7];
export function spell(midi, key = 0, octave = true) {
  let p = (midi * 7) % 12; while (p < key - 3) p += 12; while (p > key + 8) p -= 12;
  const letter = "FCGDAEB"[(((p + 1) % 7) + 7) % 7], acc = Math.floor((p + 1) / 7), sign = acc < 0 ? "b".repeat(-acc) : "#".repeat(acc);
  return letter + sign + (octave ? Math.round((midi - acc - PC[letter]) / 12) - 1 : "");
}
export function noteNumbers(text) {
  const out = new Set();
  for (const x of text.trim().split(/[\s,]+/).filter(Boolean)) {
    const m = /^([a-g])([#♯b♭]?)(-?\d)$/i.exec(x); if (!m) throw new Error("Write notes with their octave, such as C4 Eb4 G4.");
    const p = (+m[3] + 1) * 12 + PC[m[1].toUpperCase()] + (!m[2] ? 0 : /[#♯]/.test(m[2]) ? 1 : -1);
    if (p < 0 || p > 127) throw new Error("Write notes from C-1 to G9."); out.add(p);
  }
  if (out.size > 10) throw new Error("Write at most 10 notes."); return [...out].sort((a, b) => a - b);
}

/* ---------- chord names ---------- */
const QUAL = [["", [0, 4, 7]], ["m", [0, 3, 7]], ["dim", [0, 3, 6]], ["aug", [0, 4, 8]], ["sus2", [0, 2, 7]], ["sus4", [0, 5, 7]], ["7", [0, 4, 7, 10]], ["maj7", [0, 4, 7, 11]], ["m7", [0, 3, 7, 10]], ["m7b5", [0, 3, 6, 10]], ["dim7", [0, 3, 6, 9]], ["9", [0, 4, 7, 10, 2]], ["maj9", [0, 4, 7, 11, 2]], ["m9", [0, 3, 7, 10, 2]]];
function nameChord(sounding, a, b, key) {
  const w = new Float64Array(12); let bass = 128;
  const low = sounding.filter(n => n.tick <= a + (b - a) * .06 && n.end > a).map(n => n.pitch); if (low.length) bass = Math.min(...low);
  for (const n of sounding) { const s = (Math.min(b, n.end) - Math.max(a, n.tick)) / (b - a); if (s < .05) continue; w[n.pitch % 12] = Math.min(1, w[n.pitch % 12] + s); if (!low.length && s >= .2) bass = Math.min(bass, n.pitch); }
  const loud = Math.max(...w); if (loud < .8) for (let i = 0; i < 12; i++) w[i] *= .8 / loud; // broken chords: many short notes
  if (w.filter(x => x >= .15).length < 3) return "";
  const bc = bass < 128 ? bass % 12 : -1, total = w.reduce((x, y) => x + y, 0); let best = "", top = 0;
  for (let r = 0; r < 12; r++) for (const [q, iv] of QUAL) {
    const tones = iv.map(i => (r + i) % 12); if (tones.some((t, i) => w[t] < (i >= 3 ? .38 : .15))) continue;
    const fit = tones.reduce((s, t) => s + w[t], 0); if (fit < total * .65) continue;
    const inBass = tones.includes(bc), str = fit - (total - fit) * .5 + (r === bc ? .4 : inBass ? .12 : 0);
    if (str > top) { top = str; best = spell(r + 60, key, false) + q + (inBass && bc !== r && !/7|9/.test(q) ? "/" + spell(bc + 60, key, false) : ""); }
  }
  return best;
}
/* one chord for the whole bar if it fits, then halves, then single beats */
function barChords(notes, bars, key) {
  notes = [...notes].sort((a, b) => a.tick - b.tick); let i = 0, on = [];
  return bars.map(b => {
    on = on.filter(n => n.end > b.start); while (notes[i]?.tick < b.stop) on.push(notes[i++]);
    const k = (b.stop - b.start) / b.len, beat = beatLen(b), beats = Math.max(1, Math.round(b.len / beat));
    const find = (t, d) => { const a = b.start + t * k, z = a + d * k, here = on.filter(n => n.tick < z && n.end > a); return here.length ? nameChord(here, a, z, key) : ""; };
    const root = c => c.split("/")[0], one = find(0, b.len), half = beats % 2 === 0 && beats > 2 ? b.len / 2 : 0;
    const single = Array.from({ length: beats }, (_, n) => ({ t: n * beat, name: find(n * beat, beat) })).filter(c => c.name);
    let list; const triads = single.filter(c => !/sus|7\//.test(c.name));
    if (one && !triads.some(c => root(c.name) !== root(one) && !/7|9/.test(c.name) && c.name[0] !== one[0])) list = [{ t: 0, name: one }];
    else if (half && find(0, half) && find(half, half)) list = [{ t: 0, name: find(0, half) }, { t: half, name: find(half, half) }];
    else list = single;
    const inside = (p, c) => { const x = chordTones(p), y = chordTones(c); return x && y && x.every(t => y.includes(t)); };
    return list.reduce((o, c) => (o.length && (root(c.name) === root(o.at(-1).name) || inside(o.at(-1).name, c.name)) ? o : [...o, c]), []);
  });
}
export const beatLen = b => b.den === 8 && b.num >= 6 && b.num % 3 === 0 ? 72 : U * 4 / b.den;
export function chordTones(name) {
  const m = /^([A-G])([#♯b♭]?)([^/]*)/.exec(name); if (!m) return null;
  const r = PC[m[1]] + (!m[2] ? 0 : /[#♯]/.test(m[2]) ? 1 : -1) + 12, q = m[3];
  const minor = /^(m(?!aj)|min|-)/.test(q), third = /sus2/.test(q) ? 2 : /sus/.test(q) ? 5 : /dim|°|ø/.test(q) || minor ? 3 : 4, fifth = /dim|°|ø|b5/.test(q) ? 6 : /aug|\+/.test(q) ? 8 : 7;
  const t = [r, r + third, r + fifth]; if (/maj7|M7|maj9/.test(q)) t.push(r + 11); else if (/7|9|11|13/.test(q) && !/add/.test(q)) t.push(r + 10);
  return t.map(x => x % 12);
}

/* ---------- parts to learn ---------- */
const range = (bars, has, from, to) => { const a = has.indexOf(true), z = has.lastIndexOf(true); const f = clamp(from || a + 1, 1, bars.length); return [f - 1, clamp(to || z + 1, f, bars.length)]; };
function finish(bars, lists, chords, from, to, extra, edits) {
  const has = bars.map((_, i) => lists.some(l => l.ev[i].some(e => !e.tie))), [a, z] = range(bars, has, from, to);
  let sec = 0;
  const out = bars.slice(a, z).map((b, i) => {
    const o = { no: b.no, num: b.num, den: b.den, len: b.len, dur: b.dur, bpm: b.bpm, sec, chords: chords[a + i] };
    sec += b.dur; for (const l of lists) o[l.k] = l.ev[a + i].map(e => ({ ...e, ...(i === 0 && e.tie ? { tie: false } : {}), ...(i === z - a - 1 ? { more: false } : {}) })); return o;
  });
  applyEdits(out, edits); return { bars: out, total: bars.length, from: a + 1, to: z, ...extra };
}
function applyEdits(bars, edits) {
  for (const [k, v] of Object.entries(edits || {})) {
    const [h, no, u] = k.split("|"), b = bars.find(x => x.no === +no), t = +u; if (!b || !(t >= 0 && t < b.len)) continue;
    if (h === "C") { b.chords = b.chords.filter(c => c.t !== t); if (v) b.chords.push({ t, name: String(v) }); b.chords.sort(byT); continue; }
    const l = b[h]; if (!l || !Array.isArray(v)) continue;
    const e = l.find(x => x.t === t);
    if (!v.length) { if (e) l.splice(l.indexOf(e), 1); continue; }
    if (e) { e.n = v; e.tie = false; continue; }
    const next = l.filter(x => x.t > t).sort(byT)[0], prev = l.filter(x => x.t < t).sort(byT).at(-1);
    if (prev && prev.t + prev.d > t) { prev.d = t - prev.t; prev.full = prev.d; prev.more = false; }
    const d = Math.min((next?.t ?? b.len) - t, U); l.push({ t, d, n: v, tie: false, more: false, full: d }); l.sort(byT);
  }
}
export function pianoPart(midi, { track, from, to, edits } = {}) {
  const [r, l] = pianoHands(midi, track), all = [...r, ...l], key = midi.key ?? findKey(all);
  const ev = notes => perBar(rhythm(notes, midi.bars, midi.division), midi.bars);
  return finish(midi.bars, [{ k: "r", ev: ev(r) }, { k: "l", ev: ev(l) }], barChords(all, midi.bars, key), from, to, { kind: "piano", key, tracks: trackList(midi) }, edits);
}
const STD = [64, 59, 55, 50, 45, 40], DROP = [64, 59, 55, 50, 45, 38], BASS = [43, 38, 33, 28];
/* without a guitar track, the guitar gets the melody: the right hand of the piano, or the busiest track that is not the bass */
function melody(midi, all) {
  const most = l => [...l].sort((a, b) => b.notes.length - a.notes.length)[0], pianos = all.filter(p => p.program <= 7 && !isBass(p));
  /* a part that a guitar can hold: nothing too low, and chords no wider than a hand */
  const holds = p => { if (Math.min(...p.notes.map(n => n.pitch)) < 38) return false; const spans = []; let at = -1e9, lo = 0, hi = 0; for (const n of p.notes) { if (n.tick - at > midi.division / 12) { if (at >= 0) spans.push(hi - lo); at = n.tick; lo = hi = n.pitch; } else { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch); } } spans.push(hi - lo); spans.sort((a, b) => a - b); return spans[Math.floor(spans.length * .9)] <= 28; };
  if (all.length === 1 && holds(all[0])) return all[0];
  if (pianos.length === 1 && all.length > 1 && holds(pianos[0])) return pianos[0];
  if (pianos.length) { const [right] = pianoHands(midi); if (right.length) return { ...pianos[0], notes: right }; }
  return most(all.filter(p => !isBass(p))) || most(all);
}
export function guitarPart(midi, { track, from, to, edits } = {}) {
  const all = pitched(midi); if (!all.length) throw new Error("This MIDI only has drums. Add it under Practice.");
  const most = l => [...l].sort((a, b) => b.notes.length - a.notes.length)[0];
  const p = all.find(x => x.id === track) || most(all.filter(isGuitar)) || melody(midi, all), low = Math.min(...p.notes.map(n => n.pitch));
  const tuning = isBass(p) && !isGuitar(p) ? BASS : low < 40 && low >= 38 ? DROP : STD;
  const key = midi.key ?? findKey(p.notes), ev = rhythm(p.notes, midi.bars, midi.division);
  fingering(ev, tuning);
  return finish(midi.bars, [{ k: "g", ev: perBar(ev, midi.bars) }], barChords(all.flatMap(q => q.notes), midi.bars, key).map(l => l.map(c => ({ ...c, name: c.name.split("/")[0] }))), from, to, { kind: "guitar", key, tuning, tracks: trackList(midi) }, edits);
}
/* pick strings and frets that keep the hand still */
function fingering(events, tuning) {
  const memo = new Map(), top = tuning[0] + 20, low = tuning.at(-1);
  const options = pitches => {
    const id = pitches.join(); if (memo.has(id)) return memo.get(id);
    const ps = [...new Set(pitches.map(p => { while (p < low) p += 12; while (p > top) p -= 12; return p; }))].sort((a, b) => b - a).slice(0, tuning.length);
    let out = [];
    const go = (i, s0, got, lo, hi, max) => {
      if (i === ps.length) { const pos = lo > 90 ? 0 : lo; out.push({ n: got, pos, c: pos * .13 + Math.max(0, pos - 9) * .25 + (hi - (lo > 90 ? hi : lo)) * .22 }); return; }
      for (let s = s0; s < tuning.length; s++) { const f = ps[i] - tuning[s]; if (f < 0 || f > 20) continue; const a = f ? Math.min(lo, f) : lo, b = f ? Math.max(hi, f) : hi; if (b - (a > 90 ? b : a) > max) continue; go(i + 1, s + 1, [...got, [s + 1, f]], a, b, max); }
    };
    go(0, 0, [], 99, 0, 3); if (!out.length) go(0, 0, [], 99, 0, 5);
    if (!out.length) { const keep = ps.slice(); while (!out.length && ps.length > 1) { ps.splice(ps.length > 2 ? 1 : 1, 1); go(0, 0, [], 99, 0, 5); } if (!out.length) out = [{ n: [[1, clamp(keep[0] - tuning[0], 0, 20)]], pos: 0, c: 9 }]; }
    out.sort((a, b) => a.c - b.c); out = out.slice(0, 14); memo.set(id, out); return out;
  };
  let prev = null; const trail = [];
  for (const e of events) {
    const o = options(e.n), row = o.map(x => { let best = Infinity, from = 0; if (!prev) best = 0; else prev.forEach((q, i) => { const move = x.pos && q.hand ? Math.abs(x.pos - q.hand) : 0, c = q.sum + move * .12 + Math.max(0, move - 3) * .5; if (c < best) { best = c; from = i; } }); return { x, from, sum: best + x.c, hand: x.pos || prev?.[from].hand || 0 }; });
    trail.push(row); prev = row;
  }
  if (!prev) return; let i = prev.indexOf(prev.reduce((a, b) => (b.sum < a.sum ? b : a)));
  for (let k = events.length - 1; k >= 0; k--) { events[k].n = trail[k][i].x.n; i = trail[k][i].from; }
}

/* ---------- Guitar Pro (alphaTab reads the file, this turns it into bars) ---------- */
export function readGuitarPro(alphaTab, buffer) {
  const h = new Uint8Array(buffer, 0, Math.min(40, buffer.byteLength)), head = String.fromCharCode(...h);
  if (!/^PK|^BCF[ZS]|FICHIER GUITAR PRO/.test(head)) throw new Error("This is not a Guitar Pro file. Choose a .gp, .gp3, .gp4, .gp5 or .gpx file.");
  let score; try { score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new Uint8Array(buffer), new alphaTab.Settings()); }
  catch { throw new Error("This Guitar Pro file could not be read. Try exporting it again as .gp or .gp5."); }
  return { gp: true, score };
}
const strung = t => t.staves.find(s => s.stringTuning?.tunings?.length && !s.isPercussion);
export const gpTracks = ({ score }) => score.tracks.filter(strung).map(t => ({ id: String(t.index), name: t.name || "Track " + (t.index + 1) }));
/* a Guitar Pro file seen as a MIDI, for dividing it into sections */
export const gpSong = file => gpPart(file, {}, true);
export function gpPart({ score }, { track, from, to, edits } = {}, song = false) {
  const list = score.tracks.filter(strung); if (!list.length) throw new Error("This Guitar Pro file has no guitar track.");
  const t = list.find(x => String(x.index) === track) || list.find(x => x.staves[0].bars.some(b => b.voices.some(v => v.beats.some(q => q.notes.length)))) || list[0];
  const staff = strung(t), tuning = [...staff.stringTuning.tunings]; let bpm = score.tempo || 120;
  const names = [], ev = [], marks = [], bars = score.masterBars.map((m, i) => {
    const auto = m.tempoAutomations?.[0]; if (auto?.value) bpm = auto.value;
    const len = m.calculateDuration() / 20, by = new Map(), chords = [];
    for (const v of staff.bars[i].voices) for (const q of v.beats) {
      if (q.graceType) continue; const at = Math.round(q.playbackStart / 20), d = Math.max(3, Math.round(q.playbackDuration / 20));
      if (q.hasChord && q.chord?.name) chords.push({ t: at, name: q.chord.name });
      if (!q.notes.length) continue; let e = by.get(at); if (!e) by.set(at, e = { t: at, d: 0, n: [], tie: true });
      e.d = Math.max(e.d, d);
      for (const n of q.notes) { if (!n.isTieDestination) e.tie = false; const s = tuning.length + 1 - n.string; const fx = n.isDead ? "x" : (n.isHammerPullOrigin ? "h" : "") + (n.slideOutType ? "/" : "") + (n.hasBend ? "b" : "") + (n.vibrato ? "~" : ""); e.n = e.n.filter(y => y[0] !== s); e.n.push(fx ? [s, n.fret, fx] : [s, n.fret]); }
    }
    const l = [...by.values()].sort(byT); l.forEach((e, k) => { e.d = Math.min(e.d, (l[k + 1]?.t ?? len) - e.t); e.full = e.d; e.more = false; e.n.sort((a, b) => a[0] - b[0]); });
    ev.push(l); names.push(chords); if (m.section?.text) marks.push([i, m.section.text]);
    return { no: i + 1, num: m.timeSignatureNumerator, den: m.timeSignatureDenominator, len, dur: len / U * 60 / bpm, bpm };
  });
  let at = 0; const notes = [], grid = bars.map((b, i) => { const g = { ...b, start: at, stop: at + b.len }; for (const e of ev[i]) for (const n of e.n) if (n[2] !== "x") notes.push({ tick: at + e.t, end: at + e.t + e.d, pitch: tuning[n[0] - 1] + n[1] }); at += b.len; return g; });
  if (song) return { bars: grid, division: U, parts: [{ drum: false, notes }], markers: marks.flatMap(([i, t]) => { const name = sectionMarker(t, true) || t.trim().slice(0, 40); return name ? [{ tick: grid[i].start, name }] : []; }) };
  if (!names.some(l => l.length)) { // no chord names in the file, so work them out from the notes
    const key = notes.length ? findKey(notes.map(n => ({ ...n, tick: n.tick * 10, end: n.end * 10 }))) : 0; barChords(notes, grid, key).forEach((l, i) => { names[i] = l.map(c => ({ ...c, name: c.name.split("/")[0] })); });
  }
  return finish(bars, [{ k: "g", ev }], names, from, to, { kind: "guitar", key: 0, tuning, tracks: gpTracks({ score }) }, edits);
}

/* ---------- text tabs ---------- */
const STAFF = /^\s*(?:[A-Ga-g][#b]?\d?)?\s*[|:‖]+(?=.*[-–—\d])/;
export function textTab(text) {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n").map(l => l.trimEnd());
  while (lines.length && !lines[0]) lines.shift(); while (lines.length && !lines.at(-1)) lines.pop();
  const blocks = []; let cur = [], bars = 0;
  for (let i = 0; i < lines.length;) {
    let j = i; while (j < lines.length && STAFF.test(lines[j]) && /[-–—]{2}/.test(lines[j])) j++;
    if (j - i >= 4) {
      const head = lines[i], cuts = [...head.matchAll(/[|‖]/g)].map(m => m.index), cols = [];
      for (let k = 0; k + 1 < cuts.length; k++) if (cuts[k + 1] - cuts[k] > 3) cols.push([cuts[k], cuts[k + 1]]);
      if (cuts.length && head.length - cuts.at(-1) > 4) cols.push([cuts.at(-1), head.length]);
      const top = cur.length; cur.push(...lines.slice(i, j)); while (lines[j] && !STAFF.test(lines[j])) cur.push(lines[j++]);
      blocks.push({ lines: cur, top, rows: j - i, cols: cols.length ? cols : [[0, head.length]], bar: bars }); bars += Math.max(1, cols.length); cur = [];
    } else j = i + 1, (lines[i] || cur.length) && cur.push(lines[i]);
    i = j;
  }
  if (cur.length) blocks.push({ lines: cur, top: 0, rows: 0, cols: [], bar: bars });
  if (!blocks.length) throw new Error("This file has no text to show.");
  return { text: true, blocks, bars: Math.max(1, bars), wide: Math.max(...lines.map(l => l.length)) };
}

/* ---------- chord sheets ---------- */
const CH = /^[A-G](?:[#♯b♭])?(?:(?:maj|min|m|M|dim|aug|sus|add|no|alt|ø|°|\+|-|\d|[#♯b♭]|\(|\)))*(?:\/[A-G](?:[#♯b♭])?)?$/;
const HEAD = /^\[?\s*((?:intro|verse|pre[- ]?chorus|chorus|post[- ]?chorus|refrain|bridge|solo|interlude|instrumental|break|outro|coda|hook|riff|ending|estrofa|estribillo|puente|final)\b[^\]]*?)\s*[\]:]*$/i;
const normal = t => t.toLowerCase().replace(/[\W_]+/g, " ").trim();
export function readSheet(source, title = "") {
  if (source.includes("\0")) throw new Error("Choose a plain .txt or .tab file.");
  const rows = source.replace(/^\uFEFF/, "").replace(/[\u00a0\u2007\u202f]/g, " ").replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n");
  if (rows.length > 10000) throw new Error("Choose a chord sheet with at most 10,000 lines.");
  while (rows.length && !rows[0].trim()) rows.shift(); if (rows.length && title && normal(rows[0]) === normal(title)) rows.shift();
  const secs = []; let cur = null, wait = null;
  const sec = n => secs.push(cur = { name: n, lines: [] }), add = l => { if (!cur) sec(""); cur.lines.push(l); };
  const toks = t => t.trim().split(/[\s|:]+/).filter(Boolean), filler = /^(\(?x?\d+x?\)?|N\.?C\.?|%|-+|\*+|,)$/i;
  const isCh = t => { const w = toks(t).filter(x => !filler.test(x)); return w.length > 0 && w.every(x => CH.test(x)); };
  const flush = () => { if (wait === null) return; add({ k: "ch", ch: toks(wait).filter(x => CH.test(x)), cells: wait.includes("|") ? wait.split("|").map(c => c.trim()).filter(Boolean).map(c => c.split(/\s+/)) : null }); wait = null; };
  for (const raw of rows) {
    const t = raw.trimEnd(), s = t.trim();
    if (!s) { flush(); if (cur?.lines.length && !cur.name) cur = null; continue; }
    if (STAFF.test(t) && /[-–—]{2}/.test(t)) { flush(); add({ k: "tab", text: t, ch: [] }); continue; }
    const br = /^\[([^\]]+)\]$/.exec(s), h = HEAD.exec(s), dir = /^\{(?:c|comment|soc|start_of_chorus|sov|start_of_verse)(?::\s*(.*))?\}$/i.exec(s);
    if (dir) { flush(); sec(dir[1] || (/v/i.test(s.slice(0, 4)) ? "Verse" : "Chorus")); continue; }
    if (/^\{.*\}$/.test(s)) continue;
    if ((br && !CH.test(br[1])) || (h && s.length < 32)) { flush(); sec(br ? br[1] : h[1]); continue; }
    if (isCh(t)) { flush(); wait = t; continue; }
    let parts = [];
    if (/\[[A-G][^\]\s]{0,9}\]/.test(t)) { flush(); const m = t.split(/\[([A-G][^\]\s]{0,9})\]/); if (m[0]) parts.push(["", m[0]]); for (let i = 1; i < m.length; i += 2) parts.push([m[i], m[i + 1]]); }
    else if (wait !== null) {
      const at = [...wait.matchAll(/[^\s|]+/g)].filter(m => CH.test(m[0])).map(m => [m.index, m[0]]), txt = t.padEnd(at.at(-1)[0] + 1);
      if (at[0][0] > 0) parts.push(["", txt.slice(0, at[0][0])]);
      at.forEach(([x, c], i) => { let q = txt.slice(x, at[i + 1]?.[0]); const sp = /^\s+(?=\S)/.exec(q); if (sp && parts.length) { parts.at(-1)[1] += sp[0]; q = q.slice(sp[0].length); } parts.push([c, q]); }); wait = null;
    } else parts = [["", t]];
    if (parts[0] && !parts[0][0]) { parts[0][1] = parts[0][1].trimStart(); if (!parts[0][1]) parts.shift(); }
    add({ k: "ly", parts, ch: parts.map(p => p[0]).filter(Boolean) });
  }
  flush();
  const out = secs.filter(x => x.lines.length); if (!out.length) throw new Error("The chord sheet has no text to show.");
  const lines = []; out.forEach((x, s) => x.lines.forEach(l => { l.i = lines.length; l.s = s; lines.push(l); }));
  return { secs: out, lines };
}
const natural = l => l.k === "tab" ? 0 : l.cells ? l.cells.length : null;
/* bars in each line. saved: what the person set; otherwise listen to the MIDI, otherwise estimate from the length */
export function lineBars(sheet, { saved, total, harmony } = {}) {
  const L = sheet.lines;
  if (saved?.bars?.length === L.length) return { lead: saved.lead || 0, bars: saved.bars, how: "saved" };
  if (harmony) { const a = align(sheet, harmony); if (a) return a; }
  const ways = [2, 4, 1, 8].map(n => L.map(l => natural(l) ?? (l.k === "ch" ? Math.max(1, l.ch.length) : n)));
  ways.push(L.map(l => natural(l) ?? Math.max(1, l.ch.length)), L.map(l => natural(l) ?? Math.max(1, Math.ceil(l.ch.length / 2))));
  const sum = w => w.reduce((a, b) => a + b, 0);
  if (total) { const best = ways.reduce((a, b) => (Math.abs(sum(b) - total) < Math.abs(sum(a) - total) ? b : a)); return { lead: 0, bars: best, how: "length" }; }
  const c = L.filter(l => l.k === "ly").map(l => l.ch.length).sort((a, b) => a - b); return { lead: 0, bars: ways[(c[c.length >> 1] || 0) >= 3 ? 1 : 0], how: "guess" };
}
/* follow the sheet's chords through the notes of a full-song MIDI */
export function harmonyOf(midi) {
  const parts = pitched(midi); if (!parts.length) return null;
  const beats = []; midi.bars.forEach((b, i) => { const n = Math.max(1, Math.round(b.len / beatLen(b))); for (let k = 0; k < n; k++) beats.push({ bar: i, first: k === 0, half: k * 2 === n, a: b.start + (b.stop - b.start) * k / n, z: b.start + (b.stop - b.start) * (k + 1) / n, w: new Float64Array(12) }); });
  for (const p of parts) { let i = 0; for (const n of p.notes) { while (i < beats.length && beats[i].z <= n.tick) i++; for (let j = i; j < beats.length && beats[j].a < n.end; j++) beats[j].w[n.pitch % 12] += Math.max(0, (Math.min(n.end, beats[j].z) - Math.max(n.tick, beats[j].a)) / (beats[j].z - beats[j].a)); } }
  for (const b of beats) b.sum = b.w.reduce((x, y) => x + y, 0);
  return beats.some(b => b.sum > 0) ? { beats, bars: midi.bars.length } : null;
}
function align(sheet, { beats, bars }) {
  const seq = sheet.lines.flatMap(l => l.ch.map((c, j) => ({ l: l.i, j, tones: chordTones(c) }))).filter(c => c.tones), C = seq.length, T = beats.length;
  if (C < 4 || C > T) return null;
  const pre = new Map(), sums = c => { const id = c.tones.join(); if (!pre.has(id)) { const s = new Float64Array(T + 1); for (let t = 0; t < T; t++) { const b = beats[t], hit = c.tones.reduce((x, k) => x + b.w[k], 0); s[t + 1] = s[t] + (b.sum ? hit / b.sum + (b.w[c.tones[0]] / b.sum) * .35 - .72 : -.05); } pre.set(id, s); } return pre.get(id); };
  const on = t => (t >= T ? 0 : beats[t].first ? .22 : beats[t].half ? .06 : 0), MAX = 40;
  let dp = new Float64Array(T + 1).fill(-1e9); const back = []; for (let t = 0; t < T; t++) dp[t] = on(t) - t * .004;
  for (let c = 1; c <= C; c++) { const s = sums(seq[c - 1]), nx = new Float64Array(T + 1).fill(-1e9), bk = new Int32Array(T + 1); for (let t = c; t <= T; t++) { let best = -1e9, from = 0; for (let n = 1; n <= MAX && n <= t; n++) { const v = dp[t - n] + s[t] - s[t - n] - (n > 8 ? (n - 8) * .01 : 0); if (v > best) { best = v; from = t - n; } } nx[t] = best + on(t); bk[t] = from; } dp = nx; back.push(bk); }
  let t = 0; for (let k = 1; k <= T; k++) if (dp[k] > dp[t] || !t) t = k; const score = dp[t], starts = Array(C); const stop = t; for (let c = C; c > 0; c--) { t = back[c - 1][t]; starts[c - 1] = t; }
  if (score / C < .12) return null;
  const L = sheet.lines, at = L.map(() => null), seen = L.map(() => []); seq.forEach((c, i) => { seen[c.l].push([c.j, starts[i]]); at[c.l] ??= beats[starts[i]].bar; });
  const endBar = stop >= T ? bars : beats[stop].bar + (beats[stop].first ? 0 : 1);
  for (let i = 0; i < L.length; i++) if (at[i] === null) { let j = i; while (j < L.length && at[j] === null) j++; const a = i ? at[i - 1] : 0, z = j < L.length ? at[j] : endBar, n = j - i + (i ? 1 : 0); for (let k = i; k < j; k++) at[k] = i ? Math.round(a + (z - a) * (k - i + 1) / n) : z; }
  /* a held chord before the singing starts belongs to the lead-in, not to the first line */
  const same = L.map((l, i) => (l.k === L[0].k && i && i < L.length - 1 ? at[i + 1] - at[i] : 0)).filter(Boolean).sort((a, b) => a - b), usual = same[same.length >> 1];
  if (at[0] > 0 && usual && at[1] - at[0] > usual) at[0] = at[1] - usual;
  return { lead: at[0], bars: at.map((b, i) => Math.max(0, (at[i + 1] ?? Math.max(endBar, b + 1)) - b)), how: "chords", at: seen.map(l => l.map(([j, s]) => [j, beats[s].bar + (s - beats.findIndex(b => b.bar === beats[s].bar)) / beats.filter(b => b.bar === beats[s].bar).length])) };
}
/* place lines and chords in bars. Positions are in bars: 4.5 is halfway through the fifth bar */
export function placeSheet(sheet, timing, beatsIn = () => 4) {
  let bar = timing.lead; const prog = [];
  sheet.lines.forEach((l, i) => {
    l.start = bar; l.bars = timing.bars[i]; l.at = [];
    const m = l.ch.length, B = l.bars;
    if (timing.at?.[i]?.length === m && m) l.at = timing.at[i].map(x => x[1]);
    else if (l.cells && B === l.cells.length) l.cells.forEach((c, b) => { const y = c.filter(x => CH.test(x)), n = beatsIn(bar + b); y.forEach((_, j) => l.at.push(bar + b + (j ? Math.max(j, n - y.length + j) / n : 0))); });
    else { let j = 0; for (let b = 0; b < B && j < m; b++) { const here = m <= B ? (Math.floor(j * B / m) === b ? 1 : 0) : Math.ceil((m - j) / (B - b)), n = beatsIn(bar + b); for (let q = 0; q < here; q++, j++) l.at.push(bar + b + (q ? (here <= 2 ? .5 : Math.min(q, n - 1) / n) : 0)); } }
    l.at.forEach((b, j) => prog.push([b, l.ch[j]])); bar += B;
  });
  sheet.secs.forEach(x => { x.start = x.lines[0].start; x.end = x.lines.at(-1).start + x.lines.at(-1).bars; });
  return { end: bar, prog: prog.sort((a, b) => a[0] - b[0]) };
}

/* ---------- drums ---------- */
export function drumTrack(midi) {
  const notes = midi.parts.filter(p => p.drum).flatMap(p => p.notes).sort((a, b) => a.tick - b.tick), busy = midi.bars.map(() => false);
  const hits = notes.map(n => { const i = barIndex(midi.bars, n.tick); busy[i] = true; return { sec: midi.secAt(n.tick), pitch: n.pitch, vel: n.vel }; });
  return { hits, busy };
}

/* ---------- section lists written by hand or as JSON ---------- */
export function parseRanges(text, count) {
  text = text.trim(); let list;
  if (/^[{[]/.test(text)) { let m; try { m = JSON.parse(text); } catch { throw new Error("This section list is not valid JSON."); } list = (Array.isArray(m) ? m : m.sections || []).map(s => ({ name: String(s.name || "").trim(), from: s.startBar ?? s.from, to: s.endBar ?? s.to })); }
  else list = text.split(/\n/).filter(l => l.trim()).map((l, i) => { const m = /^\s*([^|]+?)\s*\|\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*$/.exec(l); if (!m) throw new Error("Write “Name | first-last” on line " + (i + 1) + "."); return { name: m[1], from: +m[2], to: +(m[3] || m[2]) }; });
  if (!list.length) throw new Error("Write at least one section.");
  for (const s of list) { if (!s.name || s.name.length > 40) throw new Error("Give every section a name of up to 40 characters."); if (!Number.isInteger(s.from) || !Number.isInteger(s.to) || s.from < 1 || s.to < s.from || s.to > count) throw new Error(s.name + " must use bars from 1 to " + count + "."); }
  return list;
}

/* ---------- durations that can be written as notes ---------- */
export function notate(events, bar) {
  const len = Math.round(bar.len), comp = beatLen(bar) === 72, seg = []; let p = 0;
  if (!events.length) return [{ t: 0, d: len, full: true }];
  for (const e of events) { if (e.t > p) seg.push({ t: p, d: e.t - p }); const t = Math.max(p, e.t), d = e.t + e.d - t; if (d > 0) seg.push({ t, d, e }); p = Math.max(p, e.t + e.d); }
  if (p < len) seg.push({ t: p, d: len - p });
  const odd = x => { const r = Math.round(x) % U; return r % 6 !== 0 || r === 16 || r === 32; }, tri = new Set();
  if (!comp) seg.forEach(s => { for (const x of [s.t, s.t + s.d]) if (odd(x)) tri.add(Math.floor(x / U)); });
  const out = [];
  for (const s of seg) {
    let t = s.t; const end = s.t + s.d, mine = [];
    while (t < end - .5) {
      const w = Math.floor(t / U), left = end - t; let d;
      if (tri.has(w)) { d = Math.min(left, (w + 1) * U - t); d = d >= 40 ? 48 : d >= 24 ? 32 : 16; mine.push({ t, d, tri: d < 48 ? w : undefined }); t += Math.min(left, d); continue; }
      let room = left; for (let k = w + 1; k * U < end; k++) if (tri.has(k)) { room = k * U - t; break; }
      const ok = comp ? (t % 72 === 0 ? [144, 72, 48, 36, 24, 18, 12, 6] : [48, 36, 24, 18, 12, 6].filter(x => x <= 72 - t % 72)) : t % U === 0 ? (t % 96 === 0 || !s.e ? [192, 144, 96, 72, 48, 36, 24, 18, 12, 6] : [144, 96, 72, 48, 36, 24, 18, 12, 6]) : t % 24 === 0 ? [48, 24, 18, 12, 6] : t % 12 === 0 ? [24, 12, 6].filter(x => x <= U - t % U) : [6];
      d = ok.find(x => x <= room + .5) || 6; if (!s.e && !comp && d === 72) d = 48; if (!s.e && d === 48 && t % 48 && !comp) d = 24; mine.push({ t, d }); t += d;
    }
    mine.forEach((m, i) => out.push({ ...m, e: s.e, tied: Boolean(s.e) && (i < mine.length - 1 || s.e.more), cont: Boolean(s.e) && (i > 0 || s.e.tie) }));
  }
  return out;
}
