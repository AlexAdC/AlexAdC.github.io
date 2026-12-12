const prefix = "alex-os.quick-notes.v1.";
const notes = new Map();
const editor = document.querySelector("#markdown");
const preview = document.querySelector("#note-preview");
const append = document.querySelector("#append-block");
const sourceMode = document.querySelector("#source-mode");
const noteList = document.querySelector("#note-list");
const empty = document.querySelector("#no-notes");
const status = document.querySelector("#note-status");
const copy = document.querySelector("#copy-note");
const download = document.querySelector("#download-note");
const downloadAll = document.querySelector("#download-all");
const remove = document.querySelector("#delete-note");
const importFile = document.querySelector("#import-files");
const markdown = new marked.Marked({
  gfm: true,
  renderer: {
    em(token) {
      const tag = token.raw.startsWith("*") ? "strong" : "em";
      return "<" + tag + ">" + this.parser.parseInline(token.tokens) + "</" + tag + ">";
    },
    html({ text }) {
      return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    },
  },
});

let activeId = null;
let draft = "";
let editing = null;
let showSource = false;
let storage;
let autosaveTimer = null;
let cloudMode = false;
let onChange = () => {};

function readNote(value) {
  try {
    const note = JSON.parse(value);
    if (note && typeof note.markdown === "string" && Number.isFinite(note.updatedAt)) return note;
  } catch {
    // A damaged record can be skipped while the other notes are loaded.
  }
  return null;
}

function title(markdown) {
  const firstLine = markdown.split(/\r?\n/).find(line => line.trim());
  return firstLine?.trim().replace(/^#{1,6}\s+/, "").slice(0, 100) || "Untitled note";
}

function recentNotes() {
  return [...notes.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
}

function renderList() {
  const buttons = recentNotes().map(([id, note]) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title(note.markdown);
    if (id === activeId) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => {
      persistDraft();
      openNote(id);
    });
    item.append(button);
    return item;
  });
  noteList.replaceChildren(...buttons);
  empty.hidden = notes.size > 0;
  copy.disabled = draft.length === 0;
  download.disabled = draft.length === 0;
  downloadAll.disabled = notes.size === 0;
  remove.disabled = !activeId;
}

function saveNote(id, markdown) {
  if (notes.get(id)?.markdown === markdown) return true;
  const note = { markdown, updatedAt: Date.now() };
  notes.set(id, note);
  if (cloudMode) {
    onChange();
    return true;
  }
  try {
    if (!storage) return false;
    storage.setItem(prefix + id, JSON.stringify(note));
    return true;
  } catch {
    return false;
  }
}

function queueDraft() {
  autosaveTimer ??= setTimeout(persistDraft, 5000);
  renderList();
}

function persistDraft() {
  if (autosaveTimer === null) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  if (!activeId && !draft.length) return;
  activeId ??= createId();
  status.textContent = saveNote(activeId, draft)
    ? (cloudMode ? "" : "Saved on this device.")
    : "Download this note to keep it. The browser could not save it.";
  renderList();
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ??
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function renderMarkdown(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const link of template.content.querySelectorAll("a[href], img[src]")) {
    const image = link.tagName === "IMG";
    const attribute = image ? "src" : "href";
    let url;
    try { url = new URL(link.getAttribute(attribute), document.baseURI); } catch { /* Invalid URL. */ }
    const allowed = image ? ["https:", "http:"] : ["https:", "http:", "mailto:"];
    if (!url || !allowed.includes(url.protocol)) {
      link.removeAttribute(attribute);
    } else if (image) {
      link.loading = "lazy";
      link.referrerPolicy = "no-referrer";
    } else if (!link.getAttribute("href").startsWith("#")) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    }
  }
  return template.content;
}

function markdownBlocks() {
  const tokens = markdown.lexer(draft);
  const blocks = [];
  let offset = 0;
  for (const token of tokens) {
    if (token.type === "space" || token.type === "def") continue;
    const start = draft.indexOf(token.raw, offset);
    if (start < 0) return [{ start: 0, end: draft.length, html: markdown.parser(tokens) }];
    offset = start + token.raw.length;
    const end = start + token.raw.trimEnd().length;
    blocks.push({ start, end, html: markdown.parser([token]) });
  }
  if (!blocks.length && draft.trim()) return [{ start: 0, end: draft.length, html: markdown.parser(tokens) }];
  return blocks;
}

