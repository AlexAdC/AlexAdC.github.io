const prefix = "alex-os.quick-notes.v1.";
const editor = document.querySelector("#markdown");
const preview = document.querySelector("#note-preview");
const noteList = document.querySelector("#note-list");
const noteSearch = document.querySelector("#note-search");
const empty = document.querySelector("#no-notes");
const status = document.querySelector("#note-status");
const count = document.querySelector("#note-count");
const copy = document.querySelector("#copy-note");
const download = document.querySelector("#download-note");
const downloadAll = document.querySelector("#download-all");
const remove = document.querySelector("#delete-note");
const importFile = document.querySelector("#import-files");
const workspace = document.querySelector(".notes-workspace");
const drawer = document.querySelector("#note-sidebar");
const notesToggle = document.querySelector("#notes-toggle");
const writingArea = document.querySelector("#writing-area");
const formatBar = document.querySelector("#note-format");
const extraFormat = document.querySelector("#extra-format");
const viewButtons = [...document.querySelectorAll(".note-view button")];
const menu = document.querySelector("#note-menu");
const findForm = document.querySelector("#note-find");
const findText = document.querySelector("#find-text");
const findResult = document.querySelector("#find-result");
const markdown = new marked.Marked({
  gfm: true,
  breaks: true,
  renderer: {
    em(token) {
      const singleAsterisk = token.raw.startsWith("*") && !token.raw.startsWith("***");
      const tag = singleAsterisk ? "strong" : "em";
      return "<" + tag + ">" + this.parser.parseInline(token.tokens) + "</" + tag + ">";
    },
    html({ text }) {
      return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    },
  },
});

const notes = new Map();
let activeId = null;
let draft = "";
let view = "write";
let storage;
let autosaveTimer = null;
let previewFrame = null;
let cloudMode = false;
let onChange = () => {};

function readNote(value) {
  try {
    const note = JSON.parse(value);
    if (note && typeof note.markdown === "string" && Number.isFinite(note.updatedAt)) return note;
  } catch {
    // Keep reading other notes if one record is damaged.
  }
  return null;
}

function title(text) {
  const firstLine = text.split("\n").find(line => line.trim());
  return firstLine?.trim().replace(/^#{1,6}\s+/, "").slice(0, 100) || "Untitled note";
}

function recentNotes() {
  return [...notes.entries()].sort((a, b) => b[1].updatedAt - a[1].updatedAt);
}

function renderList() {
  const query = noteSearch.value.trim().toLocaleLowerCase();
  const matches = recentNotes().filter(([, note]) => note.markdown.toLocaleLowerCase().includes(query));
  const items = matches.map(([id, note]) => {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = title(note.markdown);
    if (id === activeId) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => {
      persistDraft();
      openNote(id);
      if (matchMedia("(max-width: 680px)").matches) {
        setDrawer(false);
        notesToggle.focus();
      } else {
        noteList.querySelector('[aria-current="true"]')?.focus();
      }
    });
    item.append(button);
    return item;
  });
  noteList.replaceChildren(...items);
  empty.hidden = matches.length > 0;
  empty.textContent = query ? "No matching notes." : "No notes yet.";
  downloadAll.disabled = !notes.size;
}

