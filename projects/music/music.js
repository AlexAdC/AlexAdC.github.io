import { startAlbumStorage } from "./album-storage.mjs";

const musicBrainzOrigin = "https://musicbrainz.org";
const entry = document.querySelector("#album-entry");
const addToggle = document.querySelector("#open-add-album");
const filters = document.querySelector("#album-filters");
const form = document.querySelector("#album-form");
const titleField = document.querySelector("#album-title");
const artistField = document.querySelector("#album-artist");
const importForm = document.querySelector("#album-import-form");
const urlField = document.querySelector("#album-url");
const importButton = importForm.querySelector("button");
const importStatus = document.querySelector("#import-status");
const list = document.querySelector("#album-list");
const rowTemplate = document.querySelector("#album-row");
const empty = document.querySelector("#album-empty");
const emptyMessage = document.querySelector("#album-empty-message");
const count = document.querySelector("#list-count");
const status = document.querySelector("#album-status");
const storageNotice = document.querySelector("#storage-notice");
const syncStatus = document.querySelector("#sync-status");
const syncSignIn = document.querySelector("#sync-sign-in");
const undoBox = document.querySelector("#album-undo");
const undoButton = document.querySelector("#undo-remove");
const removedAlbum = document.querySelector("#removed-album");
const coverIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const filterModes = {
  all: { matches: () => true, empty: "Your listening list is empty." },
  pending: { matches: album => !album.listened, empty: "No albums left to listen to." },
  listened: { matches: album => album.listened, empty: "No albums marked as listened to yet." },
  liked: { matches: album => album.liked, empty: "No liked albums yet." },
};

let albums = [];
let lastRemoval = null;
let nextMusicBrainzRequest = 0;

function selectedFilter() {
  return filters.querySelector("input:checked");
}

function updateAlbumList() {
  const mode = filterModes[selectedFilter().value];
  let shown = 0;
  let listened = 0;

  albums.forEach((album, index) => {
    const visible = Boolean(mode.matches(album));
    list.children[index].hidden = !visible;
    if (visible) shown += 1;
    if (album.listened) listened += 1;
  });

  empty.hidden = shown > 0;
  emptyMessage.textContent = albums.length ? mode.empty : filterModes.all.empty;
  const summary = listened + " of " + albums.length + " listened";
  if (count.textContent !== summary) count.textContent = summary;
  return shown;
}

function revealAlbum(album) {
  if (!filterModes[selectedFilter().value].matches(album)) {
    filters.querySelector('[value="all"]').checked = true;
  }
  updateAlbumList();
}

function showCover(row, album) {
  const hasRelease = coverIdPattern.test(album.coverReleaseId);
  const hasGroup = coverIdPattern.test(album.coverId);
  if (!hasRelease && !hasGroup) return;

  const image = row.querySelector("img");
  const coverArchive = "https://coverartarchive.org";
  const groupCover = hasGroup ? `${coverArchive}/release-group/${album.coverId}/front-250` : "";
  image.addEventListener("load", () => { image.hidden = false; }, { once: true });
  if (hasRelease && groupCover) {
    image.addEventListener("error", () => { image.src = groupCover; }, { once: true });
  }
  image.src = hasRelease ? `${coverArchive}/release/${album.coverReleaseId}/front-250` : groupCover;
}

function removeAlbum(album, row) {
  const visibleRows = Array.from(list.children).filter(item => !item.hidden);
  const visibleIndex = visibleRows.indexOf(row);
  const nextId = (visibleRows[visibleIndex + 1] ?? visibleRows[visibleIndex - 1])?.dataset.albumId;
  lastRemoval = album;
  removedAlbum.textContent = `Removed “${album.title}”.`;
  undoBox.hidden = false;
  status.textContent = removedAlbum.textContent;
  storage.put(album.id, null);
  (albumRow(nextId)?.querySelector(".album-remove") ?? undoButton).focus();
}

function albumRow(id) {
  return document.getElementById(`album-${id}`)?.closest(".album-row");
}

