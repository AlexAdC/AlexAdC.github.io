const prefix = "alex-os.quick-notes.v1.";
const notes = new Map();
const editor = document.querySelector("#markdown");
const noteList = document.querySelector("#note-list");
const empty = document.querySelector("#no-notes");
const status = document.querySelector("#note-status");
const copy = document.querySelector("#copy-note");
const download = document.querySelector("#download-note");
const downloadAll = document.querySelector("#download-all");
const remove = document.querySelector("#delete-note");
const importFile = document.querySelector("#import-files");

let activeId = null;
let storage;

function readNote(value) {
  try {
    const note = JSON.parse(value);
    if (note && typeof note.markdown === "string" && Number.isFinite(note.updatedAt)) {
      return note;
    }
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
    button.addEventListener("click", () => openNote(id, true));
    item.append(button);
    return item;
  });
  noteList.replaceChildren(...buttons);
  empty.hidden = notes.size > 0;
  copy.disabled = editor.value.length === 0;
  download.disabled = editor.value.length === 0;
  downloadAll.disabled = notes.size === 0;
  remove.disabled = !activeId;
}

function saveNote(id, markdown) {
  const note = { markdown, updatedAt: Date.now() };
  notes.set(id, note);
  try {
    if (!storage) return false;
    storage.setItem(prefix + id, JSON.stringify(note));
    return true;
  } catch {
    return false;
  }
}

function openNote(id, focus = false) {
  activeId = id;
  editor.value = notes.get(id)?.markdown ?? "";
  status.textContent = storage ? "" : "Browser storage is unavailable. Download your notes to keep them.";
  renderList();
  if (focus) editor.focus();
}

function createId() {
  return globalThis.crypto?.randomUUID?.() ??
    Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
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

try {
  storage = window.localStorage;
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix)) continue;
    const note = readNote(storage.getItem(key));
    if (note) notes.set(key.slice(prefix.length), note);
  }
} catch {
  storage = null;
}

openNote(recentNotes()[0]?.[0] ?? null);

document.querySelector("#new-note").addEventListener("click", () => openNote(null, true));

editor.addEventListener("input", () => {
  if (!activeId && editor.value.length === 0) return;
  activeId ??= createId();
  const saved = saveNote(activeId, editor.value);
  status.textContent = saved ? "Saved on this device." : "Download this note to keep it. The browser could not save it.";
  renderList();
});

copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(editor.value);
    status.textContent = "Markdown copied.";
  } catch {
    editor.focus();
    editor.select();
    status.textContent = "Markdown selected. Use your device’s Copy command.";
  }
});

download.addEventListener("click", () => {
  const name = title(editor.value).toLowerCase().replace(/[\s<>:"/\\|?*]+/g, "-")
    .replace(/^[.-]+|[.-]+$/g, "").slice(0, 70);
  downloadMarkdown("note-" + (name || "untitled") + ".md", editor.value);
});

downloadAll.addEventListener("click", () => {
  const markdown = recentNotes().map(([, note]) => note.markdown).join("\n\n---\n\n");
  downloadMarkdown("alex-os-notes.md", markdown);
});

remove.addEventListener("click", () => {
  if (!activeId || !window.confirm("Delete this note?")) return;
  try {
    storage?.removeItem(prefix + activeId);
  } catch {
    status.textContent = "The browser could not delete this note.";
    return;
  }
  notes.delete(activeId);
  openNote(recentNotes()[0]?.[0] ?? null, true);
  status.textContent = "Note deleted.";
});

document.querySelector("#import-note").addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async () => {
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
    openNote(latest, true);
    status.textContent = saved ? "Markdown imported." : "Markdown imported for this session. Download it to keep it.";
  }
  if (failed) status.textContent = (latest ? status.textContent + " " : "") + "Some Markdown could not be read.";
  importFile.value = "";
});

window.addEventListener("storage", event => {
  if (!event.key?.startsWith(prefix)) return;
  const id = event.key.slice(prefix.length);
  const note = readNote(event.newValue);
  if (note) notes.set(id, note);
  else notes.delete(id);

  if (id === activeId) openNote(note ? id : null);
  else renderList();
});
