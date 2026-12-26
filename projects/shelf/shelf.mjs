import { cloudConfig, connectAlexOs } from "../../assets/quick-notes-cloud-config.mjs";
import { availableServices, fold, moods, names, nextCandidate, rankWatchlist, recommendation, serviceNames, streamingServices, times, watchGroups } from "./whats-next.mjs";
import { defaultListRole, listRoles, planJustWatch, readJustWatch } from "./justwatch.mjs";

const metadataKey = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imtwc3dxbHlkem12dGhsZnRhYXl5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTcwOTM3NzAsImV4cCI6MjExMjY2OTc3MH0.Szr_uFpTB9Az-pmBMPTEp3yuNvOMcjrITniB-g1C8To";
const browserKey = "alex-os.shelf.browser-v1";
const typeNames = { book: "Book", film: "Film", series: "Series" };
const statusNames = { library: "In library", watchlist: "Watchlist", diary: "Finished", in_progress: "In progress" };
const editable = ["kind","title","creator","release_year","length_minutes","pages","genres","description",
  "cover_url","source_url","source_key","status","completed_on","rating","note"];
const pageSize = 72;
const libraryEntry = entry => entry.status !== "watchlist";
const $ = id => document.getElementById(id);
const form = $("edit");
const field = name => form.elements.namedItem(name);
let client, owner = null, loadVersion = 0, lookupRequest, entries = [], current, fresh;
let view = "library", kind = "", shown = pageSize, storageReady = false, writeBusy = false;
let deleteId = null, coverRequest;
let myServices = [], serviceDraft = [], editedServices = [], nextPosition = 0;
let readingImport, importBatch, importRoles, importPage = 0, importing = false;
let editorPanel = "entry-notes", nextFiltersCollapsed = false;
const filterIds = ["filter-status", "filter-genre", "filter-year", "filter-rating", "filter-service", "filter-group"];
const nextServiceKey = () => "alex-os.shelf.services-v1." + (owner || "browser");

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
  const info = [entry.creator, entry.release_year, entry.rating ? entry.rating + " ★" : "",
    view === "library" && !$("filter-status").value ? statusNames[entry.status] : ""].filter(Boolean).join(" · ");
  if (info) caption.append(element("small", "", info));
  button.append(caption);
  return button;
}
function orderDate(entry) {
  return entry.completed_on || entry.started_on || entry.imported_on || entry.created_at || "";
}
function updateOptions(select, options, selected = select.value) {
  const serialized = JSON.stringify(options);
  if (select.dataset.options !== serialized) {
    select.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
    select.dataset.options = serialized;
  }
  select.value = options.some(([value]) => value === selected) ? selected : options[0][0];
}
function labelOptions(values) {
  return names(values).sort((a, b) => a.localeCompare(b)).map(name => [fold(name), name]);
}
function fillFilters(scope) {
  updateOptions($("filter-genre"), [["", "All genres"], ...labelOptions(scope.flatMap(entry => entry.genres || []))]);
  const years = [...new Set(scope.map(entry => entry.release_year).filter(Boolean))].sort((a, b) => b - a);
  updateOptions($("filter-year"), [["", "Any year"], ...years.map(year => [String(year), String(year)])]);
  const services = labelOptions(scope.flatMap(availableServices));
  const groups = labelOptions(scope.flatMap(watchGroups));
  updateOptions($("filter-service"), [["", "All services"], ...services]);
  updateOptions($("filter-group"), [["", "All groups"], ...groups]);
  $("filter-status-field").hidden = view === "watchlist";
  $("filter-service-field").hidden = !services.length;
  $("filter-group-field").hidden = !groups.length;
}
function clearFilters() {
  for (const id of filterIds) $(id).value = "";
  kind = "";
  $("search").value = "";
  $("sort").value = "recent";
}
function sortEntries(rows, sort, finishedOnly) {
  const titleOrder = (a, b) => a.title.localeCompare(b.title);
  const recent = (a, b) => orderDate(b).localeCompare(orderDate(a));
  const finished = (a, b) => (b.completed_on || "").localeCompare(a.completed_on || "");
  const added = (a, b) => (b.created_at || b.imported_on || "").localeCompare(a.created_at || a.imported_on || "");
  const methods = {
    recent: finishedOnly ? finished : recent,
    oldest: (a, b) => recent(b, a),
    finished,
    added,
    title: titleOrder,
    "title-desc": (a, b) => titleOrder(b, a),
    rating: (a, b) => (b.rating || 0) - (a.rating || 0),
    year: (a, b) => (b.release_year || 0) - (a.release_year || 0),
    "year-old": (a, b) => (a.release_year || Infinity) - (b.release_year || Infinity),
    creator: (a, b) => Number(!a.creator) - Number(!b.creator) || (a.creator || "").localeCompare(b.creator || ""),
  };
  return rows.sort((a, b) => methods[sort](a, b) || titleOrder(a, b));
}
function render() {
  const recommending = view === "next";
  const watching = view === "watchlist";
  document.documentElement.dataset.shelfView = view;
  $("add").hidden = recommending;
  $("add").textContent = watching ? "Import CSV" : "Add link";
  $("add").setAttribute("aria-label", watching ? "Import JustWatch CSV" : "Add link");
  document.querySelector(".filters").hidden = recommending;
  document.querySelector(".search").hidden = recommending;
  $("items").hidden = recommending;
  $("next").hidden = !recommending;
  $("result-count").hidden = recommending || !storageReady;
  document.documentElement.dataset.kind = recommending ? "" : kind;
  for (const b of document.querySelectorAll("[data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  for (const b of document.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed", String(b.dataset.view === view));
  if (recommending) {
    $("items").replaceChildren();
    $("more").hidden = $("empty").hidden = true;
    renderNext();
    return;
  }
  const visibleEntries = entries.filter(entry => watching ? !libraryEntry(entry) : libraryEntry(entry));
  const scope = visibleEntries.filter(entry => !kind || entry.kind === kind);
  fillFilters(scope);
  const status = view === "library" ? $("filter-status").value : "";
  const genre = $("filter-genre").value, year = $("filter-year").value, rating = $("filter-rating").value;
  const service = $("filter-service").value, group = $("filter-group").value, sort = $("sort").value;
  const query = fold($("search").value).split(/\s+/).filter(Boolean);
  const filtered = scope.filter(entry => {
    if (status && entry.status !== status || year && String(entry.release_year) !== year) return false;
    if (genre && !(entry.genres || []).some(name => fold(name) === genre)) return false;
    if (rating === "unrated" && entry.rating || rating === "liked" && !entry.historical?.liked
      || Number(rating) > 0 && (Number(entry.rating) || 0) < Number(rating)) return false;
    if (service && !availableServices(entry).some(name => fold(name) === service)) return false;
    if (group && !watchGroups(entry).some(name => fold(name) === group)) return false;
    const searchable = fold([entry.title, entry.creator, entry.release_year, ...(entry.genres || [])].join(" "));
    return query.every(word => searchable.includes(word));
  });
  const finishedOnly = status === "diary";
  sortEntries(filtered, sort, finishedOnly);
  const root = $("items");
  root.replaceChildren();
  const shelf = element("div", "shelf");
  let previous = null;
  const groupFor = entry => finishedOnly && ["recent", "finished"].includes(sort)
    ? (entry.completed_on ? entry.completed_on.slice(0, 4) : "Undated") : "";
  const counts = new Map();
  for (const entry of filtered) counts.set(groupFor(entry), (counts.get(groupFor(entry)) || 0) + 1);
  for (const entry of filtered.slice(0, shown)) {
    const group = groupFor(entry);
    if (group && group !== previous) {
      const divider = element("h2", "divider stand");
      const folder = element("span", "folder", group);
      folder.append(element("small", "", String(counts.get(group))));
      divider.append(folder);
      shelf.append(divider);
      previous = group;
    }
    shelf.append(card(entry));
  }
  if (filtered.length) root.append(shelf);
  $("result-count").textContent = filtered.length.toLocaleString() + (filtered.length === 1 ? " title" : " titles");
  $("more").hidden = filtered.length <= shown;
  $("empty").hidden = !storageReady || filtered.length > 0;
  const baseEmpty = visibleEntries.length === 0;
  $("empty-title").textContent = baseEmpty ? (watching ? "Your watchlist is empty" : "Your library is empty") : "No matching entries";
  $("empty-text").textContent = baseEmpty ? (watching ? "Import a JustWatch CSV to add titles." : "Paste a book, film or series link to log it.")
    : "Change your filters or search.";
  $("empty-add").hidden = !baseEmpty;
  $("empty-add").textContent = watching ? "Import JustWatch CSV" : "Add your first link";
  const activeFilters = filterIds.filter(id => $(id).value).length + Number(!!kind) + Number(sort !== "recent");
  const count = $("active-filters");
  count.hidden = !activeFilters;
  count.textContent = activeFilters ? " (" + activeFilters + ")" : "";
  $("clear-filters").hidden = !activeFilters && !query.length;
}
function resetView() { shown = pageSize; render(); }
function setView(value) {
  const changed = value !== view;
  if (changed && value === "next") nextPosition = 0;
  if (value === "watchlist") $("filter-status").value = "";
  view = value;
  resetView();
  if (changed) window.scrollTo(0, 0);
}
async function cloudRows(version) {
  const rows = [];
  const size = 250;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.from("shelf_entries").select("*").order("id").range(offset, offset + size - 1);
    if (version !== loadVersion) return null;
    if (error) throw Error("Your Shelf couldn’t be loaded. Reload to try again.");
    rows.push(...data);
    if (data.length < size) return rows;
  }
}
async function useAccount(nextOwner) {
  if (storageReady && nextOwner === owner) return;
  const version = ++loadVersion;
  if (owner !== nextOwner) {
    for (const dialog of document.querySelectorAll("dialog[open]")) dialog.close();
    readingImport = importBatch = null;
    announce("import-file-status", "");
    entries = [];
  }
  owner = nextOwner;
  nextPosition = 0;
  $("next-group").value = "";
  try { myServices = names(JSON.parse(localStorage.getItem(nextServiceKey()) || "[]")); }
  catch { myServices = []; }
  myServices = serviceNames(myServices);
  serviceDraft = [...myServices];
  renderServicePicker("next");
  $("next-only").checked = true;
  announce("next-service-status", "");
  storageReady = false;
  $("signin").hidden = !!owner;
  $("exports").hidden = !owner;
  $("account").textContent = owner ? "Loading your private shelf…" : "Browser shelf";
  announce("notice", "");
  render();
  if (!owner) {
    entries = browserEntries();
  } else {
    try {
      const rows = await cloudRows(version);
      if (!rows) return;
      entries = rows;
    } catch (error) {
      $("account").textContent = "Private shelf unavailable";
      announce("notice", error.message);
      if (view === "next") renderNext();
      return;
    }
    $("account").textContent = "Private Supabase shelf";
  }
  storageReady = true;
  renderServicePicker("next");
  resetView();
}
function renderServicePicker(which) {
  const values = which === "entry" ? editedServices : serviceDraft;
  const picker = $(which + "-service-pick");
  const selected = new Set(values.map(fold));
  const alternatives = serviceNames([...streamingServices, ...myServices, ...values, ...entries.flatMap(availableServices)])
    .filter(name => !selected.has(fold(name))).sort((a, b) => a.localeCompare(b));
  updateOptions(picker, [["", "Select a service…"], ...alternatives.map(name => [name, name])], "");
  const chips = $(which + "-service-chips");
  chips.replaceChildren(...values.map(name => {
    const chip = element("button", "", name);
    chip.type = "button";
    chip.dataset.removeService = name;
    chip.setAttribute("aria-label", "Remove " + name);
    const cross = element("span", "", "×");
    cross.setAttribute("aria-hidden", "true");
    chip.append(cross);
    return chip;
  }));
}
function changeService(which, name, remove) {
  if (!name) return;
  const values = which === "entry" ? editedServices : serviceDraft;
  const next = remove ? values.filter(value => fold(value) !== fold(name)) : serviceNames([...values, name]);
  if (which === "entry") editedServices = next;
  else {
    serviceDraft = next;
    announce("next-service-status", "");
  }
  renderServicePicker(which);
}
function optionChip(name, value, label, type, color, ink) {
  const option = element("label");
  const input = element("input");
  Object.assign(input, { name, value, type });
  const caption = element("span", "", label);
  if (color) {
    caption.style.setProperty("--mood", color);
    caption.style.setProperty("--mood-ink", ink);
  }
  option.append(input, caption);
  return option;
}
function nextButton(label, action, style = "outline") {
  const button = element("button", style, label);
  button.type = "button";
  button.dataset.nextAction = action;
  return button;
}
function nextEmpty(title, explanation) {
  const box = element("div", "next-empty");
  const heading = element("h2", "", title);
  heading.tabIndex = -1;
  box.append(heading);
  if (explanation) box.append(element("p", "hint", explanation));
  $("next-result").replaceChildren(box);
  $("next-announcement").textContent = title;
}
function timeLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return [hours ? hours + " h" : "", remaining ? remaining + " min" : ""].filter(Boolean).join(" ");
}
function nextReasons(pick) {
  const { entry, duration, onMyServices, services, similar, favoriteGenre, daysWaiting } = pick;
  const reasons = [];
  if (entry.kind === "book" && entry.pages) reasons.push(entry.pages.toLocaleString() + " pages");
  if (duration && entry.kind === "series") reasons.push(timeLabel(duration) + " listed runtime");
  else if (duration) {
    const end = new Date(Date.now() + duration * 60000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    reasons.push(timeLabel(duration) + ". Start now and it ends at " + end + ".");
  }
  if (entry.kind !== "book") {
    const listed = onMyServices.length ? onMyServices : services;
    reasons.push(listed.length ? "Listed on " + listed.slice(0, 5).join(", ")
      : entry.historical?.justwatch_availability || "No streaming services listed");
  }
  if (similar) {
    const rating = Number(similar.rating);
    reasons.push((rating >= 4 ? "You rated " + similar.title + " " + rating + "/5" : "You liked " + similar.title)
      + ", also by " + entry.creator);
  } else if (favoriteGenre) reasons.push("You rate " + favoriteGenre.name + " above your average");
  if (daysWaiting >= 365) reasons.push(entry.status === "watchlist" ? "On your watchlist for over a year" : "In your library for over a year");
  return reasons;
}
function syncNextCriteria(mood = document.querySelector('input[name="next-mood"]:checked')?.value) {
  const hidden = phoneLayout.matches && nextFiltersCollapsed;
  const toggle = $("next-filter-toggle");
  $("next-criteria").hidden = hidden;
  toggle.hidden = !phoneLayout.matches || !mood;
  toggle.setAttribute("aria-expanded", String(!hidden));
  toggle.querySelector("span").textContent = hidden ? "Change filters" : "Hide filters";
  $("next-filter-mood").textContent = moods.find(([value]) => value === mood)?.[1] || "Any mood";
}
function renderNext() {
  const selector = $("next-group");
  const groups = names(entries.filter(entry => entry.status === "watchlist").flatMap(watchGroups))
    .sort((a, b) => a.localeCompare(b));
  const options = [["", "Entire watchlist"], ...groups.map(group => [fold(group), group])];
  updateOptions(selector, options);
  const selected = name => document.querySelector('input[name="' + name + '"]:checked')?.value;
  const selectedKind = selected("next-kind");
  $("next-group-field").hidden = !groups.length || selectedKind === "book";
  const mood = selected("next-mood");
  syncNextCriteria(mood);
  $("next-time-field").hidden = $("next-streaming").hidden = selectedKind === "book";
  $("next-time-label").textContent = selectedKind === "any" ? "Time for a film or series" : "How much time do you have?";
  $("next-only").disabled = myServices.length === 0;
  if (!storageReady) {
    nextEmpty($("notice").hidden ? "Opening your watchlist…" : "Watchlist unavailable");
    return;
  }
  if (!entries.some(entry => nextCandidate(entry, selectedKind))) {
    if (selectedKind === "book") nextEmpty("No books to recommend", "Set an unfinished book to In library or In progress.");
    else if (selectedKind === "any") nextEmpty("Nothing to recommend yet", "Import a JustWatch CSV or add an unfinished book.");
    else nextEmpty("Your watchlist is empty", "Import a JustWatch CSV to add films or series.");
    return;
  }
  if (!mood) {
    const pool = selectedKind === "book" ? "books you haven’t finished"
      : selectedKind === "any" ? "your watchlist and books you haven’t finished" : "your watchlist";
    nextEmpty("Pick a mood", "Shelf will choose from " + pool + ".");
    return;
  }
  const { picks, note } = rankWatchlist(entries, {
    kind: selectedKind, mood, minutes: Number(selected("next-time")), group: selector.value,
    services: myServices, onlyMyServices: $("next-only").checked,
  });
  if (!picks.length) {
    nextEmpty("No matches", "Try another mood, media type, or watch group.");
    return;
  }
  nextPosition %= picks.length;
  const pick = picks[nextPosition];
  const entry = pick.entry;
  const content = document.createDocumentFragment();
  if (note) content.append(element("p", "next-note", note));
  const stage = element("div", "next-stage");
  const description = element("div", "next-pick");
  const title = element("h2", "", entry.title);
  title.tabIndex = -1;
  description.append(title, element("p", "", [typeNames[entry.kind], entry.creator, entry.release_year].filter(Boolean).join(" · ")));
  const reasons = nextReasons(pick);
  if (reasons.length) {
    const list = element("ul", "next-reasons");
    list.append(...reasons.map(reason => element("li", "", reason)));
    description.append(list);
  }
  stage.append(entryCover(entry, false), description);
  content.append(stage);

  const actions = element("div", "actions next-actions");
  const sources = [entry.historical?.justwatch_url, entry.historical?.catalog_url, entry.source_url].map(safeURL).filter(Boolean);
  const justWatch = sources.find(url => new URL(url).hostname.replace(/^www\./, "") === "justwatch.com");
  const source = justWatch || sources[0];
  if (source) {
    const link = element("a", "primary", justWatch ? "Open in JustWatch" : "Open source");
    Object.assign(link, { href: source, target: "_blank", rel: "noopener noreferrer" });
    actions.append(link);
  }
  if (picks.length > 1) actions.append(nextButton("Show another", "another", source ? "outline" : "primary"));
  actions.append(nextButton("Edit entry", "edit"), nextButton(entry.kind === "book" ? "Mark as read" : "Mark as watched", "finish"));
  const count = (nextPosition + 1) + " of " + picks.length + (note ? " close" : "") + (picks.length === 1 ? " match" : " matches");
  actions.append(element("small", "next-count", count));
  actions.dataset.id = entry.id;
  content.append(actions);

  if (picks.length > 1) {
    content.append(element("h3", "", note ? "Other options" : "Also a good fit"));
    const alternatives = element("div", "shelf");
    for (let offset = 1; offset <= Math.min(4, picks.length - 1); offset++) {
      const index = (nextPosition + offset) % picks.length;
      const button = card(picks[index].entry);
      button.dataset.nextAction = "pick";
      button.dataset.position = index;
      alternatives.append(button);
    }
    content.append(alternatives);
  }
  $("next-result").replaceChildren(content);
  $("next-announcement").textContent = entry.title + ", " + count + ".";
}
function focusNextResult() {
  $("next-result").querySelector("h2")?.focus({ preventScroll: true });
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
function localDate() {
  const today = new Date();
  return new Date(today.getTime() - today.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}
function markFinished() {
  field("status").value = "diary";
  field("completed_on").disabled = false;
  field("completed_on").value = localDate();
}
function showDetails(entry, isNew, alreadySaved = false) {
  current = { ...entry };
  fresh = isNew;
  deleteId = null;
  $("delete").textContent = "Delete";
  $("delete").hidden = isNew;
  $("enrich").hidden = isNew || !safeURL(entry.source_url) || !!entry.cover_url && !!entry.creator && !!entry.description;
  $("edit-title").textContent = isNew ? "Review and save" : "Shelf entry";
  const status = field("status");
  status.querySelector('option[value="watchlist"]')?.remove();
  if (!isNew && entry.status === "watchlist") status.add(new Option("Watchlist", "watchlist"));
  for (const name of ["title","creator","release_year","kind","rating","status","completed_on","note"]) field(name).value = entry[name] ?? "";
  field("completed_on").disabled = entry.status !== "diary";
  field("length").value = (entry.kind === "book" ? entry.pages : entry.length_minutes) ?? "";
  const settings = recommendation(entry);
  for (const input of $("entry-moods").querySelectorAll("input")) input.checked = settings.moods.includes(input.value);
  editedServices = [...settings.services];
  renderServicePicker("entry");
  field("next_groups").value = settings.groups.join(", ");
  setEditorPanel("entry-notes");
  $("entry-actions-more").open = !phoneLayout.matches;
  const importedServices = serviceNames(entry.historical?.justwatch_services);
  const importedGroups = names(entry.historical?.justwatch_groups);
  showImportedList("entry-imported-services", importedServices);
  showImportedList("entry-imported-groups", importedGroups);
  $("cover-link").value = "";
  announce("cover-status", "");
  announce("edit-status", alreadySaved ? "This title is already on your shelf." : "");
  updateDetails();
  if (!$("edit-dialog").open) $("edit-dialog").showModal();
}
function showImportedList(id, values) {
  const summary = values.slice(0, 5).join(", ") + (values.length > 5 ? " and " + (values.length - 5) + " more" : "");
  announce(id, summary ? "From JustWatch: " + summary : "");
}
function setEditorPanel(id) {
  editorPanel = id;
  for (const button of form.querySelectorAll("[data-panel]")) {
    const active = button.dataset.panel === id;
    button.setAttribute("aria-pressed", String(active));
    $(button.dataset.panel).hidden = !active;
  }
}
function setReader(id, value) {
  const button = form.querySelector('[data-panel="' + id + '"]');
  button.hidden = !value;
  if (!value && editorPanel === id) setEditorPanel("entry-notes");
  const target = id === "summary" ? $("description") : $("review-text");
  const words = String(value || "").match(/\S{1,80}|[^\S\r\n]+|\r?\n/g) || [];
  const pages = [];
  const capacity = window.innerWidth <= 560 ? 430 : 850;
  let page = "", size = 0;
  for (const word of words) {
    const weight = word.length + (word.match(/\n/g)?.length || 0) * 55;
    if (size > 0 && size + weight > capacity) {
      if (page.trim()) pages.push(page.trim());
      page = "";
      size = 0;
    }
    page += word;
    size += weight;
  }
  if (page.trim()) pages.push(page.trim());
  let index = 0;
  const copy = element("p", "reader-copy");
  const pager = element("div", "pagination");
  const previous = element("button", "outline", "Previous page");
  const count = element("span");
  const next = element("button", "outline", "Next page");
  previous.type = next.type = "button";
  function show() {
    copy.textContent = pages[index] || "";
    count.textContent = (index + 1) + " of " + pages.length;
    previous.disabled = index === 0;
    next.disabled = index >= pages.length - 1;
  }
  previous.onclick = () => { index--; show(); };
  next.onclick = () => { index++; show(); };
  pager.hidden = pages.length < 2;
  pager.append(previous, count, next);
  target.replaceChildren(copy, pager);
  show();
}
function updateLabels() {
  const kind = field("kind").value;
  $("credit-label").textContent = kind === "book" ? "Author" : kind === "film" ? "Director" : "Creator";
  $("length-label").textContent = kind === "book" ? "Pages" : "Runtime (min)";
  field("length").max = kind === "book" ? "100000" : "10000";
  $("entry-services-field").hidden = kind === "book";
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
  setReader("summary", current.description);
  const historic = current.historical || {};
  const coverSource = $("cover-source");
  const coverSourceURL = safeURL(historic.cover_source_url);
  coverSource.hidden = !coverSourceURL;
  if (coverSourceURL) coverSource.href = coverSourceURL;
  else coverSource.removeAttribute("href");
  const catalog = $("catalog");
  const catalogURL = safeURL(historic.catalog_url) || safeURL(historic.justwatch_url);
  catalog.hidden = !catalogURL;
  if (catalogURL) {
    catalog.href = catalogURL;
    catalog.textContent = historic.catalog_provider || (historic.justwatch_url ? "JustWatch" : "Catalog");
  } else catalog.removeAttribute("href");
  const history = [historic.publisher, historic.collection, historic.rewatch ? "Rewatch" : "", historic.liked ? "Liked" : "",
    historic.tags, current.started_on ? "Started " + current.started_on : "", current.imported_on ? "Logged " + current.imported_on : ""].filter(Boolean);
  $("history").hidden = !history.length;
  $("history").textContent = history.join(" · ");
  setReader("review", historic.review);
}
function isCatalogLink(url) {
  const { hostname, pathname } = new URL(url);
  const host = hostname.replace(/^www\./, "");
  return host === "boxd.it" || host === "goodreads.com" && pathname.startsWith("/book/show/")
    || host === "letterboxd.com" && pathname.startsWith("/film/")
    || host === "justwatch.com" && /^\/[a-z]{2}\//.test(pathname)
    || host === "openlibrary.org" && /^\/(?:books|works|isbn)\//.test(pathname)
    || /^(?:smile\.)?amazon\.(?:com|es|co\.uk|de|fr|it|ca|com\.au|co\.jp)$/.test(host);
}
function checkCoverImage(url, signal) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.referrerPolicy = "no-referrer";
    const timeout = setTimeout(() => finish(false), 8500);
    const cancel = () => finish(false);
    function finish(ok) {
      clearTimeout(timeout);
      signal.removeEventListener("abort", cancel);
      img.onload = img.onerror = null;
      if (ok) resolve();
      else {
        img.removeAttribute("src");
        reject(Error("The cover image couldn’t be loaded. Try another listing or image URL."));
      }
    }
    img.onload = () => finish(true);
    img.onerror = cancel;
    if (signal.aborted) cancel();
    else {
      signal.addEventListener("abort", cancel, { once: true });
      img.src = url;
    }
  });
}
async function previewCover() {
  if (writeBusy || !current) return;
  const url = safeURL($("cover-link").value.trim());
  if (!url || url.length > 2000) {
    announce("cover-status", "Enter an HTTPS catalog or image link.");
    return;
  }
  const entry = current;
  const request = new AbortController();
  coverRequest = request;
  writeBusy = true;
  busy(form, true);
  announce("cover-status", "Checking the cover…");
  try {
    let image = url, source = url;
    if (isCatalogLink(url)) {
      const details = await resolveLink(url, request.signal);
      if (details.kind !== field("kind").value) throw Error("Choose a listing for the same media type.");
      image = safeURL(details.cover_url);
      source = safeURL(details.source_url) || url;
      if (!image) throw Error("This listing didn’t provide a cover. Try another listing or image URL.");
    }
    if (image.length > 2000) throw Error("This image URL is too long. Try another cover link.");
    await checkCoverImage(image, request.signal);
    if (current !== entry || request.signal.aborted) return;
    current.cover_url = image;
    current.historical = { ...current.historical, cover_source_url: source };
    updateDetails();
    $("cover-link").value = "";
    announce("cover-status", "Cover ready. Save the entry to keep it.");
  } catch (error) {
    if (!request.signal.aborted) announce("cover-status", error.message);
  } finally {
    writeBusy = false;
    busy(form, false);
    coverRequest = null;
  }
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
    showDetails(known ?? { ...data, status: "diary", note: "", completed_on: localDate() }, !known, !!known);
    if (known?.status === "watchlist") markFinished();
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
  const settings = {
    moods: [...$("entry-moods").querySelectorAll("input:checked")].map(input => input.value),
    services: next.kind === "book" ? [] : editedServices,
    groups: names(field("next_groups").value.split(",")),
  };
  const existing = entries.find(entry => entry.id === current.id);
  if (JSON.stringify(settings) !== JSON.stringify(recommendation(existing || current))
    || current.historical?.cover_source_url !== existing?.historical?.cover_source_url) {
    next.historical = { ...current.historical, what_next: settings };
  }
  if (next.status === "watchlist" && (fresh || current.status !== "watchlist")) {
    announce("edit-status", "Import a JustWatch CSV to add titles to the watchlist.");
    return;
  }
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
      const browserRows = browserEntries();
      const duplicate = browserRows.find(e => e.source_key === next.source_key && e.id !== current.id);
      if (duplicate) throw Error("This source is already on your shelf.");
      saved = { ...current, ...next, id:current.id || crypto.randomUUID(), created_at:current.created_at || new Date().toISOString() };
      const rows = [...browserRows.filter(e => e.id !== saved.id), saved];
      localStorage.setItem(browserKey, JSON.stringify(rows));
      entries = rows;
    }
    $("edit-dialog").close();
    if (kind && kind !== saved.kind) kind = "";
    $("search").value = "";
    if (view === "next") {
      nextPosition = 0;
      render();
      focusNextResult();
    } else {
      const filteredStatus = $("filter-status").value;
      if (filteredStatus && filteredStatus !== saved.status) $("filter-status").value = "";
      setView(saved.status === "watchlist" ? "watchlist" : "library");
    }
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
    if (view === "next") focusNextResult();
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
    for (const key of ["description","genres"]) {
      if (data[key]?.length) current[key] = data[key];
    }
    if (data.cover_url && !current.historical?.cover_source_url) current.cover_url = data.cover_url;
    for (const name of ["creator","release_year"]) if (!field(name).value && data[name]) field(name).value = data[name];
    const length = data.kind === "book" ? data.pages : data.length_minutes;
    if (!field("length").value && length) field("length").value = length;
    updateDetails();
    $("enrich").hidden = true;
    announce("edit-status","Catalog details loaded. Save to keep them.");
  } catch (error) { announce("edit-status",error.message); }
  finally { writeBusy = false; busy(form,false); }
}
function summarizeImport() {
  const { inserts, updates, ambiguous, finished, unchanged } = planJustWatch(entries, importBatch.items, importRoles);
  const counts = [
    inserts.length ? inserts.length + " new" : "",
    updates.length ? updates.length + " to update" : "",
    finished ? finished + " moving to Finished" : "",
    unchanged ? unchanged + " already up to date" : "",
    ambiguous ? ambiguous + " skipped because they match multiple entries" : "",
  ].filter(Boolean);
  $("import-summary").textContent = counts.length ? counts.join(" · ") : "No changes for the selected lists.";
  $("import-confirm").disabled = importing || !inserts.length && !updates.length;
}

