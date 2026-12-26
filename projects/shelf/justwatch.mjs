import { fold, names, serviceNames } from "./whats-next.mjs";

export const listRoles = [
  ["watchlist", "Watchlist"], ["finished", "Finished"], ["liked", "Liked"],
  ["group", "Watch group"], ["ignore", "Skip"],
];

export function defaultListRole(list) {
  const name = fold(list);
  if (/^(watchlist|watch list|mi lista|lista|pendientes)$/.test(name)) return "watchlist";
  if (/^(visto[s]?|vista[s]?|seen|watched|finished)$/.test(name)) return "finished";
  if (/^(me gusta|likes?|liked|favorites|favourites)$/.test(name)) return "liked";
  return "group";
}

function csvRows(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const finish = () => {
    row.push(cell);
    if (row.some(value => value.trim())) rows.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { cell += char; i++; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === ",") { row.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      finish();
      if (char === "\r" && text[i + 1] === "\n") i++;
    } else cell += char;
  }
  if (quoted) throw Error("The CSV has an unfinished quoted field.");
  finish();
  return rows;
}

function justWatchLink(value) {
  try {
    const url = new URL(value);
    const match = url.pathname.match(/^\/[a-z]{2}\/(movie|pelicula|film|filme|tv-show|serie|série|tv-series)\/([a-z0-9_-]{1,140})\/?$/i);
    if (!match || url.hostname.replace(/^www\./, "") !== "justwatch.com"
      || !["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) return null;
    const kind = /^(movie|pelicula|film|filme)$/i.test(match[1]) ? "film" : "series";
    return { kind, slug: match[2].toLowerCase(), url: "https://www.justwatch.com" + url.pathname.replace(/\/$/, "") };
  } catch { return null; }
}

const mediaType = value => /^(movie|film|pelicula)$/.test(fold(value)) ? "film"
  : /^(series|serie|tv show|tv series|tv-show)$/.test(fold(value)) ? "series" : null;
const titleKey = (kind, title) => kind + ":" + fold(title);
const titleYear = (kind, title, year) => titleKey(kind, title) + ":" + (year || "");
const linkKey = link => link ? "justwatch:" + link.kind + ":" + link.slug : "";
function csvKey(kind, title, year) {
  const identity = titleYear(kind, title, year);
  if (identity.length <= 165) return "justwatch:csv:" + identity;
  let hash = 0;
  for (const char of identity) hash = (Math.imul(hash, 31) + char.codePointAt(0)) >>> 0;
  return "justwatch:csv:" + identity.slice(0, 155) + ":" + hash.toString(36);
}

export function readJustWatch(files) {
  const titles = new Map();
  const lists = new Map();
  let skipped = 0;
  for (const text of files) {
    const [header = [], ...rows] = csvRows(text.replace(/^\uFEFF/, ""));
    const columns = header.map(fold);
    const titleIndex = columns.indexOf("title"), listIndex = columns.indexOf("list");
    if (titleIndex < 0 || listIndex < 0) throw Error("Use a JustWatch export with Title and List columns.");
    const yearIndex = columns.indexOf("year"), typeIndex = columns.indexOf("type");
    const urlIndex = columns.indexOf("justwatch url"), availabilityIndex = columns.indexOf("availability");
    const serviceIndex = columns.findIndex(column => column.startsWith("streaming services"));
    for (const row of rows) {
      const title = row[titleIndex]?.trim().slice(0, 350), list = row[listIndex]?.trim().slice(0, 150);
      if (!title || !list) { skipped++; continue; }
      const link = justWatchLink(row[urlIndex]);
      const kind = link?.kind || mediaType(row[typeIndex]);
      if (!kind) { skipped++; continue; }
      const rawYear = row[yearIndex]?.trim();
      const year = /^\d{4}$/.test(rawYear) && Number(rawYear) <= 3000 && Number(rawYear) > 0 ? Number(rawYear) : null;
      const key = linkKey(link) || csvKey(kind, title, year);
      const titleID = titleYear(kind, title, year);
      const named = titles.get(titleID);
      const match = titles.get(key) || (link && named?.link && link.slug !== named.link.slug ? null : named);
      const item = match || { title, kind, year, link, lists: [], services: [], servicesKnown: false, availability: "" };
      item.link ||= link;
      item.lists = names([...item.lists, list]);
      if (serviceIndex >= 0 && row[serviceIndex] !== undefined) {
        item.services = serviceNames([...item.services, ...row[serviceIndex].split("|")]);
        item.servicesKnown = true;
      }
      item.availability ||= row[availabilityIndex]?.trim().slice(0, 120) || "";
      titles.set(key, item);
      titles.set(titleID, item);
      if (!lists.has(fold(list))) lists.set(fold(list), list);
    }
  }
  const items = [...new Set(titles.values())];
  if (!items.length) throw Error("No films or series could be read from these JustWatch files.");
  if (items.length > 5000) throw Error("Import up to 5,000 titles at a time.");
  return { items, lists: [...lists.values()], skipped };
}

function entryLinks(entry) {
  return [entry.historical?.justwatch_url, entry.historical?.catalog_url, entry.source_url]
    .map(justWatchLink).filter(Boolean);
}

export function planJustWatch(entries, items, roles) {
  const byLink = new Map(), byKey = new Map(), byTitle = new Map();
  for (const entry of entries) {
    if (entry.kind === "book") continue;
    if (entry.source_key) byKey.set(entry.source_key, entry);
    for (const link of entryLinks(entry)) {
      const key = linkKey(link);
      if (!byLink.has(key)) byLink.set(key, []);
      byLink.get(key).push(entry);
    }
    const key = titleKey(entry.kind, entry.title);
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(entry);
  }

  const inserts = [], updates = [];
  let ambiguous = 0, finished = 0, unchanged = 0;
  const claimed = new Set();
  for (const item of items) {
    const rolesByList = item.lists.map(list => [list, roles.get(fold(list)) || "ignore"]);
    const selected = new Set(rolesByList.map(([, role]) => role));
    if (![...selected].some(role => role !== "ignore")) continue;
    const sourceKey = linkKey(item.link) || csvKey(item.kind, item.title, item.year);
    const direct = (byLink.get(sourceKey) || []).filter(entry => entry.kind === item.kind);
    const named = (byTitle.get(titleKey(item.kind, item.title)) || []).filter(entry => {
      if (item.year && entry.release_year && item.year !== entry.release_year) return false;
      const links = entryLinks(entry);
      return !item.link || !links.length || links.some(link => link.slug === item.link.slug);
    });
    const exact = byKey.get(sourceKey);
    const candidates = exact ? [exact] : [...new Set(direct.length ? direct : named)];
    if (candidates.length > 1 || candidates.length && claimed.has(candidates[0].id)) { ambiguous++; continue; }
    const entry = candidates[0];
    if (entry) claimed.add(entry.id);

    const groups = rolesByList.filter(([, role]) => role === "group").map(([list]) => list);
    const historical = { ...entry?.historical };
    if (item.link) historical.justwatch_url = item.link.url;
    if (groups.length) historical.justwatch_groups = names([...(historical.justwatch_groups || []), ...groups]);
    if (item.servicesKnown) historical.justwatch_services = item.services;
    if (item.availability) historical.justwatch_availability = item.availability;
    if (selected.has("liked")) historical.liked = true;

    const status = selected.has("finished") || entry?.status === "diary" ? "diary"
      : entry?.status === "in_progress" ? "in_progress"
      : selected.has("watchlist") || selected.has("group") ? "watchlist" : entry?.status || "library";
    if (entry) {
      if (entry.status !== status && status === "diary") finished++;
      if (entry.status !== status || JSON.stringify(historical) !== JSON.stringify(entry.historical || {})) {
        const changes = { historical };
        if (entry.status !== status) changes.status = status;
        updates.push({ entry, changes });
      } else unchanged++;
    } else {
      inserts.push({
        title: item.title, kind: item.kind, release_year: item.year, status, source_key: sourceKey,
        source_url: item.link?.url || null, historical,
      });
    }
  }
  return { inserts, updates, ambiguous, finished, unchanged };
}
