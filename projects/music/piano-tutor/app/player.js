// Sound and time. Everything is measured in seconds at normal speed; the speed only changes how fast they pass.
let ac, out, noise;
export function wake() {
  if (!ac) { ac = new (window.AudioContext || window.webkitAudioContext)(); out = ac.createDynamicsCompressor(); out.connect(ac.destination); try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch { /* not supported */ } }
  if (ac.state !== "running") ac.resume();
}
function tone(t, hz, d, v, type = "triangle", bend) { const o = ac.createOscillator(), g = ac.createGain(); o.type = type; o.frequency.setValueAtTime(hz, t); if (bend) o.frequency.exponentialRampToValueAtTime(bend, t + d); g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(v, t + .005); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g).connect(out); o.start(t); o.stop(t + d + .02); }
function hiss(t, d, v, hz, type = "highpass") { if (!noise) { noise = ac.createBuffer(1, ac.sampleRate, ac.sampleRate); const a = noise.getChannelData(0); for (let i = 0; i < a.length; i++) a[i] = Math.random() * 2 - 1; } const b = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); b.buffer = noise; b.loop = true; f.type = type; f.frequency.value = hz; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(.0001, t + d); b.connect(f).connect(g).connect(out); b.start(t, Math.random() * .5); b.stop(t + d); }
const hz = m => 440 * 2 ** ((m - 69) / 12);
export const click = (t, one) => tone(t, one ? 1760 : 1175, .05, .32, "square");
export const note = (t, m, d, v = .2) => { d = Math.min(4, Math.max(.12, d)); tone(t, hz(m), d + .2, v); tone(t, hz(m) * 2, d * .6 + .1, v * .22, "sine"); };
/* Recorded acoustic drums. Each has soft, medium and hard hits, with two takes of the common ones so repeats do not sound the same */
const KIT = { kick: [[1], [2, 3], [4, 5]], snare: [[1], [2, 3], [4, 5]], stick: [[1], [1, 2], [2]], hat: [[1], [2, 3], [4, 5]], pedal: [[1]], open: [[1], [1], [2]], hightom: [[1], [1], [2]], lowtom: [[1], [1], [2]], crash: [[1], [1], [2]], ride: [[1], [1, 2], [3]], bell: [[1]], tambourine: [[""]], cowbell: [[""]], shaker: [[""]] };
const kit = new Map(); let ready, ringing = [];
export const kitLoaded = () => kit.size;
export function loadKit() {
  return ready ||= (async () => {
    const box = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 44100), names = [...new Set(Object.entries(KIT).flatMap(([n, l]) => l.flat().map(i => n + i)))];
    await Promise.all(names.map(async n => {
      const f = await fetch(new URL("./kit/" + n + ".mp3", import.meta.url)); if (!f.ok) throw new Error(n);
      const buf = await box.decodeAudioData(await f.arrayBuffer()), d = buf.getChannelData(0); let top = 0, at = 0; for (const x of d) top = Math.max(top, Math.abs(x)); while (at < d.length && Math.abs(d[at]) < top * .02) at++;
      kit.set(n, { buf, from: Math.max(0, at / buf.sampleRate - .001) }); // MP3 adds a little silence at the start
    }));
  })().catch(() => { ready = null; });
}
/* General MIDI drum numbers: sound, loudness, pitch */
const DRUM = { 35: ["kick", 1, .94], 36: ["kick", 1], 37: ["stick", .55], 38: ["snare", .85], 39: ["snare", .6, 1.15], 40: ["snare", .85, 1.05], 41: ["lowtom", .75, .84], 42: ["hat", .5], 43: ["lowtom", .75], 44: ["pedal", .3], 45: ["lowtom", .75, 1.15], 46: ["open", .55], 47: ["hightom", .75, .86], 48: ["hightom", .75], 49: ["crash", .6], 50: ["hightom", .75, 1.14], 51: ["ride", .6], 52: ["crash", .55, .85], 53: ["bell", .55], 54: ["tambourine", .35], 55: ["crash", .5, 1.4], 56: ["cowbell", .35], 57: ["crash", .6, 1.1], 59: ["ride", .6, 1.06], 69: ["shaker", .3], 70: ["shaker", .3, 1.2], 82: ["shaker", .3] };
export function drum(t, p, vel) {
  const d = DRUM[p], layers = d && KIT[d[0]]; if (!d) return plain(t, p, vel);
  const takes = layers[Math.min(layers.length - 1, vel < 55 ? 0 : vel < 100 ? 1 : 2)], hit = kit.get(d[0] + takes[Math.floor(Math.random() * takes.length)]); if (!hit) return plain(t, p, vel);
  const src = ac.createBufferSource(), g = ac.createGain(); src.buffer = hit.buf; src.playbackRate.value = (d[2] || 1) * (1 + (Math.random() - .5) * .012); g.gain.setValueAtTime(d[1] * (.12 + .88 * (vel / 127) ** 1.5), t); src.connect(g).connect(out); src.start(t, hit.from);
  if (p === 42 || p === 44) { for (const o of ringing) if (o.t <= t) { o.g.gain.setTargetAtTime(0, t, .018); } ringing = ringing.filter(o => o.t > t); } // closing the hi-hat stops the open one
  if (p === 46) ringing.push({ t, g });
}
/* simple stand-ins, used for rarer percussion and until the kit has loaded */
function plain(t, p, vel) {
  const v = .25 + .75 * vel / 127;
  if (p === 35 || p === 36) { tone(t, 155, .17, .9 * v, "sine", 46); hiss(t, .012, .18 * v, 2500); }
  else if (p === 38 || p === 40) { hiss(t, .16, .36 * v, 1600); tone(t, 195, .1, .3 * v, "triangle", 130); }
  else if (p === 42 || p === 44) hiss(t, .045, .17 * v, 7500);
  else if (p === 46) hiss(t, .28, .16 * v, 7000);
  else if ([41, 43, 45, 47, 48, 50].includes(p)) tone(t, 70 + (p - 41) * 13, .26, .6 * v, "sine", 52 + (p - 41) * 9);
  else if ([49, 51, 52, 53, 55, 57, 59].includes(p)) hiss(t, .9, .18 * v, 5200);
  else if (p >= 60 && p <= 66) tone(t, 180 + (66 - p) * 45, .15, .45 * v, "sine", 150);
  else if ([37, 75, 76, 77].includes(p)) tone(t, p === 77 ? 900 : 1500, .05, .3 * v, "sine");
  else hiss(t, .06, .13 * v, 6000);
}