function renderImportLists() {
  const size = 6;
  const total = Math.ceil(importBatch.lists.length / size);
  const controls = importBatch.lists.slice(importPage * size, (importPage + 1) * size).map(name => {
    const label = element("label", "", name);
    const select = element("select");
    const id = fold(name);
    updateOptions(select, listRoles, importRoles.get(id));
    select.onchange = () => { importRoles.set(id, select.value); summarizeImport(); };
    label.append(select);
    return label;
  });
  $("import-lists").replaceChildren(...controls);
  $("import-pages").hidden = total < 2;
  $("import-list-page").textContent = (importPage + 1) + " of " + total;
  $("import-prev").disabled = importPage === 0;
  $("import-next").disabled = importPage >= total - 1;
  summarizeImport();
}

async function prepareImport() {
  const input = $("import-files");
  const files = [...input.files];
  input.value = "";
  if (!files.length) return;
  if (!storageReady || importing) {
    announce("import-file-status", "Wait for Shelf to finish loading, then try again.");
    return;
  }
  const request = {};
  readingImport = request;
  const version = loadVersion;
  announce("import-file-status", "Reading your JustWatch export…");
  try {
    if (files.reduce((sum, file) => sum + file.size, 0) > 10 * 1024 * 1024) throw Error("Choose CSV files totaling 10 MB or less.");
    const parsed = readJustWatch(await Promise.all(files.map(file => file.text())));
    if (version !== loadVersion || readingImport !== request) return;
    if (document.querySelector("dialog[open]")) throw Error("Close the open dialog, then select your CSV files again.");
    importBatch = parsed;
    importRoles = new Map(parsed.lists.map(list => [fold(list), defaultListRole(list)]));
    importPage = 0;
    const skipped = parsed.skipped ? " " + parsed.skipped.toLocaleString() + " rows without a title, list, or media type were skipped." : "";
    $("import-overview").textContent = parsed.items.length.toLocaleString() + " titles across "
      + parsed.lists.length.toLocaleString() + " lists. Choose how to import each list." + skipped;
    announce("import-status", "");
    announce("import-file-status", "");
    renderImportLists();
    $("import-dialog").showModal();
  } catch (error) {
    if (version === loadVersion && readingImport === request) announce("import-file-status", error.message);
  }
}

