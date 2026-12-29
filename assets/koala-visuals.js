(() => {
const guides = {
  "overview": {
    "title": "Koala’s three screens",
    "caption": "Use SAMPLE to capture sounds, SEQUENCE to place them in time, and PERFORM to play and mix them.",
    "manual": "2-general-overview"
  },
  "banks": {
    "title": "Pad banks",
    "caption": "Use A, B, C, or D below the 4 × 4 pad grid to select a bank.",
    "manual": "4-sample"
  },
  "menu": {
    "title": "Main menu",
    "caption": "Open the menu at the top right for NEW, LOAD, SAVE AS, RECORD SONG, and EXPORT.",
    "manual": "7-main-menu"
  },
  "settings": {
    "title": "Settings",
    "caption": "Open MENU → SETTINGS, then choose the tab for the setting you need.",
    "manual": "8-settings"
  },
  "record": {
    "title": "Record onto a pad",
    "caption": "In SAMPLE, choose an input and use an empty pad. Swipe up to lock a recording or down for loop recording.",
    "manual": "4-sample"
  },
  "input": {
    "title": "Input and monitoring",
    "caption": "Use the input selector in SAMPLE to choose the source. Monitor lets you hear the input and FX changes the incoming sound.",
    "manual": "4-sample"
  },
  "browser": {
    "title": "Samples browser",
    "caption": "Open SAMPLES at the lower right, then preview files or drag one onto a pad.",
    "manual": "4-sample"
  },
  "import": {
    "title": "Import audio or video",
    "caption": "Open MENU for IMPORT AUDIO or IMPORT VIDEO. Preview the file before choosing LOAD or USE.",
    "manual": "4-sample"
  },
  "pads": {
    "title": "Pad controls",
    "caption": "Select a pad before adjusting VOL, PITCH, or PAN. Use EDIT to open the waveform controls.",
    "manual": "4-sample"
  },
  "padmove": {
    "title": "Copy or combine pads",
    "caption": "Drag a filled pad to an empty pad to copy it. Dropping onto another filled pad opens the combine options.",
    "manual": "4-sample"
  },
  "edit": {
    "title": "Waveform and selection",
    "caption": "Open EDIT on a pad. The start and end handles define the part of the sample you’ll hear.",
    "manual": "4-sample"
  },
  "envelope": {
    "title": "Playback and envelope",
    "caption": "Use the controls below the waveform to adjust playback, attack, release, tone, and choke behavior.",
    "manual": "4-sample"
  },
  "tools": {
    "title": "Tools and sample quality",
    "caption": "Look for the tools arrow near the top of the sample editor. Use the pad controls for QUALITY and playback settings.",
    "manual": "4-sample"
  },
  "chop": {
    "title": "Chop a sample",
    "caption": "Open AUTO-CHOP from the sample editor. Choose a method, review the slice markers, and check you have free pads.",
    "manual": "4-sample"
  },
  "stretch": {
    "title": "Time stretch",
    "caption": "Enable STRETCH on the sample, then tap the selection’s length to choose a target duration and mode.",
    "manual": "4-sample"
  },
  "stems": {
    "title": "Split stems",
    "caption": "Use TOOLS → SPLIT STEMS. The selected stems land on free pads.",
    "manual": "4-sample"
  },
  "wave": {
    "title": "Wave editor",
    "caption": "Open TOOLS → EDIT for selection, snapping, clipboard operations, and destructive waveform edits.",
    "manual": "4-sample"
  },
  "eq": {
    "title": "Pad EQ",
    "caption": "Open the pad’s MIX tab and turn on EQ. Drag the three points to shape the low, middle, and high bands.",
    "manual": "4-sample"
  },
  "sequence": {
    "title": "Sequencer and transport",
    "caption": "In SEQUENCE, choose a slot, then use Play or Record. The selected slot receives new notes.",
    "manual": "5-sequence"
  },
  "tempo": {
    "title": "Tempo menu",
    "caption": "Double-tap the tempo readout in SEQUENCE to reach BPM, beats per bar, quantize, swing, and sequence snap.",
    "manual": "5-sequence"
  },
  "bars": {
    "title": "Sequence length",
    "caption": "Use the BARS control underneath the sequence slots to set length or duplicate the current notes with DOUBLE UP.",
    "manual": "5-sequence"
  },
  "grid": {
    "title": "Note grid",
    "caption": "Double-tap a sequence slot to edit notes. Tap a cell to place a note and drag a note edge to resize it.",
    "manual": "5-sequence"
  },
  "velocity": {
    "title": "Note velocity",
    "caption": "In the note grid, choose VEL and drag on a note to change its strength.",
    "manual": "5-sequence"
  },
  "keyboard": {
    "title": "Keyboard and note repeat",
    "caption": "Tap the keyboard button on SEQUENCE, then select a pad. Use the mode selector for scales or NOTE REPEAT.",
    "manual": "5-sequence"
  },
  "sections": {
    "title": "Arrange sequence slots",
    "caption": "Use the slots beneath the transport to order song sections. Drag into an empty slot to copy, or onto a filled slot for more options.",
    "manual": "5-sequence"
  },
  "automation": {
    "title": "Record automation",
    "caption": "Select a sequence and engage Record while moving the desired control, then play the sequence back to hear the movement.",
    "manual": "5-sequence"
  },
  "perform": {
    "title": "Perform effects",
    "caption": "Play the sequence, then touch and slide over an effect on PERFORM. On a portrait screen, switch pages for the other effects.",
    "manual": "6-perform"
  },
  "hold": {
    "title": "Hold and switch effects",
    "caption": "Use HOLD to keep a Perform effect active. The page selector reveals the second set of effects on a phone.",
    "manual": "6-perform"
  },
  "mixer": {
    "title": "Mixer levels and buses",
    "caption": "Open MIXER on PERFORM to balance MAIN and buses A–D or mute and solo them. Mixer add-on required on mobile.",
    "manual": "6-perform"
  },
  "effects": {
    "title": "Mixer effect slots",
    "caption": "Choose a bus, then tap an effect slot. Use the effect’s own panel for its controls or presets. Mixer add-on required on mobile.",
    "manual": "9-effects"
  },
  "route": {
    "title": "Route a pad to a bus",
    "caption": "Select the sample pad, open its MIX tab, then choose the output bus. Mixer add-on required on mobile.",
    "manual": "4-sample"
  },
  "resample": {
    "title": "Resample onto a pad",
    "caption": "Choose RESAMPLE FROM APP as the SAMPLE input, then choose an empty pad and play the sound you want to capture.",
    "manual": "4-sample"
  },
  "capture": {
    "title": "Record a performance",
    "caption": "Arm RECORD SONG from the main menu, then press Play in SEQUENCE or PERFORM. Stop to name and save the take.",
    "manual": "7-main-menu"
  },
  "export": {
    "title": "Export and share",
    "caption": "Open MENU → EXPORT, choose what to export, then set the mix, stems, or available format options.",
    "manual": "7-main-menu"
  },
  "quokka": {
    "title": "Quokka sound controls",
    "caption": "Find QUOKKA under SAMPLES → MORE, put it on a pad, then open EDIT to find oscillator, filter, modulation, and envelope controls.",
    "manual": "4-sample"
  },
  "midi": {
    "title": "MIDI and plugins",
    "caption": "Find MIDI-OUT or available plugin instruments under SAMPLES → MORE; use SETTINGS → MIDI for clock and controller options.",
    "manual": "4-sample"
  },
  "interface": {
    "title": "Audio interface signal path",
    "caption": "Send the synth’s audio out to the interface, connect the interface to the phone or tablet, and choose INPUT in Koala.",
    "manual": "4-sample"
  },
  "patch": {
    "title": "External synth to pad",
    "caption": "Choose the patch on the external synth. In Koala, select the interface input, then capture the sound onto an empty pad.",
    "manual": "4-sample"
  }
};

const lessonGuides = {
  "lesson-1": "overview banks menu menu settings settings settings sequence".split(" "),
  "lesson-2": "record record record input settings record".split(" "),
  "lesson-3": "input record resample resample perform input input".split(" "),
  "lesson-4": "import browser input browser browser browser import padmove padmove".split(" "),
  "lesson-5": "pads pads pads pads settings pads pads sequence".split(" "),
  "lesson-6": "edit envelope envelope envelope envelope envelope envelope tools tools tools".split(" "),
  "lesson-7": "import chop chop chop chop chop chop chop".split(" "),
  "lesson-8": "stretch stretch stretch stretch stems stems stems padmove".split(" "),
  "lesson-9": "wave wave wave wave wave eq eq eq".split(" "),
  "lesson-10": "sequence tempo tempo tempo sequence bars sequence sequence bars".split(" "),
  "lesson-11": "grid grid grid velocity grid grid tempo sequence".split(" "),
  "lesson-12": "keyboard keyboard keyboard keyboard keyboard keyboard grid keyboard".split(" "),
  "lesson-13": "sections sections sections sequence tempo tempo resample automation sections".split(" "),
  "lesson-14": "perform perform perform perform perform perform hold perform hold".split(" "),
  "lesson-15": "route mixer mixer mixer mixer effects effects effects effects effects".split(" "),
  "lesson-16": "resample resample edit resample resample padmove".split(" "),
  "lesson-17": "sections capture capture sections capture capture capture".split(" "),
  "lesson-18": "menu menu export export export export export export menu settings".split(" "),
  "lesson-19": "quokka quokka quokka quokka quokka quokka quokka".split(" "),
  "lesson-20": "midi settings midi midi resample effects interface".split(" "),
  "capstone": "menu pads chop grid keyboard sections resample mixer capture export export".split(" "),
  "fh-1": "tempo import edit - edit tools envelope".split(" "),
  "fh-2": "settings pads stretch stretch wave envelope sequence".split(" "),
  "fh-3": "chop envelope grid grid grid grid chop sections".split(" "),
  "fh-4": "resample padmove eq eq tools grid effects pads".split(" "),
  "fh-5": "browser grid grid grid grid tempo pads envelope keyboard envelope".split(" "),
  "fh-6": "perform effects effects effects route effects effects effects".split(" "),
  "fh-7": "perform perform hold perform perform effects automation envelope".split(" "),
  "fh-8": "effects perform perform resample import envelope quokka".split(" "),
  "fh-9": "sections sections sections sections sections sections perform capture export".split(" "),
  "bm-1": "interface interface tempo - patch input interface record midi keyboard".split(" "),
  "bm-2": "browser tools effects keyboard velocity grid keyboard grid effects sections".split(" "),
  "bm-3": "patch - - - - - patch grid velocity record".split(" "),
  "bm-4": "grid record envelope envelope bars padmove effects".split(" "),
  "bm-5": "patch record record tools envelope edit keyboard effects".split(" "),
  "bm-6": "patch - record chop record record effects mixer".split(" "),
  "bm-7": "record resample record input sections sections perform".split(" "),
  "bm-8": "sections sections sections sections sections sections sections capture export".split(" "),
  "sw-1": "browser patch patch tempo browser input midi patch".split(" "),
  "sw-2": "grid tempo effects resample envelope grid pads effects".split(" "),
  "sw-3": "patch record - record record effects sequence".split(" "),
  "sw-4": "patch grid grid record effects mixer".split(" "),
  "sw-5": "- patch grid record effects effects grid".split(" "),
  "sw-6": "patch grid record resample envelope record perform".split(" "),
  "sw-7": "mixer effects effects effects tools -".split(" "),
  "sw-8": "sections sections sections sections sections sections capture export".split(" "),
  "qs-1": "tempo record resample envelope grid velocity keyboard sections sections capture export".split(" "),
  "qs-2": "tempo input stretch chop tools padmove sections tempo envelope sections capture".split(" "),
  "qs-3": "tempo import edit padmove record grid keyboard bars resample sections capture".split(" "),
  "qs-4": "record tempo envelope padmove sections keyboard velocity sections grid capture export".split(" "),
  "qs-5": "resample menu stretch chop keyboard quokka automation resample sections export".split(" "),
};

const base = new URL("./koala-visuals/", document.currentScript.src);
const tallGuides = new Set([
  "overview", "banks", "record", "input", "pads", "padmove", "resample",
  "sequence", "bars", "sections", "edit", "envelope", "tools",
  "grid", "velocity", "perform", "hold"
]);

function graphic(id, extraClass = "") {
  const { title, caption, manual } = guides[id];
  const url = new URL(id + ".webp?v=3", base);
  return `<figure class="koala-guide${extraClass ? " " + extraClass : ""}">
    <img src="${url}" width="720" height="${tallGuides.has(id) ? 600 : 515}" loading="lazy" decoding="async" alt="Annotated Koala mobile layout: ${title}">
    <figcaption>${caption}
      <a href="${url}" target="_blank" rel="noopener">Open full size</a>
      <a href="https://manual.koalasampler.com/mobile/${manual}/">Koala manual</a>
      ${id === "overview" ? '<a href="https://koalasampler.com/">Official screenshots</a>' : ""}
    </figcaption>
  </figure>`;
}

window.koalaVisuals = {
  step(lesson, index) {
    const id = lessonGuides[lesson]?.[index];
    if (!guides[id]) return "";
    return graphic(id, "koala-step-guide");
  },
  overview() {
    return `<div class="koala-home-guide">${graphic("overview")}</div>`;
  }
};
})();