function createAlbumRow(album) {
  const row = rowTemplate.content.firstElementChild.cloneNode(true);
  const checkbox = row.querySelector(".album-check");
  const label = row.querySelector(".album-label");
  const artistText = row.querySelector(".album-artist");
  const like = row.querySelector(".album-like");
  const remove = row.querySelector(".album-remove");
  const name = album.artist ? `${album.title} by ${album.artist}` : album.title;

  row.dataset.albumId = album.id;
  checkbox.id = `album-${album.id}`;
  checkbox.checked = album.listened;
  label.htmlFor = checkbox.id;
  row.querySelector(".album-title").textContent = album.title;
  artistText.textContent = album.artist;
  artistText.hidden = !album.artist;
  like.setAttribute("aria-label", "Like " + name);
  like.setAttribute("aria-pressed", String(Boolean(album.liked)));
  remove.setAttribute("aria-label", `Remove ${name}`);

  checkbox.addEventListener("change", () => storage.put(album.id, { ...album, listened: checkbox.checked }, "listened"));
  like.addEventListener("click", () => storage.put(album.id, { ...album, liked: !album.liked }, "liked"));
  remove.addEventListener("click", () => removeAlbum(album, row));
  showCover(row, album);
  return row;
}

function renderAlbums(next, accountChanged) {
  const active = document.activeElement;
  const id = active?.closest(".album-row")?.dataset.albumId;
  const control = [".album-check", ".album-like", ".album-remove"].find(selector => active?.matches(selector));
  if (accountChanged) {
    lastRemoval = null;
    undoBox.hidden = true;
  }
  albums = next;
  list.replaceChildren(...albums.map(createAlbumRow));
  updateAlbumList();
  if (id && control) {
    const row = albumRow(id);
    (row && !row.hidden ? row.querySelector(control) : selectedFilter()).focus({ preventScroll: true });
  }
}

function normalize(text) {
  return text.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

function artistCredit(entry) {
  return (entry["artist-credit"] ?? []).map(credit => (credit.name ?? credit.artist?.name ?? "") + (credit.joinphrase ?? "")).join("");
}

async function fetchMusicBrainz(url, shouldFetch = () => true) {
  // MusicBrainz asks clients to keep requests at least one second apart.
  const now = performance.now();
  const scheduledTime = Math.max(now, nextMusicBrainzRequest);
  nextMusicBrainzRequest = scheduledTime + 1100;
  if (scheduledTime > now) await new Promise(resolve => setTimeout(resolve, scheduledTime - now));
  if (!shouldFetch()) return null;

  return fetch(url, { signal: AbortSignal.timeout(6000), referrerPolicy: "origin" });
}

async function findCover(album) {
  const owner = storage.owner();
  const currentAlbum = () => storage.owner() === owner && albums.find(item => item.id === album.id);
  const canUpdate = () => currentAlbum() || (storage.owner() === owner && lastRemoval?.id === album.id);
  const phrase = text => JSON.stringify(text);
  const search = new URL("/ws/2/release-group", musicBrainzOrigin);
  search.search = new URLSearchParams({
    query: `releasegroup:${phrase(album.title)} AND artist:${phrase(album.artist)} AND primarytype:Album`,
    fmt: "json",
    limit: "10",
  });

  try {
    const response = await fetchMusicBrainz(search, canUpdate);
    if (!response?.ok) return;
    const data = await response.json();
    const matches = data["release-groups"] ?? [];
    const release = matches.find(group => {
      return coverIdPattern.test(group.id) && normalize(group.title) === normalize(album.title)
        && normalize(artistCredit(group)) === normalize(album.artist);
    });
    if (!release || !canUpdate()) return;
    const current = currentAlbum();
    if (current) storage.put(current.id, { ...current, coverId: release.id }, "coverId");
    else lastRemoval = { ...lastRemoval, coverId: release.id };
  } catch {
    // The album is already saved. Keep the record placeholder if the lookup fails.
  }
}

function addAlbum(details) {
  const album = {
    ...details,
    id: crypto.getRandomValues(new Uint32Array(2)).join("-"),
    addedAt: Math.max(Date.now(), (albums[0]?.addedAt ?? 0) + 1),
    listened: false,
    liked: false,
  };
  storage.put(album.id, album);
  revealAlbum(album);
  return album;
}

function parseMusicBrainzLink(value) {
  try {
    const url = new URL(value);
    const [, entity, id] = url.pathname.split("/");
    if ((url.protocol === "https:" || url.protocol === "http:")
      && ["musicbrainz.org", "www.musicbrainz.org"].includes(url.hostname)
      && !url.port && !url.username && !url.password
      && (entity === "release" || entity === "release-group") && coverIdPattern.test(id)) {
      return { entity, id: id.toLowerCase() };
    }
  } catch {
    // An invalid URL cannot identify an album.
  }
  return null;
}

const storage = startAlbumStorage({
  showAlbums: renderAlbums,
  showStatus(message, canSignIn) {
    if (syncStatus.textContent !== message) syncStatus.textContent = message;
    syncSignIn.hidden = !canSignIn;
  },
  showStorageError(failed) { storageNotice.hidden = !failed; },
});

function setAlbumEntryOpen(open) {
  entry.hidden = !open;
  addToggle.setAttribute("aria-expanded", String(open));
  if (open) titleField.focus();
}

addToggle.addEventListener("click", () => setAlbumEntryOpen(entry.hidden));
entry.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  event.preventDefault();
  setAlbumEntryOpen(false);
  addToggle.focus();
});