function renderedBlock(block) {
  const element = document.createElement("div");
  element.className = "note-block";
  element.tabIndex = 0;
  element.append(renderMarkdown(block.html));
  if (!element.textContent.trim() && !element.children.length) element.textContent = "Edit Markdown";
  function editBlock() {
    editing = { start: block.start, end: block.end, separator: "" };
    renderPreview(true);
  }
  element.addEventListener("click", event => {
    if (!event.target.closest("a[href]")) editBlock();
  });
  element.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target === element) {
      event.preventDefault();
      editBlock();
    }
  });
  return element;
}

function resizeBlock(input) {
  input.style.height = "auto";
  input.style.height = (input.scrollHeight + 2) + "px";
}

function editableBlock(range) {
  const input = document.createElement("textarea");
  input.className = "note-block-input";
  input.rows = 1;
  input.setAttribute("aria-label", "Edit Markdown block");
  input.placeholder = "Write Markdown…";
  input.value = draft.slice(range.start + (range.inserted ? range.separator.length : 0), range.end);
  input.addEventListener("input", event => {
    const value = input.value;
    draft = draft.slice(0, range.start) + range.separator + value + draft.slice(range.end);
    range.end = range.start + range.separator.length + value.length;
    range.inserted = true;
    queueDraft();
    resizeBlock(input);
    if (event.inputType === "insertLineBreak" && !event.isComposing && input.selectionStart === value.length &&
        value.endsWith("\n\n") && value.trim() && !markdown.lexer(value).some(token => token.type === "code")) {
      editing = { start: range.end, end: range.end, separator: "" };
      renderPreview(true);
    }
  });
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") {
      event.preventDefault();
      const position = range.start;
      editing = null;
      renderPreview();
      const blocks = [...preview.querySelectorAll(".note-block")];
      (blocks.find(block => Number(block.dataset.start) === position) ?? append).focus();
    }
  });
  return input;
}

function renderPreview(focus = false) {
  if (showSource) return;
  const blocks = markdownBlocks();
  if (!editing && !blocks.length) editing = { start: draft.length, end: draft.length, separator: "" };
  const rendered = [];
  let activeInput = null;
  for (const block of blocks) {
    if (editing && !activeInput && editing.start <= block.start) {
      activeInput = editableBlock(editing);
      rendered.push(activeInput);
      if (editing.start === block.start && editing.end === block.end) continue;
    }
    const element = renderedBlock(block);
    element.dataset.start = block.start;
    rendered.push(element);
  }
  if (editing && !activeInput) {
    activeInput = editableBlock(editing);
    rendered.push(activeInput);
  }
  preview.replaceChildren(...rendered);
  if (!activeInput) return;
  resizeBlock(activeInput);
  if (focus) {
    activeInput.focus();
    activeInput.setSelectionRange(activeInput.value.length, activeInput.value.length);
  }
}

function openNote(id, focus = false) {
  activeId = id;
  draft = (notes.get(id)?.markdown ?? "").replace(/\r\n?/g, "\n");
  editor.value = draft;
  editing = null;
  status.textContent = storage ? "" : "Browser storage is unavailable. Download your notes to keep them.";
  renderList();
  renderPreview(focus);
  if (focus && showSource) editor.focus();
}

function downloadMarkdown(filename, markdown) {
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function browserNotes() {
  const saved = new Map();
  if (!storage) return saved;
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const note = readNote(storage.getItem(key));
    if (note) saved.set(key.slice(prefix.length), note);
  }
  return saved;
}

function showNotes(next, useCloud) {
  const changedMode = cloudMode !== useCloud;
  cloudMode = useCloud;
  const activeChanged = activeId && notes.get(activeId)?.markdown !== next.get(activeId)?.markdown;
  const hadNotes = notes.size > 0;
  notes.clear();
  for (const [id, note] of next) notes.set(id, note);
  if (changedMode || activeChanged || (!hadNotes && next.size > 0 && !draft)) {
    openNote(notes.has(activeId) && !changedMode ? activeId : (recentNotes()[0]?.[0] ?? null));
  } else {
    renderList();
  }
}