async function writeCloudImport(plan, version, account, progress) {
  for (let offset = 0; offset < plan.inserts.length; offset += 80) {
    if (version !== loadVersion) return;
    const rows = plan.inserts.slice(offset, offset + 80).map(entry => ({ ...entry, owner_id: account }));
    const { data, error } = await client.from("shelf_entries")
      .upsert(rows, { onConflict: "owner_id,source_key", ignoreDuplicates: true }).select("id");
    if (version !== loadVersion) return;
    if (error) throw Error("Shelf couldn’t add these JustWatch titles.");
    progress(data.length);
    if (data.length !== rows.length) throw Error("The shelf changed while importing.");
  }
  for (let offset = 0; offset < plan.updates.length; offset += 6) {
    if (version !== loadVersion) return;
    const replies = await Promise.allSettled(plan.updates.slice(offset, offset + 6).map(async ({ entry, changes }) => {
      let update = client.from("shelf_entries").update(changes)
        .eq("owner_id", account).eq("id", entry.id).eq("status", entry.status);
      update = entry.historical == null ? update.is("historical", null)
        : update.eq("historical", JSON.stringify(entry.historical));
      const { data, error } = await update.select("id").maybeSingle();
      if (error || !data) throw Error("Shelf couldn’t update a title or the shelf changed while importing.");
    }));
    if (version !== loadVersion) return;
    progress(replies.filter(reply => reply.status === "fulfilled").length);
    if (replies.some(reply => reply.status === "rejected")) throw Error("Shelf couldn’t update a title or the shelf changed while importing.");
  }
}

