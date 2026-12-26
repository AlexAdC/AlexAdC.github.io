export const moods = [
  ["laugh", "A laugh", "#f0a03c", "#23252e"],
  ["cosy", "Something cosy", "#e79b8a", "#23252e"],
  ["tension", "Tension", "#ad362c", "#fff"],
  ["wonder", "Wonder", "#1766a5", "#fff"],
  ["think", "Something to think about", "#0f6e75", "#fff"],
  ["cry", "A good cry", "#4d5fa0", "#fff"],
  ["strange", "Something strange", "#783c87", "#fff"],
  ["scare", "A scare", "#8e1220", "#fff"],
];

export const times = [[90, "90 minutes"], [120, "2 hours"], [200, "An evening"], [600, "A weekend"], [Infinity, "No rush"]];

const byGenre = {
  laugh: /\b(comed(?:y|ies|ic)|humou?r|satire|comics|comedia)\b/,
  cosy: /\b(romance|romantic|family|cozy|cosy|music|musical|animation|children|friendship|cooking|familia)\b/,
  tension: /\b(thriller|suspense|crime|mystery|action|adventure|war|western|espionage|crimen|accion)\b/,
  wonder: /\b(fantasy|fantasia|science|sci[ -]?fi|adventure|animation|nature|space|travel|aventura)\b/,
  think: /\b(drama|documentary|documental|history|historical|politics|philosophy|biography|science|business|psychology|nonfiction|memoir|literary)\b/,
  cry: /\b(drama|romance|romantic|memoir|tragedy|grief|coming of age)\b/,
  strange: /\b(sci[ -]?fi|science fiction|fantasy|fantasia|surreal|experimental|cult|absurd|weird|magical realism)\b/,
  scare: /\b(horror|terror|supernatural|ghosts?|occult|vampires?)\b/,
};
const knownMoods = new Set(moods.map(([value]) => value));

export const fold = value => String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();

export function names(values) {
  const unique = new Map();
  for (const value of Array.isArray(values) ? values : []) {
    if (typeof value !== "string") continue;
    const label = value.trim().replace(/\s+/g, " ");
    if (label && !unique.has(fold(label))) unique.set(fold(label), label);
  }
  return [...unique.values()];
}

export const streamingServices = [
  "Netflix", "Prime Video", "HBO Max", "Disney+", "Filmin", "Movistar Plus+",
  "Movistar Ficción Total", "Apple TV", "SkyShowtime", "MUBI", "fuboTV", "FlixOlé",
  "Rakuten TV", "Acontra Plus", "JustWatch TV", "Plex", "RTVE Play", "3Cat",
  "Lionsgate+", "Diamond Films Plus", "MGM+", "Artiflix",
];

const aliases = new Map([
  ["amazon prime video", "Prime Video"], ["disney plus", "Disney+"], ["max", "HBO Max"],
  ["movistar plus+ ficcion total", "Movistar Ficción Total"], ["rtve", "RTVE Play"],
  ["apple tv+", "Apple TV"], ["justwatch tv free", "JustWatch TV"],
  ["sky showtime", "SkyShowtime"], ["sky showtime amazon channel", "SkyShowtime Amazon Channel"],
]);

export function serviceNames(values) {
  return names(names(values).map(value => value.replace(/ (?:standard )?with ads$/i, ""))
    .map(value => aliases.get(fold(value)) || streamingServices.find(service => fold(service) === fold(value)) || value));
}

export function recommendation(entry) {
  const saved = entry.historical?.what_next;
  return {
    moods: names(saved?.moods).filter(mood => knownMoods.has(mood)),
    services: serviceNames(saved?.services),
    groups: names(saved?.groups),
  };
}

export function availableServices(entry) {
  return serviceNames([...recommendation(entry).services, ...names(entry.historical?.justwatch_services)]);
}

export function watchGroups(entry) {
  return names([...recommendation(entry).groups, ...names(entry.historical?.justwatch_groups)]);
}

function length(entry) {
  if (entry.kind === "book") return null;
  const value = Number(entry.length_minutes);
  return value > 0 && Number.isFinite(value) ? value : null;
}

function genres(entry) {
  return names(entry.genres).map(genre => ({ key: fold(genre), name: genre }));
}

function average(numbers) {
  return numbers.reduce((sum, number) => sum + number, 0) / numbers.length;
}