const cacheKey = id => "alex-os.quick-notes.cache." + id;
window.alexOsNotes = {
  browserNotes,
  snapshot() {
    persistDraft();
    return new Map(notes);
  },
  onChange(handler) { onChange = handler; },
  useBrowserNotes() { showNotes(browserNotes(), false); },
  useCloudNotes(next) { showNotes(next, true); },
  readCache(id) {
    try { return JSON.parse(storage?.getItem(cacheKey(id))); } catch { return null; }
  },
  writeCache(id, cache) {
    try {
      storage?.setItem(cacheKey(id), JSON.stringify(cache));
      return Boolean(storage);
    } catch { return false; }
  },
  clearCache(id) { storage?.removeItem(cacheKey(id)); },
  finishImport(imported) {
    for (const [id, note] of imported) {
      if (readNote(storage?.getItem(prefix + id))?.markdown === note.markdown) {
        storage.removeItem(prefix + id);
      }
    }
  },
};

try {
  storage = window.localStorage;
  for (const [id, note] of browserNotes()) notes.set(id, note);
} catch {
  storage = null;
}

openNote(recentNotes()[0]?.[0] ?? null);

document.querySelector("#new-note").addEventListener("click", () => {
  persistDraft();
  openNote(null, true);
});
window.addEventListener("pagehide", persistDraft);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) persistDraft();
});

append.addEventListener("click", () => {
  const trailingLines = draft.match(/\n*$/)[0].length;
  const separator = draft.length ? "\n".repeat(Math.max(0, 2 - trailingLines)) : "";
  editing = { start: draft.length, end: draft.length, separator };
  renderPreview(true);
});

preview.addEventListener("focusout", () => {
  requestAnimationFrame(() => {
    if (!editing || !draft.trim() || preview.contains(document.activeElement)) return;
    editing = null;
    renderPreview();
  });
});

sourceMode.addEventListener("click", () => {
  showSource = !showSource;
  sourceMode.setAttribute("aria-pressed", String(showSource));
  editor.hidden = !showSource;
  preview.hidden = showSource;
  append.hidden = showSource;
  editing = null;
  if (showSource) {
    editor.value = draft;
    editor.focus();
  } else {
    renderPreview();
  }
});

editor.addEventListener("input", () => {
  draft = editor.value;
  queueDraft();
});

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(draft);
    status.textContent = "Markdown copied.";
  } catch {
    if (!showSource) sourceMode.click();
    editor.focus();
    editor.select();
    status.textContent = "Markdown selected. Use your device's Copy command.";
  }
});

download.addEventListener("click", () => {
  const name = title(draft).toLowerCase().replace(/[\s<>:"/\\|?*]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "").slice(0, 70);
  downloadMarkdown("note-" + (name || "untitled") + ".md", draft);
});

downloadAll.addEventListener("click", () => {
  persistDraft();
  const markdown = recentNotes().map(([, note]) => note.markdown).join("\n\n---\n\n");
  downloadMarkdown("alex-os-notes.md", markdown);
});

remove.addEventListener("click", () => {
  if (!activeId || !window.confirm("Delete this note?")) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  try {
    if (!cloudMode) storage?.removeItem(prefix + activeId);
  } catch {
    status.textContent = "The browser could not delete this note.";
    return;
  }
  notes.delete(activeId);
  if (cloudMode) onChange();
  openNote(recentNotes()[0]?.[0] ?? null, true);
  status.textContent = "Note deleted.";
});

document.querySelector("#import-note").addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async () => {
  persistDraft();
  let latest = null;
  let saved = true;
  let failed = false;
  for (const file of importFile.files) {
    try {
      const markdown = await file.text();
      latest = createId();
      saved = saveNote(latest, markdown) && saved;
    } catch {
      failed = true;
    }
  }
  if (latest) {
    openNote(latest);
    status.textContent = saved ? "Markdown imported." : "Markdown imported for this session. Download it to keep it.";
  }
  if (failed) status.textContent = (latest ? status.textContent + " " : "") + "Some Markdown could not be read.";
  importFile.value = "";
});

window.addEventListener("storage", event => {
  if (cloudMode || !event.key?.startsWith(prefix)) return;
  persistDraft();
  const id = event.key.slice(prefix.length);
  const note = readNote(event.newValue);
  if (note) notes.set(id, note);
  else notes.delete(id);

  if (id === activeId) openNote(note ? id : null);
  else renderList();
});
