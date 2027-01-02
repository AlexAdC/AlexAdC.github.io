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
export const DRUM_SOUNDS = [
  { voice: "kick", pitch: 36, label: "Kick", sounds: [
    { label: "Natural" }, { label: "Deep", take: 1, rate: 0.86 }, { label: "Punchy", take: 5, rate: 1.04 }
  ] },
  { voice: "snare", pitch: 38, label: "Snare", sounds: [
    { label: "Natural" }, { label: "Soft", take: 1, rate: 0.94 }, { label: "Crack", take: 5, rate: 1.04 }
  ] },
  { voice: "hat", pitch: 42, label: "Closed hi-hat", sounds: [
    { label: "Natural" }, { label: "Soft", take: 1, rate: 0.94 }, { label: "Bright", take: 5, rate: 1.12 }
  ] },
  { voice: "open", pitch: 46, label: "Open hi-hat", sounds: [
    { label: "Natural" }, { label: "Short", take: 1, rate: 1.26 }, { label: "Sustained", take: 2, rate: 0.93 }
  ] },
  { voice: "hightom", pitch: 48, label: "High tom", sounds: [
    { label: "Natural" }, { label: "Low", take: 1, rate: 0.85 }, { label: "High", take: 2, rate: 1.16 }
  ] },
  { voice: "lowtom", pitch: 43, label: "Low tom", sounds: [
    { label: "Natural" }, { label: "Deep", take: 1, rate: 0.82 }, { label: "Tight", take: 2, rate: 1.14 }
  ] },
  { voice: "ride", pitch: 51, label: "Ride", sounds: [
    { label: "Natural" }, { label: "Soft", take: 1, rate: 0.96 }, { label: "Bright", take: 3, rate: 1.12 }
  ] },
  { voice: "crash", pitch: 49, label: "Crash", sounds: [
    { label: "Natural" }, { label: "Dark", take: 1, rate: 0.84 }, { label: "Bright", take: 2, rate: 1.16 }
  ] },
];
const drumSounds = new Map(DRUM_SOUNDS.map(hit => [hit.voice, hit]));

const kit = new Map();
let ready, ringing = [];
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
export function drum(t, pitch, velocity, choices) {
  const voice = DRUM[pitch];
  if (!voice) return plain(t, pitch, velocity);
  const [name, volume, pitchRate = 1] = voice;
  const sound = drumSounds.get(name)?.sounds[choices?.[name]];
  const layers = KIT[name];
  const takes = layers[Math.min(layers.length - 1, velocity < 55 ? 0 : velocity < 100 ? 1 : 2)];
  const take = sound?.take ?? takes[Math.floor(Math.random() * takes.length)];
  const hit = kit.get(name + take);
  if (!hit) return plain(t, pitch, velocity);
  const source = ac.createBufferSource(), gain = ac.createGain();
  source.buffer = hit.buf;
  source.playbackRate.value = pitchRate * (sound?.rate ?? 1) * (1 + (Math.random() - .5) * .012);
  gain.gain.setValueAtTime(volume * (.12 + .88 * (velocity / 127) ** 1.5), t);
  source.connect(gain).connect(out);
  source.start(t, hit.from);
  if (pitch === 42 || pitch === 44) {
    for (const open of ringing) if (open.t <= t) open.g.gain.setTargetAtTime(0, t, .018);
    ringing = ringing.filter(open => open.t > t);
  }
  if (pitch === 46) {
    const open = { t, g: gain };
    ringing.push(open);
    source.onended = () => { ringing = ringing.filter(hit => hit !== open); };
  }
}

export async function previewDrum(voice, choice) {
  const instrument = drumSounds.get(voice);
  if (!instrument) return;
  wake();
  await loadKit();
  drum(ac.currentTime + .02, instrument.pitch, 95, { [voice]: choice });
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
    const id = this.run = {};
    if (this.media) {
      const m = this.media, el = m.el, anchor = this.anchors[0];
      this.mediaFrom = countIn ? Math.max(m.min, from - lead) : from <= 0 ? m.min : from;
      anchor.s = Math.min(anchor.s, this.mediaFrom);
      this.rolling = this.mediaFrom <= anchor.s;
      if (this.rolling) anchor.c = ac.currentTime;
      m.rate(this.rate);
      el.currentTime = m.at(this.mediaFrom);
      // Start once in the tap. If the count-in starts before the recording, keep
      // media running silently until its cue so a second tap is never needed.
      el.play().catch(() => {
        if (this.on && this.run === id) { this.pause(); this.stopped("error"); }
      });
      if (!this.rolling) {
        this.mediaCue = { muted: el.muted, loop: el.loop };
        el.muted = true;
        el.loop = true;
      }
    }
    clearInterval(this.timer); this.timer = setInterval(() => this.fill(), 25); this.fill(); const tick = () => { if (!this.on || this.run !== id) return; this.draw(); requestAnimationFrame(tick); }; requestAnimationFrame(tick); this.stay(true);
  }
  now() { const t = ac.currentTime; if (this.rolling) return this.media.sec(); let a = this.anchors[0]; for (const x of this.anchors) if (x.c <= t) a = x; return a.s + (t - a.c) * this.rate; }
  restoreMediaCue() {
    if (!this.mediaCue) return;
    const { el } = this.media;
    el.loop = this.mediaCue.loop;
    el.muted = this.mediaCue.muted;
    this.mediaCue = null;
  }
  fill() {
    if (!this.on) return; const far = ac.currentTime + .15;
    for (;;) {
      const a = this.anchors.at(-1), when = s => a.c + (s - a.s) / this.rate;
      while (this.ci < this.count.length && when(this.count[this.ci].s) < far) { const e = this.count[this.ci++]; click(when(e.s), e.n === 0); }
      if (this.media) {
        if (!this.rolling && when(this.mediaFrom) <= ac.currentTime + .012) {
          this.media.el.currentTime = this.media.at(this.mediaFrom);
          this.restoreMediaCue();
          this.rolling = true;
        }
        return;
      }
      while (this.i < this.events.length && when(this.events[this.i].s) < far) { const e = this.events[this.i++]; e.play(Math.max(ac.currentTime, when(e.s)), 1 / this.rate); }
      if (when(this.end) >= far) return;
      if (this.loop()) { this.anchors.push({ c: when(this.end), s: 0 }); if (this.anchors.length > 6) this.anchors.shift(); this.i = 0; this.start = 0; this.count = []; } else { this.ending = when(this.end); return; }
    }
  }
  draw() {
    if (this.media?.el.error) { this.pause(); this.stopped("error"); return; }
    if (this.ending && ac.currentTime >= this.ending || this.rolling && (this.media.el.ended || this.media.sec() >= this.end)) { this.pause(); this.pos = 0; this.stopped("end"); return; }
    const s = this.now(), c = this.count.length && s < this.start - .01 ? [...this.count].reverse().find(e => e.s <= s + .01) : null;
    if (s >= this.start - .01) this.pos = Math.max(0, s); this.frame({ s, count: c ? c.n + 1 : 0, waiting: s < this.start - .01 });
  }
  setRate(r) { if (this.on && !this.rolling) { const s = this.now(), t = ac.currentTime; this.anchors = [{ c: t, s }]; this.ending = null; } this.rate = r; this.media?.rate(r); }
  pause() { this.on = false; clearInterval(this.timer); if (this.media) { this.media.el.pause(); this.restoreMediaCue(); } this.stay(false); }
  async stay(on) { try { if (on && !this.lock) this.lock = await navigator.wakeLock?.request("screen"); if (!this.on && this.lock) { await this.lock.release(); this.lock = null; } } catch { /* the screen may dim */ } }
}
