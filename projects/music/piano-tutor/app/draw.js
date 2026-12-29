// Draws a part as piano tab, sheet music or guitar tab, one page at a time.
import { U, spell, vexKey, notate, beatLen } from "./music.js";
const esc = s => String(s).replace(/[&<>"]/g, c => "&#" + c.charCodeAt(0) + ";"), clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const svg = (w, h, y, s) => `<svg width="${w}" height="${h}" style="top:${y}px" aria-hidden="true">${s}</svg>`;
const tx = (x, y, t, a = "") => `<text x="${x}" y="${y}" ${a}>${esc(t)}</text>`;
const INK = "var(--ink)", SOFT = "var(--soft)", RED = "var(--red)";
const counts = b => { const beat = U * 4 / b.den, out = []; for (let t = 0, n = 1; t < b.len - 1; t += beat, n++) { out.push([t, n, true]); if (b.den < 8 && t + beat / 2 < b.len) out.push([t + beat / 2, "&", false]); } return out; };
const name = f => f.length > 2 && f[2] === "x" ? "x" : String(f[1]);

export function layout(part, kind, W, H0) {
  const n = part.bars.length, L = { part, kind, W, H: H0 }, most = f => Math.max(1, ...part.bars.map(f)), wide = most(b => b.len) / 192;
  const quick = Math.min(U, ...part.bars.flatMap(b => (kind === "g" ? b.g : [...b.r, ...b.l]).map(e => e.d).filter(d => d >= 6)));
  const need = kind === "t" ? wide * Math.max(250, 192 / Math.max(12, quick) * 31) : kind === "g" ? wide * Math.max(200, 192 / Math.max(8, quick) * 26 + 30) : wide * Math.max(200, most(b => Math.max(b.r.length, b.l.length)) * 25 + 40);
  let per = clamp(Math.floor((W - 34) / need), 1, 4); if (kind === "t") per = Math.min(per, W >= 1500 ? 4 : 2); if (per === 3 && n % 4 === 0) per = 2; per = Math.min(per, Math.max(n, 1));
  const rows = Math.ceil(n / per); let q = rows, h;
  const even = () => { if (q < rows) { q = Math.ceil(rows / Math.ceil(rows / q)); L.H = H0 - 26; } };
  if (kind === "t") {
    L.mr = most(b => Math.max(0, ...b.r.map(e => e.n.length))); L.ml = most(b => Math.max(0, ...b.l.map(e => e.n.length)));
    const all = L.mr + L.ml; while (q > 1 && (62 + all * 27) * q > H0) q--; even(); L.rh = clamp((L.H / q - 66) / all, 13, 42); h = 62 + all * L.rh;
  } else {
    const strings = part.tuning?.length || 6, base = kind === "g" ? 100 + 21 * (strings - 1) : 246;
    while (q > 1 && base * .92 * q > H0) q--; even(); L.z = clamp(Math.min(L.H / q / base, W / per / (need / wide * (kind === "g" ? .85 : .9) * wide)), .55, rows === 1 ? 1.9 : 1.75); h = base * L.z;
  }
  L.h = h; L.per = per; const all = part.bars.map((_, i) => i), sys = []; while (all.length) sys.push(all.splice(0, per)); L.pages = []; while (sys.length) L.pages.push(sys.splice(0, q));
  return L;
}
export function draw(el, L, page) {
  el.innerHTML = ""; const pg = L.pages[page], geo = {}, spare = L.H - L.h * pg.length, gap = pg.length > 1 ? clamp(spare / (pg.length - 1), 0, 30) : 0, y0 = Math.max(0, (spare - gap * (pg.length - 1)) / 3);
  pg.forEach((bars, r) => ({ t: pianoTab, g: guitarTab, n: staff }[L.kind])(el, L, bars, y0 + r * (L.h + gap), geo));
  return geo;
}
const chordsAt = (b, X, y, size) => b.chords.map((c, i) => tx(X(c.t), y, c.name, `font-size="${Math.min(size, (X(b.chords[i + 1]?.t ?? b.len) - X(c.t)) / Math.max(1, c.name.length) / .56)}" font-weight="760" fill="${RED}"`)).join("");

function pianoTab(el, L, bars, y, geo) {
  const lab = 34, bw = (L.W - lab) / L.per, R = L.rh, h = L.h, yr = 50, yl = yr + L.mr * R + 8, end = lab + bars.length * bw; let s = `<rect x="0" y="${yr - 4}" width="${end}" height="${L.mr * R + 6}" fill="#eef4fc"/><rect x="0" y="${yl - 2}" width="${end}" height="${L.ml * R + 4}" fill="#fdf5e3"/>` + tx(6, yr + L.mr * R / 2 + 6, "R", 'font-size="18" font-weight="700" fill="var(--rh)"') + tx(6, yl + L.ml * R / 2 + 6, "L", 'font-size="18" font-weight="700" fill="var(--lh)"');
  bars.forEach((bi, i) => {
    const b = L.part.bars[bi], x = lab + i * bw, k = (bw - 6) / b.len, X = t => x + 4 + t * k; geo[bi] = { x: X, y: y + 26, h: h - 32, left: x, right: x + bw, top: y, lanes: [["C", y, y + 26], ["r", y + 26, y + yl - 5], ["l", y + yl - 5, y + h]] };
    s += `<line x1="${x}" x2="${x}" y1="24" y2="${h - 6}" stroke="${INK}" stroke-width="2"/>` + tx(x + bw - 8, 18, b.no, `font-size="14" fill="${SOFT}" text-anchor="end"`) + chordsAt(b, X, 19, 22);
    for (const [t, c, strong] of counts(b)) s += tx(X(t) + 3, 41, c, `font-size="15" font-weight="${strong ? 700 : 400}" fill="${strong ? INK : SOFT}"`) + (strong && t ? `<line x1="${X(t) - 1}" x2="${X(t) - 1}" y1="28" y2="${h - 8}" stroke="#c9ccd0"/>` : "");
    const lane = (ev, top, m, c, bg) => ev.forEach(e => [...e.n].reverse().forEach((p, j) => {
      const nm = spell(p, L.part.key), w = Math.max(5, e.d * k - 3), yy = top + (m - e.n.length + j) * R;
      s += `<rect x="${X(e.t)}" y="${yy}" width="${w}" height="${R - 3}" rx="${Math.min(5, R / 4)}" fill="${e.tie ? "#fff" : bg}" stroke="${c}" stroke-width="1.3"${e.tie ? ' stroke-dasharray="4 3"' : ""}/>`;
      if (!e.tie) { const f = Math.min(R * .72, 25, (w - 5) / nm.length / .6); s += tx(X(e.t) + (w < 46 ? w / 2 : 7), yy + R / 2 + f * .24, nm, `text-anchor="${w < 46 ? "middle" : "start"}" font-size="${f}" font-weight="700" fill="${c}"`); }
    }));
    lane(b.r, yr, L.mr, "var(--rh)", "var(--rhbg)"); lane(b.l, yl, L.ml, "var(--lh)", "var(--lhbg)");
  });
  s += `<line x1="${end - 1}" x2="${end - 1}" y1="24" y2="${h - 6}" stroke="${INK}" stroke-width="2"/>`; el.insertAdjacentHTML("beforeend", svg(L.W, h, y, s));
}
const LETTER = m => "CCDDEFFGGAAB"[m % 12] + ([1, 6].includes(m % 12) ? "#" : [3, 8, 10].includes(m % 12) ? "b" : "");
function guitarTab(el, L, bars, y, geo) {
  const { z, h } = L, tune = L.part.tuning, N = tune.length, lab = 32, bw = (L.W - lab) / L.per, lg = 21 * z, t0 = 43 * z, f = 19 * z, end = lab + bars.length * bw, bot = t0 + (N - 1) * lg; let s = "";
  tune.forEach((m, i) => { let n = LETTER(m); if (i === 0 && N > 5) n = n.toLowerCase(); s += `<line x1="${lab}" x2="${end}" y1="${t0 + i * lg}" y2="${t0 + i * lg}" stroke="#8b919c" stroke-width="1.3"/>` + tx(4, t0 + i * lg + 5, n, `font-size="16" font-weight="700" fill="${SOFT}"`); });
  bars.forEach((bi, i) => {
    const b = L.part.bars[bi], x = lab + i * bw, k = (bw - 32) / b.len, X = t => x + 25 + t * k; geo[bi] = { x: X, y: y + t0 - 12, h: bot - t0 + 24, left: x, right: x + bw, top: y, lanes: [["C", y, y + t0 - lg * .6], ["g", y + t0 - lg * .6, y + h]] };
    s += `<line x1="${x}" x2="${x}" y1="${t0}" y2="${bot}" stroke="${INK}" stroke-width="2"/>` + tx(x + bw - 8, 16 * z, b.no, `font-size="14" fill="${SOFT}" text-anchor="end"`) + chordsAt(b, t => X(t) - 8, 20 * z, 20 * Math.min(z, 1.3));
    for (const [t, c, strong] of counts(b)) s += tx(X(t), bot + 46 * z, c, `font-size="${15 * clamp(z, .8, 1.2)}" text-anchor="middle" font-weight="${strong ? 700 : 400}" fill="${SOFT}"`);
    const ev = b.g, beat = beatLen(b), beam = e => e && e.d < U && !(e.d > 24 && e.d < 36 && e.d % 16 === 0);
    ev.forEach((e, j) => {
      e.n.forEach(n => { const yy = t0 + (n[0] - 1) * lg, t = e.tie ? "(" + name(n) + ")" : name(n), w = t.length * f * .62 + 4; s += `<rect x="${X(e.t) - w / 2}" y="${yy - f * .5}" width="${w}" height="${f}" fill="#fff"/>` + tx(X(e.t), yy + f * .4, t, `class="fret" text-anchor="middle" font-size="${f * 1.12}" font-weight="700" fill="${e.tie ? SOFT : INK}"`); if (n[2] && n[2] !== "x") s += tx(X(e.t) + w / 2 + 1, yy - f * .22, n[2], `class="fret" font-size="${f * .72}" font-weight="700" fill="${SOFT}"`); });
      const a = bot + 12 * z, c = bot + 28 * z, nx = ev[j + 1], same = q => q && beam(q) && Math.floor(q.t / beat) === Math.floor(e.t / beat) && Math.abs(q.t - e.t) < beat;
      if (e.d < 192) s += `<line x1="${X(e.t)}" x2="${X(e.t)}" y1="${e.d >= 96 ? c - 9 : a}" y2="${c}" stroke="${INK}" stroke-width="1.8"/>`;
      if ([36, 72, 144, 18].includes(e.d)) s += `<circle cx="${X(e.t) + 6}" cy="${c - 3}" r="2.2" fill="${INK}"/>`;
      if (beam(e)) { if (same(nx)) { s += `<line x1="${X(e.t) - .9}" x2="${X(nx.t) + .9}" y1="${c}" y2="${c}" stroke="${INK}" stroke-width="4"/>`; if (e.d <= 12) s += `<line x1="${X(e.t)}" x2="${nx.d <= 12 ? X(nx.t) : X(e.t) + 8}" y1="${c - 7}" y2="${c - 7}" stroke="${INK}" stroke-width="4"/>`; } else if (!same(ev[j - 1])) s += `<line x1="${X(e.t)}" x2="${X(e.t) + 9}" y1="${c}" y2="${c - 7}" stroke="${INK}" stroke-width="3"/>`; else if (e.d <= 12) s += `<line x1="${X(e.t) - 8}" x2="${X(e.t)}" y1="${c - 7}" y2="${c - 7}" stroke="${INK}" stroke-width="4"/>`; }
    });
    for (let q = 0; q < b.len; q += U) { const tri = ev.filter(e => e.t >= q && e.t < q + U && (e.t - q) % 16 === 0 && (e.t - q) % 6 !== 0); if (tri.length) s += tx(X(q + 16), bot + 9 * z, "3", `font-size="${12 * z}" text-anchor="middle" font-weight="700" fill="${SOFT}"`); }
  });
  s += `<line x1="${end}" x2="${end}" y1="${t0}" y2="${bot}" stroke="${INK}" stroke-width="2"/>`; el.insertAdjacentHTML("beforeend", svg(L.W, h, y, s));
}
const DUR = { 192: "w", 144: "h.", 96: "h", 72: "q.", 48: "q", 36: "8.", 24: "8", 18: "16.", 12: "16", 6: "32" }, TRI = { 16: "8", 32: "q" };
function staff(el, L, bars, y, geo) {
  const F = window.Vex.Flow, { z } = L, W = L.W / z, box = document.createElement("div"); box.style.cssText = `position:absolute;left:0;top:${y}px`; el.append(box);
  const rr = new F.Renderer(box, F.Renderer.Backends.SVG); rr.resize(L.W, L.h); const c = rr.getContext(); c.scale(z, z); c.setFillStyle("#262a33"); c.setStrokeStyle("#262a33");
  const { key } = L.part, vk = vexKey(key), first = L.part.bars[bars[0]], prev = L.part.bars[bars[0] - 1], sig = !prev || prev.num !== first.num || prev.den !== first.den, lead = 44 + Math.abs(key) * 9 + (sig ? 24 : 0), x0 = 16, bw = (W - x0 - lead - 2) / L.per; let x = x0; const extra = [];
  bars.forEach((bi, i) => {
    const b = L.part.bars[bi], w = bw + (i ? 0 : lead), t = new F.Stave(x, 24, w), l = new F.Stave(x, 122, w), ts = b.num + "/" + b.den;
    const change = i && (L.part.bars[bi - 1].num !== b.num || L.part.bars[bi - 1].den !== b.den);
    if (!i) for (const [q, clef] of [[t, "treble"], [l, "bass"]]) { q.addClef(clef).addKeySignature(vk); if (sig) q.addTimeSignature(ts); } else if (change) [t, l].forEach(q => q.addTimeSignature(ts));
    [t, l].forEach(q => q.setContext(c).draw()); const link = k => new F.StaveConnector(t, l).setType(k).setContext(c).draw(); if (!i) { link("brace"); link("singleLeft"); } link("singleRight");
    const sets = [["r", "treble", "b/4"], ["l", "bass", "d/3"]].map(([h, clef, rest]) => {
      const list = notate(b[h], b), notes = list.map(o => {
        const d = o.tri !== undefined ? TRI[o.d] : DUR[o.d] || "q", dot = d.endsWith("."), empty = !o.e;
        const keys = empty ? [o.full ? (clef === "bass" ? "d/3" : "b/4") : rest] : o.e.n.map(p => spell(p, key).replace(/(-?\d)$/, "/$1").toLowerCase());
        const q = new F.StaveNote({ clef, keys, duration: (o.full ? "w" : d.replace(".", "")) + (empty ? "r" : ""), dots: dot && !o.full ? 1 : 0, auto_stem: true, align_center: Boolean(o.full) }); if (dot && !o.full) F.Dot.buildAndAttach([q], { all: true }); return q;
      });
      const tup = new Map(); list.forEach((o, k) => { if (o.tri !== undefined) { if (!tup.has(o.tri)) tup.set(o.tri, []); tup.get(o.tri).push(notes[k]); } });
      return { list, notes, tup: [...tup.values()].filter(q => q.length > 1).map(q => new F.Tuplet(q, { num_notes: 3, notes_occupied: 2 })) };
    });
    const voices = sets.map(q => new F.Voice({ num_beats: b.num, beat_value: b.den }).setMode(F.Voice.Mode.SOFT).addTickables(q.notes)); voices.forEach(v => F.Accidental.applyAccidentals([v], vk));
    const sx = Math.max(t.getNoteStartX(), l.getNoteStartX()); t.setNoteStartX(sx); l.setNoteStartX(sx);
    const groups = beatLen(b) === 72 ? [new F.Fraction(3, 8)] : [new F.Fraction(1, 4)], eighths = beatLen(b) !== 72 && b.num === 4;
    const beams = sets.flatMap(q => F.Beam.generateBeams(q.notes.filter((_, k) => q.list[k].d < 48), { groups: eighths && q.list.every(o => o.d >= 24 && o.tri === undefined) ? [new F.Fraction(1, 4)] : groups, beam_rests: false }));
    const fm = new F.Formatter(); voices.forEach(v => fm.joinVoices([v])); fm.format(voices, x + w - sx - 20); voices[0].draw(c, t); voices[1].draw(c, l); beams.forEach(q => q.setContext(c).draw()); sets.forEach(q => q.tup.forEach(u => u.setContext(c).draw()));
    for (const q of sets) q.list.forEach((o, k) => { const idx = o.e ? o.e.n.map((_, n) => n) : []; if (o.tied) { const nx = q.list[k + 1]?.e === o.e ? q.notes[k + 1] : null; new F.StaveTie({ first_note: q.notes[k], last_note: nx, first_indices: idx, last_indices: idx }).setContext(c).draw(); } if (o.cont && k === 0 && o.e.tie) new F.StaveTie({ first_note: null, last_note: q.notes[k], first_indices: idx, last_indices: idx }).setContext(c).draw(); });
    const pts = {}; sets.forEach(q => q.list.forEach((o, k) => { if (!o.full) pts[o.t] = Math.min(pts[o.t] ?? 1e9, (q.notes[k].getAbsoluteX() + 6) * z); })); if (pts[0] === undefined) pts[0] = (sx + 12) * z;
    const ks = Object.keys(pts).map(Number).sort((p, q) => p - q), right = (x + w) * z, at = p => { let j = ks.length - 1; while (j > 0 && ks[j] > p) j--; const A = ks[j], B = ks[j + 1] ?? b.len, a = pts[A], e = pts[ks[j + 1]] ?? right; return a + (e - a) * (p - A) / (B - A); };
    geo[bi] = { x: at, y: y + 40 * z, h: 170 * z, left: x * z, right, top: y, lanes: [] }; b.chords.forEach(q => extra.push([at(q.t) / z - 6, q.name])); extra.push([x + w - 10, b.no, 1]); x += w;
  });
  const sv = box.querySelector("svg"); for (const [px, n, small] of extra) { const e = document.createElementNS("http://www.w3.org/2000/svg", "text"); e.setAttribute("x", px); e.setAttribute("y", small ? 14 : 20); e.setAttribute("style", small ? "font-size:13px;fill:#5c616b;stroke:none;text-anchor:middle" : "font-size:20px;font-weight:760;fill:#c02a18;stroke:none"); e.textContent = n; sv.append(e); }
}