function renderEditorStatus() {
  const words = draft.match(/[\p{L}\p{N}]+(?:['’_-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
  count.textContent = words + (words === 1 ? " word" : " words");
  copy.disabled = download.disabled = draft.length === 0;
  remove.disabled = !activeId;
}

function renderPreview() {
  previewFrame = null;
  if (view === "write") return;
  const content = document.createElement("template");
  content.innerHTML = draft.trim() ? markdown.parse(draft) : "<p>Start writing to see a preview.</p>";
  for (const element of content.content.querySelectorAll("a[href], img[src]")) {
    const image = element.tagName === "IMG";
    const attribute = image ? "src" : "href";
    const raw = element.getAttribute(attribute);
    let url;
    try { url = new URL(raw, document.baseURI); } catch { /* Invalid destination. */ }
    const protocols = image ? ["https:", "http:"] : ["https:", "http:", "mailto:"];
    if (!url || !protocols.includes(url.protocol)) {
      element.removeAttribute(attribute);
    } else if (image) {
      element.loading = "lazy";
      element.referrerPolicy = "no-referrer";
    } else if (!raw.startsWith("#")) {
      element.target = "_blank";
      element.rel = "noopener noreferrer";
    }
  }
  preview.replaceChildren(content.content);
}

function setView(next, moveFocus = false) {
  view = next;
  writingArea.dataset.view = view;
  editor.hidden = formatBar.hidden = extraFormat.hidden = view === "preview";
  preview.hidden = view === "write";
  if (view === "preview") findForm.hidden = true;
  for (const button of viewButtons) button.setAttribute("aria-pressed", String(button.dataset.view === view));
  renderPreview();
  if (moveFocus) (view === "preview" ? preview : editor).focus();
}

function setDrawer(open, focus = false) {
  drawer.hidden = !open;
  workspace.dataset.notesOpen = String(open);
  notesToggle.setAttribute("aria-expanded", String(open));
  if (open && focus) noteSearch.focus();
}

function saveNote(id, text) {
  if (notes.get(id)?.markdown === text) return true;
  const note = { markdown: text, updatedAt: Date.now() };
  notes.set(id, note);
  if (cloudMode) {
    onChange();
    return true;
  }
  try {
    storage?.setItem(prefix + id, JSON.stringify(note));
    return Boolean(storage);
  } catch {
    return false;
  }
}

function persistDraft() {
  if (autosaveTimer === null) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
  if (!activeId && !draft.length) {
    status.textContent = "Autosave on";
    return;
  }
  activeId ??= createId();
  status.textContent = saveNote(activeId, draft)
    ? "Saved"
    : "Browser storage is unavailable. Download this note to keep it.";
  renderList();
  renderEditorStatus();
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
}

function openNote(id, focus = false) {
  activeId = id;
  draft = (notes.get(id)?.markdown ?? "").replace(/\r\n?/g, "\n");
  editor.value = draft;
  editor.scrollTop = preview.scrollTop = 0;
  status.textContent = "Autosave on";
  if (!findForm.hidden) findResult.textContent = "";
  renderList();
  renderEditorStatus();
  if (focus) setView(view === "preview" ? "write" : view, true);
  else renderPreview();
}

function downloadMarkdown(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function browserNotes() {
  if (!cloudMode) persistDraft();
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
      if (readNote(storage?.getItem(prefix + id))?.markdown === note.markdown) storage.removeItem(prefix + id);
    }
  },
};

function findInNote(direction) {
  const text = findText.value;
  if (!text) {
    findResult.textContent = "";
    return;
  }
  const pattern = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  const origin = direction > 0 ? editor.selectionEnd : editor.selectionStart;
  let total = 0;
  let first;
  let last;
  let target;
  for (const match of editor.value.matchAll(pattern)) {
    const entry = { index: match.index, length: match[0].length, ordinal: ++total };
    first ??= entry;
    last = entry;
    if (direction > 0 && !target && entry.index >= origin) target = entry;
    if (direction < 0 && entry.index < origin) target = entry;
  }
  target ??= direction > 0 ? first : last;
  if (!target) {
    findResult.textContent = "No matches";
    return;
  }
  editor.focus();
  editor.setSelectionRange(target.index, target.index + target.length);
  const priorLines = editor.value.slice(0, target.index).split("\n").length - 1;
  editor.scrollTop = Math.max(0, priorLines * parseFloat(getComputedStyle(editor).lineHeight) - editor.clientHeight / 3);
  findResult.textContent = target.ordinal + " of " + total;
}

function showFind() {
  menu.open = false;
  if (view === "preview") setView("write");
  findForm.hidden = false;
  findText.focus();
  findText.select();
}

function openNotesHash() {
  if (location.hash === "#saved-notes") setDrawer(true);
}

try {
  storage = window.localStorage;
  for (const [id, note] of browserNotes()) notes.set(id, note);
} catch {
  storage = null;
}

openNote(recentNotes()[0]?.[0] ?? null);
installQuickNotesFormatting(editor);
openNotesHash();
window.addEventListener("hashchange", openNotesHash);
window.addEventListener("pagehide", persistDraft);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) persistDraft();
});
window.addEventListener("storage", event => {
  if (cloudMode || !event.key?.startsWith(prefix)) return;
  const id = event.key.slice(prefix.length);
  if (id === activeId && autosaveTimer !== null) return;
  const note = readNote(event.newValue);
  if (note) notes.set(id, note);
  else notes.delete(id);
  if (id === activeId) openNote(note ? id : null);
  else renderList();
});