export class Player {
  constructor({ frame, stopped }) { this.frame = frame; this.stopped = stopped; this.rate = 1; this.on = false; this.media = null; this.pos = 0; }
  /* events: [{ s, play(time, secondsPerSecond) }] in order; media: { el, sec(), at(s), min, rate(r) } for a recording */
  load({ events, end, bars, media, loop }) { this.events = events; this.end = end; this.bars = bars; this.media = media || null; this.loop = loop || (() => false); }
  barAt(s) { const b = this.bars; let a = 0, z = b.length - 1; while (a < z) { const c = (a + z + 1) >> 1; if (b[c].sec <= s + 1e-4) a = c; else z = c - 1; } return a; }
  play(from, countIn) {
    wake(); if (from >= this.end - .05) from = 0;
    const b = this.bars[this.barAt(from)], beat = b.dur / b.num, lead = countIn * b.dur; this.start = from;
    this.anchors = [{ c: ac.currentTime + .1, s: from - lead }]; this.count = []; for (let k = 0; k < countIn * b.num; k++) this.count.push({ s: from - lead + k * beat, n: k % b.num });
    this.ci = 0; this.i = this.events.findIndex(e => e.s >= from - .002); if (this.i < 0) this.i = this.events.length; this.on = true; this.ending = null; this.rolling = false;
    if (this.media) { const m = this.media, el = m.el; this.mediaFrom = countIn ? Math.max(m.min, from - lead) : from <= 0 ? m.min : from; this.anchors[0].s = Math.min(this.anchors[0].s, this.mediaFrom); m.rate(this.rate);
      /* iPad only lets sound start from a tap, so unlock it now and start it when the count-in ends */
      el.muted = true; this.unlock = el.play().then(() => { if (!this.rolling) { el.pause(); el.currentTime = m.at(this.mediaFrom); } el.muted = false; }).catch(e => { el.muted = false; if (e.name !== "AbortError") { this.pause(); this.stopped("error"); } }); }
    clearInterval(this.timer); this.timer = setInterval(() => this.fill(), 25); this.fill(); const id = this.run = {}; const tick = () => { if (!this.on || this.run !== id) return; this.draw(); requestAnimationFrame(tick); }; requestAnimationFrame(tick); this.stay(true);
  }
  now() { const t = ac.currentTime; if (this.rolling && !this.media.el.paused) return this.media.sec(); let a = this.anchors[0]; for (const x of this.anchors) if (x.c <= t) a = x; return a.s + (t - a.c) * this.rate; }
  fill() {
    if (!this.on) return; const far = ac.currentTime + .15;
    for (;;) {
      const a = this.anchors.at(-1), when = s => a.c + (s - a.s) / this.rate;
      while (this.ci < this.count.length && when(this.count[this.ci].s) < far) { const e = this.count[this.ci++]; click(when(e.s), e.n === 0); }
      if (this.media) { if (!this.rolling && when(this.mediaFrom) <= ac.currentTime + .012) { this.rolling = true; const m = this.media; this.unlock.then(() => { if (!this.on) return; m.el.currentTime = m.at(this.mediaFrom); m.rate(this.rate); m.el.play().catch(() => { this.pause(); this.stopped("error"); }); }); } return; }
      while (this.i < this.events.length && when(this.events[this.i].s) < far) { const e = this.events[this.i++]; e.play(Math.max(ac.currentTime, when(e.s)), 1 / this.rate); }
      if (when(this.end) >= far) return;
      if (this.loop()) { this.anchors.push({ c: when(this.end), s: 0 }); if (this.anchors.length > 6) this.anchors.shift(); this.i = 0; this.start = 0; this.count = []; } else { this.ending = when(this.end); return; }
    }
  }
  draw() {
    if (this.ending && ac.currentTime >= this.ending || this.rolling && (this.media.el.ended || this.media.sec() >= this.end)) { this.pause(); this.pos = 0; this.stopped("end"); return; }
    const s = this.now(), c = this.count.length && s < this.start - .01 ? [...this.count].reverse().find(e => e.s <= s + .01) : null;
    if (s >= this.start - .01) this.pos = Math.max(0, s); this.frame({ s, count: c ? c.n + 1 : 0, waiting: s < this.start - .01 });
  }
  setRate(r) { if (this.on && !this.rolling) { const s = this.now(), t = ac.currentTime; this.anchors = [{ c: t, s }]; this.ending = null; } this.rate = r; this.media?.rate(r); }
  pause() { this.on = false; clearInterval(this.timer); if (this.media) { this.media.el.pause(); } this.stay(false); }
  async stay(on) { try { if (on && !this.lock) this.lock = await navigator.wakeLock?.request("screen"); if (!this.on && this.lock) { await this.lock.release(); this.lock = null; } } catch { /* the screen may dim */ } }
}