export function nextCandidate(entry, kind) {
  if (entry.kind === "book") return kind !== "screen" && ["watchlist", "library", "in_progress"].includes(entry.status);
  return kind !== "book" && entry.status === "watchlist" && ["film", "series"].includes(entry.kind);
}

export function rankWatchlist(entries, { kind, mood, minutes, group, services, onlyMyServices }, now = Date.now()) {
  const diary = entries.filter(entry => entry.status === "diary");
  const rated = diary.filter(entry => Number(entry.rating) > 0);
  const overall = average(rated.map(entry => Number(entry.rating)));
  const genreRatings = new Map();
  const byCreator = new Map();
  for (const entry of diary) {
    const rating = Number(entry.rating);
    if (rating > 0) {
      for (const { key } of genres(entry)) {
        if (!genreRatings.has(key)) genreRatings.set(key, []);
        genreRatings.get(key).push(rating);
      }
    }
    const creator = fold(entry.creator);
    if (!creator || !(rating >= 4 || entry.historical?.liked)) continue;
    if (!byCreator.has(creator)) byCreator.set(creator, []);
    byCreator.get(creator).push(entry);
  }
  const favoriteServices = new Set(services.map(fold));
  const serviceFilter = onlyMyServices && favoriteServices.size > 0;
  const pool = [];
  for (const entry of entries) {
    if (!nextCandidate(entry, kind)) continue;
    const settings = recommendation(entry);
    if (group && entry.kind !== "book" && !watchGroups(entry).some(name => fold(name) === group)) continue;
    const categories = genres(entry);
    const genreText = categories.map(({ key }) => key).join(" ");
    if (mood && mood !== "any" && !(settings.moods.length
      ? settings.moods.includes(mood) : byGenre[mood]?.test(genreText))) continue;
    const duration = length(entry);
    const listedServices = availableServices(entry);
    const onMyServices = entry.kind === "book" ? [] : listedServices.filter(name => favoriteServices.has(fold(name)));
    const similar = (byCreator.get(fold(entry.creator)) || [])
      .filter(previous => fold(previous.title) !== fold(entry.title))
      .sort((a, b) => (Number(b.rating) || 4) - (Number(a.rating) || 4))[0];
    const favoriteGenre = categories.map(({ key, name }) => {
      const ratings = genreRatings.get(key) || [];
      return { name, bonus: ratings.length >= 2 ? average(ratings) - overall : 0 };
    }).filter(({ bonus }) => bonus > 0.15).sort((a, b) => b.bonus - a.bonus)[0];
    const added = Date.parse(entry.imported_on || entry.created_at);
    const daysWaiting = Number.isFinite(added) ? Math.max(0, (now - added) / 86400000) : 0;
    const score = (settings.moods.includes(mood) ? 2 : 0) + (similar ? 2 : 0)
      + (favoriteGenre?.bonus || 0) * 2 + (onMyServices.length ? 1.5 : 0)
      + Math.min(daysWaiting / 365, 1)
      + (duration ? Math.min(duration / Math.min(minutes, 240), 1) : 0);
    pool.push({ entry, duration, onMyServices, services: listedServices, similar, favoriteGenre, daysWaiting, score });
  }
  function distinct(picks) {
    const seen = new Set();
    return picks.filter(({ entry }) => {
      const key = JSON.stringify([entry.kind, fold(entry.title), entry.release_year || null]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }
  const candidates = pool.sort((a, b) => b.score - a.score || a.entry.title.localeCompare(b.entry.title));
  const onService = item => !serviceFilter || item.entry.kind === "book" || item.onMyServices.length > 0;
  const withinTime = item => item.entry.kind === "book" || minutes === Infinity
    || (item.duration !== null && item.duration <= minutes);
  const fits = candidates.filter(withinTime);
  const matches = fits.filter(onService);
  if (matches.length || !candidates.length) return { picks: distinct(matches) };
  if (fits.length) return { picks: distinct(fits), note: "Nothing with a listed service of yours fits the time. Here are other matches." };

  const available = candidates.filter(onService);
  const closest = available.length ? available : candidates;
  const timed = closest.filter(item => item.duration !== null);
  const timeNote = timed.length ? "Nothing fits the time limit. These are the shortest options."
    : "Shelf doesn’t have lengths for these matches.";
  const serviceNote = !available.length ? " Your services aren’t listed for these titles." : "";
  return {
    picks: distinct(timed.length ? timed.sort((a, b) => a.duration - b.duration) : closest),
    note: timeNote + serviceNote,
  };
}