editor.addEventListener("input", () => {
  draft = editor.value;
  if (autosaveTimer === null) {
    status.textContent = "Saving…";
    autosaveTimer = setTimeout(persistDraft, 5000);
  }
  renderEditorStatus();
  if (view !== "write" && previewFrame === null) previewFrame = requestAnimationFrame(renderPreview);
});
editor.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
    event.preventDefault();
    showFind();
  }
});
notesToggle.addEventListener("click", () => setDrawer(drawer.hidden, drawer.hidden));
noteSearch.addEventListener("input", renderList);
document.querySelector("#new-note").addEventListener("click", () => {
  persistDraft();
  setDrawer(false);
  openNote(null, true);
});
for (const button of viewButtons) button.addEventListener("click", () => setView(button.dataset.view));
document.addEventListener("click", event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (menu.open) {
    menu.open = false;
    menu.querySelector("summary").focus();
  } else if (!findForm.hidden) {
    findForm.hidden = true;
    editor.focus();
  } else if (!drawer.hidden && drawer.contains(event.target)) {
    setDrawer(false);
    notesToggle.focus();
  }
});
document.querySelector("#find-note").addEventListener("click", showFind);
findForm.addEventListener("submit", event => {
  event.preventDefault();
  findInNote(1);
});
findText.addEventListener("input", () => { findResult.textContent = ""; });
document.querySelector("#find-previous").addEventListener("click", () => findInNote(-1));
document.querySelector("#find-close").addEventListener("click", () => {
  findForm.hidden = true;
  editor.focus();
});

copy.addEventListener("click", async () => {
  menu.open = false;
  try {
    await navigator.clipboard.writeText(draft);
    status.textContent = "Markdown copied.";
  } catch {
    if (view === "preview") setView("write");
    editor.focus();
    editor.select();
    status.textContent = "Markdown selected. Use your device’s Copy command.";
  }
});
download.addEventListener("click", () => {
  menu.open = false;
  const name = title(draft).toLowerCase().replace(/[\s<>:"/\\|?*]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "").slice(0, 70);
  downloadMarkdown("note-" + (name || "untitled") + ".md", draft);
});
downloadAll.addEventListener("click", () => {
  persistDraft();
  downloadMarkdown("alex-os-notes.md", recentNotes().map(([, note]) => note.markdown).join("\n\n---\n\n"));
});
remove.addEventListener("click", () => {
  menu.open = false;
  if (!activeId || !window.confirm("Delete this note?")) return;
  try {
    if (!cloudMode) storage?.removeItem(prefix + activeId);
  } catch {
    status.textContent = "The browser could not delete this note.";
    return;
  }
  clearTimeout(autosaveTimer);
  autosaveTimer = null;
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
      const text = await file.text();
      latest = createId();
      saved = saveNote(latest, text) && saved;
    } catch {
      failed = true;
    }
  }
  if (latest) {
    setDrawer(false);
    openNote(latest, true);
    status.textContent = saved ? "Markdown imported." : "Markdown imported for this session. Download it to keep it.";
  }
  if (failed) status.textContent = (latest ? status.textContent + " " : "") + "Some Markdown could not be read.";
  importFile.value = "";
});
