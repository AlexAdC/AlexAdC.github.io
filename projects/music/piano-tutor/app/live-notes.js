import { spell } from "./music.js";

function lastAt(items, time, start) {
  let low = 0, high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (start(items[mid]) <= time) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function noteReader(notes, key) {
  const byPitch = new Map();
  for (const { start, end, pitches } of notes) {
    if (end <= start) continue;
    for (const pitch of pitches) {
      if (!byPitch.has(pitch)) byPitch.set(pitch, []);
      byPitch.get(pitch).push({ start, end });
    }
  }
  if (!byPitch.size) return null;

  const tracks = [...byPitch].sort(([a], [b]) => a - b).map(([pitch, spans]) => {
    const ranges = [];
    for (const span of spans.sort((a, b) => a.start - b.start)) {
      const last = ranges.at(-1);
      if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
      else ranges.push(span);
    }
    return { label: spell(pitch, key), ranges };
  });

  const rangeStart = range => range.start;
  return time => {
    const labels = [];
    for (const { label, ranges } of tracks) {
      const i = lastAt(ranges, time, rangeStart);
      if (i >= 0 && time < ranges[i].end) labels.push(label);
    }
    return labels;
  };
}

export function midiNoteReader(midi, bars) {
  const tickOf = bar => bar.start;
  const seconds = tick => {
    const i = lastAt(midi.bars, tick, tickOf);
    const source = midi.bars[i], target = bars[i];
    if (!target) return Infinity;
    // The full MIDI can supply notes while a separate drum MIDI sets the bar timing.
    return target.sec + (midi.secAt(tick) - source.sec) / source.dur * target.dur;
  };
  const notes = [];
  for (const part of midi.parts) {
    if (part.drum) continue;
    for (const { tick, end, pitch } of part.notes) {
      const start = seconds(tick);
      if (Number.isFinite(start)) notes.push({ start, end: seconds(end), pitches: [pitch] });
    }
  }
  return noteReader(notes, midi.key);
}