async function commitImport(event) {
  event.preventDefault();
  if (!importBatch || importing || writeBusy || !storageReady) return;
  const version = loadVersion, account = owner;
  const original = account ? entries : browserEntries();
  const plan = planJustWatch(original, importBatch.items, importRoles);
  const total = plan.inserts.length + plan.updates.length;
  if (!total) return;
  const review = $("import-review");
  let saved = 0;
  importing = writeBusy = true;
  for (const control of review.querySelectorAll("button,select")) control.disabled = true;
  $("import-dialog").querySelector(".close").disabled = true;
  function progress(count) {
    saved += count;
    announce("import-status", "Saving " + saved.toLocaleString() + " of " + total.toLocaleString() + " changes…");
  }
  progress(0);
  let error;
  try {
    if (account) {
      await writeCloudImport(plan, version, account, progress);
    } else {
      const updates = new Map(plan.updates.map(({ entry, changes }) => [entry.id, changes]));
      const additions = plan.inserts.map(entry => ({ ...entry, id: crypto.randomUUID(), created_at: new Date().toISOString() }));
      const rows = [...original.map(entry => updates.has(entry.id) ? { ...entry, ...updates.get(entry.id) } : entry), ...additions];
      localStorage.setItem(browserKey, JSON.stringify(rows));
      entries = rows;
      progress(total);
    }
  } catch (failure) {
    error = failure;
  }
  try {
    if (account && version === loadVersion) {
      const rows = await cloudRows(version);
      if (rows) entries = rows;
    }
  } catch (failure) {
    error ||= failure;
  } finally {
    importing = writeBusy = false;
    $("import-dialog").querySelector(".close").disabled = false;
    for (const control of review.querySelectorAll("button,select")) control.disabled = false;
  }
  if (version !== loadVersion) return;
  renderServicePicker("next");
  nextPosition = 0;
  resetView();
  if (error) {
    renderImportLists();
    announce("import-status", (saved ? saved.toLocaleString() + " changes saved. " : "") + error.message
      + " Review the remaining changes before retrying.");
  } else {
    $("import-dialog").close();
    announce("notice", "JustWatch import saved " + saved.toLocaleString() + (saved === 1 ? " change." : " changes."));
    $(view === "next" ? "choose-import" : "add").focus({ preventScroll: true });
  }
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

$("next-times").append(...times.map(([value, label]) => optionChip("next-time", String(value), label, "radio")));
$("next-times").querySelector('input[value="120"]').checked = true;
$("next-moods").append(...moods.map(([value, label, color, ink]) => optionChip("next-mood", value, label, "radio", color, ink)),
  optionChip("next-mood", "any", "Any mood", "radio"));
$("entry-moods").append(...moods.map(([value, label]) => optionChip("entry-mood", value, label, "checkbox")));
$("next-filters").addEventListener("change", event => {
  if (event.target.matches("[data-service-picker], [type=file]")) return;
  const pickedMoodOnPhone = phoneLayout.matches && event.target.name === "next-mood";
  if (pickedMoodOnPhone) nextFiltersCollapsed = true;
  nextPosition = 0;
  renderNext();
  if (pickedMoodOnPhone) {
    focusNextResult();
    window.scrollTo(0, 0);
  }
});
$("next-filter-toggle").onclick = () => {
  nextFiltersCollapsed = !nextFiltersCollapsed;
  syncNextCriteria();
};
$("next-services").onsubmit = event => {
  event.preventDefault();
  const values = [...serviceDraft];
  try {
    localStorage.setItem(nextServiceKey(), JSON.stringify(values));
    myServices = values;
    renderServicePicker("next");
    announce("next-service-status", "Services saved.");
    nextPosition = 0;
    renderNext();
  } catch {
    announce("next-service-status", "This browser couldn’t save your services.");
  }
};
$("next-result").onclick = event => {
  const button = event.target.closest("[data-next-action]");
  if (!button) return;
  const action = button.dataset.nextAction;
  if (action === "another") {
    nextPosition++;
    renderNext();
    $("next-result").querySelector('[data-next-action="another"]')?.focus({ preventScroll: true });
  } else if (action === "pick") {
    nextPosition = Number(button.dataset.position);
    renderNext();
    focusNextResult();
    $("next-result").scrollIntoView({ block: "nearest" });
  } else {
    const id = button.closest("[data-id]")?.dataset.id;
    const entry = entries.find(row => row.id === id);
    if (!entry) return;
    showDetails(entry, false);
    if (action === "finish") markFinished();
  }
};
function chooseImport() { $("import-files").click(); }
function addToView() {
  if (view === "watchlist") chooseImport();
  else showLookup();
}
$("choose-import").onclick = chooseImport;
$("import-files").onchange = prepareImport;
$("import-review").onsubmit = commitImport;
$("import-prev").onclick = () => { importPage--; renderImportLists(); };
$("import-next").onclick = () => { importPage++; renderImportLists(); };
$("import-dialog").addEventListener("cancel", event => { if (importing) event.preventDefault(); });
$("use-cover").onclick = previewCover;
for (let n = 0.5; n <= 5; n += 0.5) field("rating").add(new Option(String(n) + " of 5",String(n)));
$("add").onclick = $("empty-add").onclick = addToView;
$("more").onclick = () => { shown += pageSize; render(); };
$("sort").onchange = $("search").oninput = resetView;
for (const id of filterIds) $(id).onchange = resetView;
$("clear-filters").onclick = () => { clearFilters(); resetView(); };
for (const which of ["entry", "next"]) {
  const picker = $(which + "-service-pick");
  picker.onchange = () => changeService(which, picker.value, false);
  $(which + "-service-chips").onclick = event => {
    const target = event.target.closest("[data-remove-service]");
    if (!target) return;
    changeService(which, target.dataset.removeService, true);
    picker.focus();
  };
}
for (const button of form.querySelectorAll("[data-panel]")) {
  button.onclick = () => setEditorPanel(button.dataset.panel);
}
$("lookup").onsubmit = lookup;
$("add-dialog").addEventListener("close", () => lookupRequest?.abort());
$("edit-dialog").addEventListener("close", () => {
  if ($("edit-dialog").open) return;
  coverRequest?.abort();
  current = null;
});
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
field("status").onchange = () => {
  const finishDate = field("completed_on");
  finishDate.disabled = field("status").value !== "diary";
  if (finishDate.disabled) finishDate.value = "";
  else if (fresh && !finishDate.value) finishDate.value = localDate();
};
const phoneLayout = matchMedia("(max-width: 720px)");
function adjustFilterMenu() {
  $("filter-menu").open = $("entry-actions-more").open = !phoneLayout.matches;
  syncNextCriteria();
}
phoneLayout.addEventListener("change", adjustFilterMenu);
adjustFilterMenu();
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
