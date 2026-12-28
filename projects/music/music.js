"use strict";

const storageKey = "alex-os.listening-list";
const musicBrainzOrigin = "https://musicbrainz.org";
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
const count = document.querySelector("#list-count");
const status = document.querySelector("#album-status");
const storageNotice = document.querySelector("#storage-notice");
const undoBox = document.querySelector("#album-undo");
const undoButton = document.querySelector("#undo-remove");
const removedAlbum = document.querySelector("#removed-album");
const coverIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

let albums = [];
let lastRemoval = null;
let nextMusicBrainzRequest = 0;

try {
  const saved = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
  if (Array.isArray(saved)) albums = saved;
} catch {
  storageNotice.hidden = false;
}

function saveAlbums() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(albums));
    storageNotice.hidden = true;
  } catch {
    storageNotice.hidden = false;
  }
}

function updateListSummary() {
  empty.hidden = albums.length > 0;
  count.textContent = `${albums.filter(album => album.listened).length} of ${albums.length} listened`;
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
  const index = albums.indexOf(album);
  const followingRow = row.nextElementSibling;
  const nextRow = followingRow ?? row.previousElementSibling;
  albums.splice(index, 1);
  row.remove();
  lastRemoval = { album, row, followingRow };
  removedAlbum.textContent = `Removed “${album.title}”.`;
  undoBox.hidden = false;
  status.textContent = removedAlbum.textContent;
  (nextRow?.querySelector(".album-remove") ?? undoButton).focus();
  saveAlbums();
  updateListSummary();
}

function createAlbumRow(album) {
  const row = rowTemplate.content.firstElementChild.cloneNode(true);
  const checkbox = row.querySelector(".album-check");
  const label = row.querySelector(".album-label");
  const artistText = row.querySelector(".album-artist");
  const remove = row.querySelector(".album-remove");
  const name = album.artist ? `${album.title} by ${album.artist}` : album.title;

  checkbox.id = `album-${album.id}`;
  checkbox.checked = album.listened;
  label.htmlFor = checkbox.id;
  row.querySelector(".album-title").textContent = album.title;
  artistText.textContent = album.artist;
  artistText.hidden = !album.artist;
  remove.setAttribute("aria-label", `Remove ${name}`);

  checkbox.addEventListener("change", () => {
    album.listened = checkbox.checked;
    saveAlbums();
    updateListSummary();
  });
  remove.addEventListener("click", () => removeAlbum(album, row));
  showCover(row, album);
  return row;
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

async function findCover(album, row) {
  const canUpdate = () => albums.includes(album) || lastRemoval?.album === album;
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
    album.coverId = release.id;
    showCover(row, album);
    if (albums.includes(album)) saveAlbums();
  } catch {
    // The album is already saved. Keep the record placeholder if the lookup fails.
  }
}

function addAlbum(details) {
  const album = {
    ...details,
    id: crypto.getRandomValues(new Uint32Array(2)).join("-"),
    listened: false,
  };
  albums.unshift(album);
  const row = createAlbumRow(album);
  list.prepend(row);
  saveAlbums();
  updateListSummary();
  return { album, row };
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

for (const album of albums) list.append(createAlbumRow(album));
updateListSummary();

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

  const { album, row } = addAlbum({ title, artist });
  form.reset();
  titleField.focus();
  status.textContent = `Added “${title}”.`;
  if (artist) void findCover(album, row);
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
  const { album, row, followingRow } = lastRemoval;
  const index = followingRow ? Array.from(list.children).indexOf(followingRow) : albums.length;
  albums.splice(index, 0, album);
  list.insertBefore(row, followingRow);
  undoBox.hidden = true;
  lastRemoval = null;
  saveAlbums();
  updateListSummary();
  row.querySelector(".album-check").focus();
  status.textContent = `Restored “${album.title}”.`;
});
