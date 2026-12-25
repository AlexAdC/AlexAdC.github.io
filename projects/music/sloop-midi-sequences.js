(() => {
  'use strict';

  const importer = document.querySelector('[data-midi-import]');
  if (!importer) return;

  const input = importer.querySelector('input[type=file]');
  const choices = importer.querySelector('[data-midi-choices]');
  const versions = choices.querySelector('select');
  const mappings = choices.querySelector('[data-midi-mappings]');
  const apply = choices.querySelector('button');
  const status = importer.querySelector('[role=status]');
  const fields = Array.from(importer.closest('.note-sequences').querySelectorAll('[data-sequence]'));
  const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
  const families = ['Piano', 'Chromatic percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass',
    'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'Ethnic', 'Percussive', 'Sound effects'];
  let editions = [];
  let generation = 0;

  function parseMidi(buffer) {
    const view = new DataView(buffer);
    const bytes = new Uint8Array(buffer);
    const tempos = [];
    const meters = [];
    const parts = [];
    const decoder = new TextDecoder();
    let position = 0;
    let limit = bytes.length;
    let trackCount = 0;

    function requireBytes(count) {
      if (position + count > limit) throw new Error('The MIDI file ends unexpectedly.');
    }

    function readByte() {
      requireBytes(1);
      return bytes[position++];
    }

    function readTag() {
      requireBytes(4);
      const tag = String.fromCharCode(...bytes.subarray(position, position + 4));
      position += 4;
      return tag;
    }

    function readNumber(length) {
      requireBytes(length);
      const number = length === 2 ? view.getUint16(position) : view.getUint32(position);
      position += length;
      return number;
    }

    function readVariable() {
      let number = 0;
      for (let count = 0; count < 4; count++) {
        const byte = readByte();
        number = number * 128 + (byte & 127);
        if (byte < 128) return number;
      }
      throw new Error('The MIDI file contains an invalid event length.');
    }

    if (readTag() !== 'MThd') throw new Error('Choose a Standard MIDI File (.mid or .midi).');
    const headerLength = readNumber(4);
    requireBytes(headerLength);
    if (headerLength < 6) throw new Error('The MIDI header is incomplete.');
    const format = readNumber(2);
    const declaredTracks = readNumber(2);
    const resolution = readNumber(2);
    if (format > 1 || !resolution || (resolution & 0x8000)) {
      throw new Error('Use MIDI format 0 or 1 with a beat-based time division.');
    }
    position = 8 + headerLength;

    function readTrack(trackNumber) {
      let tick = 0;
      let runningStatus = 0;
      let trackName = '';
      let instrumentName = '';
      const channels = new Map();

      while (position < limit) {
        tick += readVariable();
        let event = readByte();
        if (event < 128) {
          if (!runningStatus) throw new Error('The MIDI file contains an invalid running status.');
          position--;
          event = runningStatus;
        } else {
          runningStatus = event < 240 ? event : 0;
        }

        if (event === 255) {
          const type = readByte();
          const length = readVariable();
          requireBytes(length);
          if (type === 47) break;
          if ((type === 3 || type === 4) && length) {
            const name = decoder.decode(bytes.subarray(position, position + Math.min(length, 120)))
              .replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
            if (type === 3 && !trackName) trackName = name;
            if (type === 4 && !instrumentName) instrumentName = name;
          }
          if (type === 81 && length === 3) {
            const micros = bytes[position] * 65536 + bytes[position + 1] * 256 + bytes[position + 2];
            if (micros) tempos.push({ tick, micros });
          }
          if (type === 88 && length >= 2 && bytes[position] && bytes[position + 1] <= 4) {
            meters.push({ tick, numerator: bytes[position], denominator: 2 ** bytes[position + 1] });
          }
          position += length;
          continue;
        }

        if (event === 240 || event === 247) {
          const length = readVariable();
          requireBytes(length);
          position += length;
          continue;
        }
        if (event >= 240) throw new Error('The MIDI file contains an unsupported system event.');

        const kind = event >> 4;
        const channel = event & 15;
        const key = readByte();
        const value = kind === 12 || kind === 13 ? 0 : readByte();
        if (key >= 128 || value >= 128) throw new Error('The MIDI file contains an invalid event.');
        if (channel === 9 || (kind !== 8 && kind !== 9 && kind !== 12)) continue;
        if (!channels.has(channel)) channels.set(channel, { channel, program: 0, notes: [], open: new Map() });
        const part = channels.get(channel);

        if (kind === 12) {
          part.program = key;
        } else if (kind === 9 && value) {
          if (!part.open.has(key)) part.open.set(key, []);
          part.open.get(key).push({ tick, program: part.program });
        } else {
          const pending = part.open.get(key);
          if (pending && pending.length) {
            const start = pending.shift();
            part.notes.push({ pitch: key, start: start.tick, end: tick, program: start.program });
          }
        }
      }

      for (const part of channels.values()) {
        if (!part.notes.length) continue;
        part.notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
        const program = part.notes[0].program;
        const family = families[Math.floor(program / 8)];
        const label = trackName || instrumentName || family;
        parts.push({ label, family, trackNumber, channel: part.channel + 1, notes: part.notes });
      }
    }

    while (position < bytes.length && trackCount < declaredTracks) {
      const tag = readTag();
      const length = readNumber(4);
      requireBytes(length);
      const end = position + length;
      if (tag === 'MTrk') {
        limit = end;
        readTrack(++trackCount);
        limit = bytes.length;
      }
      position = end;
    }

    if (trackCount !== declaredTracks) throw new Error('Some MIDI tracks are missing from this file.');
    if (!parts.length) throw new Error('No complete pitched notes were found outside the drum channel.');

    const ticksPerStep = resolution / 4;
    const sections = [{ step: 0, bar: 1, stepsPerBar: 16, signature: '4/4' }];
    meters.sort((a, b) => a.tick - b.tick);
    for (const meter of meters) {
      const step = Math.round(meter.tick / ticksPerStep);
      const last = sections[sections.length - 1];
      const next = {
        step,
        bar: last.bar + Math.ceil((step - last.step) / last.stepsPerBar),
        stepsPerBar: meter.numerator * 16 / meter.denominator,
        signature: meter.numerator + '/' + meter.denominator
      };
      if (step === last.step) sections[sections.length - 1] = next;
      else if (next.signature !== last.signature) sections.push(next);
    }
    return {
      parts, sections, ticksPerStep,
      bpm: Math.round(60000000 / (tempos.find(tempo => tempo.tick === 0)?.micros || 500000))
    };
  }

  function formatSequence(midi, part) {
    const events = part.notes.map(note => {
      const step = Math.round(note.start / midi.ticksPerStep);
      const end = Math.round(note.end / midi.ticksPerStep);
      return { step, length: Math.max(1, end - step), pitch: note.pitch };
    }).sort((a, b) => a.step - b.step || a.length - b.length || a.pitch - b.pitch);

    let meterIndex = 0;
    const lines = [];
    let lastEvent;
    for (const event of events) {
      const pitch = names[event.pitch % 12] + (Math.floor(event.pitch / 12) - 1);
      if (lastEvent && event.step === lastEvent.step && event.length === lastEvent.length) {
        lines[lines.length - 1].pitches.push(pitch);
      } else {
        const sections = midi.sections;
        while (meterIndex + 1 < sections.length && sections[meterIndex + 1].step <= event.step) meterIndex++;
        const meter = sections[meterIndex];
        const elapsed = event.step - meter.step;
        const bar = meter.bar + Math.floor(elapsed / meter.stepsPerBar);
        const step = String(elapsed % meter.stepsPerBar + 1).padStart(2, '0');
        lines.push({ position: bar + '.' + step, pitches: [pitch], length: event.length });
      }
      lastEvent = event;
    }

    return lines.map(line => {
      const pitch = line.pitches.length === 1 ? line.pitches[0] : '[' + line.pitches.join(' ') + ']';
      const unit = line.length === 1 ? ' step' : ' steps';
      return line.position + ' ' + pitch + ' (' + line.length + unit + ')';
    }).join('\n');
  }

  function suggestion(parts, field, used) {
    const role = field.dataset.sequence.split(':')[1];
    const patterns = {
      1: /bass/i,
      2: /piano|keys|keyboard|clavi|stab|chord|guitar|organ/i,
      3: /vocal|melody|lead/i,
      4: /pad|strings/i
    };
    const matches = patterns[role];
    const byName = parts.findIndex((part, index) => !used.has(index) && matches.test(part.label));
    return byName >= 0 ? byName : parts.findIndex((part, index) => !used.has(index) && matches.test(part.family));
  }

  function renderMappings() {
    const edition = editions[versions.selectedIndex];
    const used = new Set();
    mappings.replaceChildren();
    for (const field of fields) {
      const label = document.createElement('label');
      const select = document.createElement('select');
      const role = field.getAttribute('aria-label').replace(/ sequence$/, '');
      label.append(role, select);
      select.add(new Option('Keep current sequence', ''));
      edition.midi.parts.forEach((part, index) => {
        select.add(new Option(part.label + ' · MIDI track ' + part.trackNumber + ', ch ' + part.channel
          + ' · ' + part.notes.length + ' notes', String(index)));
      });
      const index = suggestion(edition.midi.parts, field, used);
      if (index >= 0) {
        select.value = String(index);
        used.add(index);
      }
      mappings.append(label);
    }
    const midi = edition.midi;
    choices.querySelector('[data-midi-summary]').textContent = midi.parts.length + ' non-drum parts · '
      + midi.bpm + ' BPM at the start · ' + midi.sections[0].signature;
  }

  input.addEventListener('change', async () => {
    const current = ++generation;
    const files = Array.from(input.files);
    const results = [];
    const failures = [];
    choices.hidden = true;
    if (!files.length) {
      status.textContent = '';
      return;
    }
    status.textContent = 'Reading MIDI files…';
    for (const file of files) {
      try {
        if (file.size > 16 * 1024 * 1024) throw new Error('The MIDI file exceeds 16 MB.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (current !== generation) return;
        const duplicate = results.find(item => bytes.length === item.bytes.length
          && bytes.every((value, index) => value === item.bytes[index]));
        if (duplicate) duplicate.copies++;
        else results.push({ name: file.name, bytes, copies: 1, midi: parseMidi(bytes.buffer) });
      } catch (error) {
        failures.push(file.name + ' — ' + error.message);
      }
    }
    if (current !== generation) return;
    editions = results;
    versions.replaceChildren();
    for (const edition of editions) {
      const suffix = edition.copies > 1 ? ' (' + edition.copies + ' identical files)' : '';
      versions.add(new Option(edition.name + suffix));
    }
    status.textContent = failures.join(' ');
    if (editions.length) {
      choices.hidden = false;
      renderMappings();
    }
  });

  versions.addEventListener('change', renderMappings);
  apply.addEventListener('click', () => {
    const edition = editions[versions.selectedIndex];
    if (!edition) return;
    let applied = 0;
    let saveErrors = 0;
    const selectors = Array.from(mappings.querySelectorAll('select'));
    selectors.forEach((select, index) => {
      if (select.value === '') return;
      const field = fields[index];
      field.value = formatSequence(edition.midi, edition.midi.parts[Number(select.value)]);
      field.dispatchEvent(new Event('input', { bubbles: true }));
      if (field.nextElementSibling.textContent) saveErrors++;
      field.closest('details').open = true;
      applied++;
    });
    if (applied === 0) status.textContent = 'Choose a MIDI part for at least one SLOOP track.';
    else if (saveErrors) status.textContent = 'Sequences are ready. Copy them before leaving because browser storage is unavailable.';
    else status.textContent = applied + (applied === 1 ? ' track saved' : ' tracks saved') + ' in this browser.';
  });
})();
