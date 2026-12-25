import { cloudConfig, connectAlexOs } from "../../assets/quick-notes-cloud-config.mjs";

const metadataKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imtwc3dxbHlkem12dGhsZnRhYXl5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwOTM3NzAsImV4cCI6MjExMjY2OTc3MH0.Szr_uFpTB9Az-pmBMPTEp3yuNvOMcjrITniB-g1C8To";
const browserKey = "alex-os.shelf.browser-v1";
const typeNames = { book: "Book", film: "Film", series: "Series" };
const statusNames = { library: "Library", watchlist: "Watchlist", diary: "Diary", in_progress: "In progress" };
const editable = ["kind","title","creator","release_year","length_minutes","pages","genres","description",
  "cover_url","source_url","source_key","status","completed_on","rating","note"];
const pageSize = 72;
const $ = id => document.getElementById(id);
const form = $("edit");
const field = name => form.elements.namedItem(name);
let client, owner = null, loadVersion = 0, lookupRequest, entries = [], current, fresh;
let view = "library", kind = "", shown = pageSize, storageReady = false, writeBusy = false;
let deleteId = null;

function announce(id, message) {
  const box = $(id);
  box.hidden = !message;
  box.textContent = message || "";
}
function element(tag, klass, value) {
  const node = document.createElement(tag);
  if (klass) node.className = klass;
  if (value) node.textContent = value;
  return node;
}
function safeURL(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function browserEntries() {
  try {
    const rows = JSON.parse(localStorage.getItem(browserKey) || "[]");
    return Array.isArray(rows) ? rows : [];
  } catch { return []; }
}
function entryCover(entry, lazy = true, onMissing) {
  const stand = element("span", "stand");
  const cover = element("span", "cover " + entry.kind);
  cover.append(element("i", "", entry.title));
  if (safeURL(entry.cover_url)) {
    const img = element("img");
    img.alt = "";
    img.loading = lazy ? "lazy" : "eager";
    img.referrerPolicy = "no-referrer";
    img.onerror = () => {
      img.remove();
      onMissing?.();
    };
    img.src = entry.cover_url;
    cover.append(img);
  }
  stand.append(cover);
  return stand;
}
function card(entry) {
  const button = element("button", "cell");
  button.type = "button";
  button.dataset.id = entry.id;
  button.append(entryCover(entry));
  const caption = element("span", "caption");
  caption.append(element("strong", "", entry.title));
  const info = [entry.creator, entry.release_year, entry.rating ? entry.rating + " ★" : ""].filter(Boolean).join(" · ");
  if (info) caption.append(element("small", "", info));
  button.append(caption);
  return button;
}
function orderDate(entry) {
  return entry.completed_on || entry.started_on || entry.imported_on || entry.created_at || "";
}
function fold(s) {
  return String(s ?? "").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase();
}
function render() {
  const sort = $("sort").value;
  const query = fold($("search").value).trim().split(/\s+/).filter(Boolean);
  const filtered = entries.filter(entry => {
    if (kind && entry.kind !== kind || view !== "library" && entry.status !== view) return false;
    const searchable = fold([entry.title, entry.creator, entry.release_year, ...(entry.genres || [])].join(" "));
    return query.every(word => searchable.includes(word));
  });
  const titleOrder = (a,b) => a.title.localeCompare(b.title);
  filtered.sort((a,b) => sort === "title" ? titleOrder(a,b)
    : sort === "rating" ? (b.rating || 0) - (a.rating || 0) || titleOrder(a,b)
    : orderDate(b).localeCompare(orderDate(a)) || titleOrder(a,b));
  const root = $("items");
  root.replaceChildren();
  const shelf = element("div", "shelf");
  let previous = null;
  const groupFor = entry => view === "diary" && sort === "recent"
    ? (entry.completed_on ? entry.completed_on.slice(0,4) : "Undated") : "";
  const counts = new Map();
  for (const entry of filtered) counts.set(groupFor(entry), (counts.get(groupFor(entry)) || 0) + 1);
  // A dated diary shows each year together, followed by entries with no viewing/reading date.
  if (view === "diary" && sort === "recent") {
    filtered.sort((a,b) => (b.completed_on || "").localeCompare(a.completed_on || ""));
  }
  for (const entry of filtered.slice(0, shown)) {
    const group = groupFor(entry);
    if (group && group !== previous) {
      const divider = element("h2", "divider stand");
      const folder = element("span","folder",group);
      folder.append(element("small","",String(counts.get(group))));
      divider.append(folder);
      shelf.append(divider);
      previous = group;
    }
    shelf.append(card(entry));
  }
  if (filtered.length) root.append(shelf);
  $("more").hidden = filtered.length <= shown;
  $("empty").hidden = !storageReady || filtered.length > 0;
  $("empty-title").textContent = entries.length ? "No matching entries" : "Your shelf is empty";
  $("empty-text").textContent = entries.length ? "Change your filters or search." : "Paste a book or film link to find its cover and details.";
  $("empty-add").hidden = entries.length > 0;
  document.documentElement.dataset.kind = kind;
  for (const b of document.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
}
function resetView() { shown = pageSize; render(); }
function setView(value) { view = value; resetView(); }
async function useAccount(nextOwner) {
  if (storageReady && nextOwner === owner) return;
  const version = ++loadVersion;
  if (owner !== nextOwner) {
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    entries = [];
  }
  owner = nextOwner;
  storageReady = false;
  $("signin").hidden = !!owner;
  $("exports").hidden = !owner;
  $("account").textContent = owner ? "Loading your private shelf…" : "Browser shelf";
  announce("notice", "");
  render();
  if (!owner) {
    entries = browserEntries();
  } else {
    const rows = [];
    const size = 250;
    for (let offset = 0; ; offset += size) {
      const { data, error } = await client.from("shelf_entries").select("*").order("id").range(offset, offset + size - 1);
      if (version !== loadVersion) return;
      if (error) {
        $("account").textContent = "Private shelf unavailable";
        announce("notice","Your Shelf couldn’t be loaded. Reload to try again.");
        return;
      }
      rows.push(...data);
      if (data.length < size) break;
    }
    entries = rows;
    $("account").textContent = "Private Supabase shelf";
  }
  storageReady = true;
  resetView();
}
function busy(formElement, value) {
  for (const button of formElement.querySelectorAll("button")) button.disabled = value;
}
function showLookup() {
  announce("lookup-status","");
  $("lookup").reset();
  if (!$("add-dialog").open) $("add-dialog").showModal();
}
async function resolveLink(url, signal) {
  const response = await fetch(cloudConfig.url + "/functions/v1/shelf-metadata", {
    method: "POST",
    headers: { apikey: metadataKey, Authorization: "Bearer " + metadataKey, "Content-Type":"application/json" },
    body: JSON.stringify({ url }), signal,
  });
  let data;
  try { data = await response.json(); } catch { throw Error("The catalog didn’t respond. Try again."); }
  if (!response.ok || !data.title) throw Error(data.error || "The catalog didn’t respond. Try again.");
  return data;
}
function showDetails(entry, isNew, alreadySaved = false) {
  current = { ...entry };
  fresh = isNew;
  deleteId = null;
  $("delete").textContent = "Delete";
  $("delete").hidden = isNew;
  $("enrich").hidden = isNew || !safeURL(entry.source_url) || !!entry.cover_url && !!entry.creator && !!entry.description;
  $("edit-title").textContent = isNew ? "Review and save" : "Shelf entry";
  for (const name of ["title","creator","release_year","kind","rating","status","completed_on","note"]) field(name).value = entry[name] ?? "";
  field("length").value = (entry.kind === "book" ? entry.pages : entry.length_minutes) ?? "";
  announce("edit-status", alreadySaved ? "This title is already on your shelf." : "");
  updateDetails();
  if (!$("edit-dialog").open) $("edit-dialog").showModal();
}
function updateLabels() {
  const kind = field("kind").value;
  $("credit-label").textContent = kind === "book" ? "Author" : kind === "film" ? "Director" : "Creator";
  $("length-label").textContent = kind === "book" ? "Pages" : "Runtime (min)";
  field("length").max = kind === "book" ? "100000" : "10000";
}
function updateDetails() {
  updateLabels();
  const previewEntry = current;
  $("preview").replaceChildren(entryCover({ ...current, title: field("title").value, kind:field("kind").value }, false, () => {
    if (current === previewEntry && !fresh && safeURL(current.source_url)) $("enrich").hidden = false;
  }));
  const src = safeURL(current.source_url);
  $("source").hidden = !src;
  if (src) $("source").href = src;
  else $("source").removeAttribute("href");
  const genres = current.genres?.join(" · ") || "";
  $("genres").textContent = genres;
  $("genres").hidden = !genres;
  $("summary").hidden = !current.description;
  $("description").textContent = current.description || "";
  const historic = current.historical || {};
  const catalog = $("catalog");
  const catalogURL = safeURL(historic.catalog_url);
  catalog.hidden = !catalogURL;
  if (catalogURL) {
    catalog.href = catalogURL;
    catalog.textContent = historic.catalog_provider || "Catalog";
  } else catalog.removeAttribute("href");
  const history = [historic.publisher, historic.collection, historic.rewatch ? "Rewatch" : "", historic.liked ? "Liked" : "",
    historic.tags, current.started_on ? "Started " + current.started_on : "", current.imported_on ? "Logged " + current.imported_on : ""].filter(Boolean);
  $("history").hidden = !history.length;
  $("history").textContent = history.join(" · ");
  $("review").hidden = !historic.review;
  $("review-text").textContent = historic.review || "";
}
async function lookup(event) {
  event.preventDefault();
  lookupRequest?.abort();
  const request = new AbortController();
  lookupRequest = request;
  const input = $("url").value.trim();
  busy($("lookup"), true);
  announce("lookup-status","Finding cover and details…");
  try {
    const data = await resolveLink(input, request.signal);
    if (request.signal.aborted) return;
    const known = entries.find(e => e.source_key === data.source_key || e.source_url === data.source_url);
    $("add-dialog").close();
    showDetails(known ?? { ...data, status:"watchlist", note:"", completed_on:null }, !known, !!known);
  } catch (error) {
    if (!request.signal.aborted) announce("lookup-status", error.message);
  } finally { if (lookupRequest === request) busy($("lookup"), false); }
}
async function save(event) {
  event.preventDefault();
  if (writeBusy || !storageReady) {
    announce("edit-status", "Wait for Shelf to finish loading, then try again.");
    return;
  }
  const scope = loadVersion;
  const next = Object.fromEntries(editable.map(k => [k, current[k] ?? null]));
  for (const name of ["kind","title","creator","status","note"]) next[name] = field(name).value.trim();
  for (const name of ["release_year","rating"]) next[name] = field(name).value === "" ? null : Number(field(name).value);
  next.pages = next.kind === "book" && field("length").value ? Number(field("length").value) : null;
  next.length_minutes = next.kind !== "book" && field("length").value ? Number(field("length").value) : null;
  next.completed_on = field("completed_on").value || null;
  if (next.completed_on && next.status !== "diary") {
    announce("edit-status", "Choose Finished to record a completion date.");
    return;
  }
  if (!next.title) { field("title").focus(); return; }
  writeBusy = true;
  busy(form, true);
  try {
    let saved;
    if (owner) {
      const table = client.from("shelf_entries");
      const operation = fresh ? table.insert(next) : table.update(next).eq("id", current.id);
      const { data, error } = await operation.select("*").single();
      if (error) throw Error(error.code === "23505" ? "This source is already on your shelf." : "Shelf couldn’t save. Try again.");
      saved = data;
      if (scope !== loadVersion) return;
      entries = [...entries.filter(e => e.id !== saved.id), saved];
    } else {
      const existing = browserEntries();
      const duplicate = existing.find(e => e.source_key === next.source_key && e.id !== current.id);
      if (duplicate) throw Error("This source is already on your shelf.");
      saved = { ...current, ...next, id:current.id || crypto.randomUUID(), created_at:current.created_at || new Date().toISOString() };
      const rows = [...existing.filter(e => e.id !== saved.id), saved];
      localStorage.setItem(browserKey, JSON.stringify(rows));
      entries = rows;
    }
    $("edit-dialog").close();
    if (kind && kind !== saved.kind) kind = "";
    $("search").value = "";
    setView(statusNames[saved.status] && ["diary","watchlist"].includes(saved.status) ? saved.status : "library");
    announce("notice", saved.title + " saved.");
  } catch (error) {
    announce("edit-status",error.message || "Shelf couldn’t save.");
  } finally { writeBusy = false; busy(form, false); }
}
async function remove() {
  if (writeBusy || !storageReady || !current?.id) return;
  if (deleteId !== current.id) {
    deleteId = current.id;
    $("delete").textContent = "Confirm delete";
    return;
  }
  writeBusy = true;
  busy(form,true);
  const id = current.id;
  const scope = loadVersion;
  try {
    if (owner) {
      const { error } = await client.from("shelf_entries").delete().eq("id",id).select("id").single();
      if (error) throw Error("Shelf couldn’t delete this entry.");
      if (scope !== loadVersion) return;
      entries = entries.filter(row => row.id !== id);
    } else {
      entries = browserEntries().filter(row => row.id !== id);
      localStorage.setItem(browserKey,JSON.stringify(entries));
    }
    $("edit-dialog").close();
    render();
    announce("notice","Entry deleted.");
  } catch (error) {
    announce("edit-status",error.message || "Shelf couldn’t delete.");
  } finally { writeBusy = false; busy(form,false); }
}
async function enrich() {
  if (writeBusy || !current?.source_url) return;
  const entry = current;
  writeBusy = true;
  busy(form,true);
  announce("edit-status","Finding cover and details…");
  try {
    const data = await resolveLink(entry.source_url);
    if (current !== entry || !$("edit-dialog").open) return;
    if (data.kind !== entry.kind) throw Error("The linked catalog returned a different media type.");
    for (const key of ["cover_url","description","genres"]) {
      if (data[key]?.length) current[key] = data[key];
    }
    for (const name of ["creator","release_year"]) if (!field(name).value && data[name]) field(name).value = data[name];
    const length = data.kind === "book" ? data.pages : data.length_minutes;
    if (!field("length").value && length) field("length").value = length;
    updateDetails();
    $("enrich").hidden = true;
    announce("edit-status","Catalog details loaded. Save to keep them.");
  } catch (error) { announce("edit-status",error.message); }
  finally { writeBusy = false; busy(form,false); }
}
async function download(button) {
  if (!owner) return;
  button.disabled = true;
  announce("export-status","Preparing download…");
  try {
    const name = button.dataset.export;
    const { data,error } = await client.from("shelf_history_exports").select("contents").eq("file_name",name).order("part");
    if (error || !data?.length) throw Error("This export is unavailable.");
    const parts = data.map(row => Uint8Array.from(atob(row.contents), c => c.charCodeAt(0)));
    const blob = new Blob(parts, { type: name.endsWith(".zip") ? "application/zip" : "text/csv" });
    const direct = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = direct;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(direct), 1000);
    announce("export-status","");
  } catch (error) { announce("export-status",error.message); }
  finally { button.disabled = false; }
}

for (let n = 0.5; n <= 5; n += 0.5) field("rating").add(new Option(String(n) + " of 5",String(n)));
$("add").onclick = $("empty-add").onclick = showLookup;
$("more").onclick = () => { shown += pageSize; render(); };
$("sort").onchange = $("search").oninput = resetView;
$("lookup").onsubmit = lookup;
$("add-dialog").addEventListener("close", () => lookupRequest?.abort());
$("edit-dialog").addEventListener("close", () => { current = null; });
$("items").onclick = event => {
  const id = event.target.closest("[data-id]")?.dataset.id;
  const entry = entries.find(row => row.id === id);
  if (entry) showDetails(entry,false);
};
form.onsubmit = save;
field("kind").onchange = () => {
  field("length").value = "";
  updateDetails();
};
field("title").onchange = updateDetails;
$("delete").onclick = remove;
$("enrich").onclick = enrich;
$("exports").onclick = () => $("exports-dialog").showModal();
document.addEventListener("click", event => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.hasAttribute("data-close")) button.closest("dialog").close();
  if ("kind" in button.dataset) { kind = button.dataset.kind; resetView(); }
  if ("view" in button.dataset) setView(button.dataset.view);
  if ("export" in button.dataset) download(button);
});
document.addEventListener("paste", event => {
  if (event.target.closest?.("input,textarea,[contenteditable]") || document.querySelector("dialog[open]")) return;
  const text = event.clipboardData?.getData("text")?.trim();
  if (!/^https?:\/\/\S+$/i.test(text ?? "")) return;
  event.preventDefault();
  showLookup();
  $("url").value = text;
  $("lookup").requestSubmit();
});
try {
  client = await connectAlexOs();
  const { data } = await client.auth.getSession();
  useAccount(data.session?.user?.id ?? null);
  client.auth.onAuthStateChange((_event, session) => {
    setTimeout(() => useAccount(session?.user?.id ?? null),0);
  });
} catch {
  useAccount(null);
}