filters.addEventListener("change", () => {
  const shown = updateAlbumList();
  status.textContent = shown + (shown === 1 ? " album shown." : " albums shown.");
});

titleField.addEventListener("input", () => titleField.setCustomValidity(""));

form.addEventListener("submit", event => {
  event.preventDefault();
  const title = titleField.value.trim();
  const artist = artistField.value.trim();
  if (!title) {
    titleField.setCustomValidity("Enter an album title.");
    titleField.reportValidity();
    return;
  }

  const album = addAlbum({ title, artist });
  form.reset();
  titleField.focus();
  status.textContent = `Added “${title}”.`;
  if (artist) void findCover(album);
});

urlField.addEventListener("input", () => { importStatus.textContent = ""; });

importForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (importButton.disabled) return;
  const link = parseMusicBrainzLink(urlField.value.trim());
  if (!link) {
    importStatus.textContent = "Paste a MusicBrainz album or release link.";
    urlField.focus();
    return;
  }

  importButton.disabled = true;
  urlField.readOnly = true;
  importStatus.textContent = "Importing album…";
  const owner = storage.owner();

  const isRelease = link.entity === "release";
  const lookup = new URL(`/ws/2/${link.entity}/${link.id}`, musicBrainzOrigin);
  lookup.search = new URLSearchParams({
    inc: isRelease ? "artist-credits+release-groups" : "artist-credits",
    fmt: "json",
  });

  try {
    let response = await fetchMusicBrainz(lookup);
    if (response.status === 429 || response.status === 503) {
      importStatus.textContent = "MusicBrainz is busy. Retrying…";
      response = await fetchMusicBrainz(lookup);
    }
    if (response.status === 404) {
      importStatus.textContent = "MusicBrainz couldn’t find this album. Check the link and try again.";
      return;
    }
    if (!response.ok) throw new Error("MusicBrainz lookup failed.");

    const data = await response.json();
    const title = data.title?.trim();
    if (!title) throw new Error("Missing album title.");
    if (storage.owner() !== owner) {
      importStatus.textContent = "Your Alex OS account changed. Import the album again.";
      return;
    }
    addAlbum({
      title,
      artist: artistCredit(data),
      coverId: isRelease ? data["release-group"]?.id : link.id,
      coverReleaseId: isRelease && data["cover-art-archive"]?.front !== false ? link.id : undefined,
    });
    importForm.reset();
    importStatus.textContent = `Added “${title}”.`;
  } catch {
    importStatus.textContent = "MusicBrainz couldn’t load the album. Try again or add it manually above.";
  } finally {
    importButton.disabled = false;
    urlField.readOnly = false;
  }
});

undoButton.addEventListener("click", () => {
  if (!lastRemoval) return;
  const album = lastRemoval;
  undoBox.hidden = true;
  lastRemoval = null;
  storage.put(album.id, album);
  revealAlbum(album);
  albumRow(album.id)?.querySelector(".album-check").focus();
  status.textContent = `Restored “${album.title}”.`;
});
