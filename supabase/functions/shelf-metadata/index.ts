const headers = {
  "Access-Control-Allow-Origin": "https://alexadc.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};
const reply = (data, status = 200) => Response.json(data, { headers, status });
const list = (value) => value == null ? [] : Array.isArray(value) ? value : [value];
const clean = (value, max = 350) => {
  const s = typeof value === "string" ? value : value?.value ?? "";
  return typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "";
};
const year = (s) => Number(String(s ?? "").match(/\b(?:1[0-9]{3}|20[0-9]{2}|21[0-9]{2})\b/)?.[0]) || null;
const count = (n, max) => Number.isInteger(Number(n)) && +n > 0 && +n <= max ? +n : null;
function image(value) {
  const item = list(value)[0];
  try {
    const url = new URL(typeof item === "object" ? item.url ?? item.contentUrl : item);
    return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2000 ? url.href : null;
  } catch { return null; }
}
const names = (value) => list(value).map(x => clean(x?.name ?? x)).filter(Boolean);
const genres = (value) => [...new Set(list(value).map(x => clean(x, 65)).filter(Boolean))].slice(0, 18);

function identify(text) {
  const u = new URL(text);
  if (!["https:", "http:"].includes(u.protocol) || u.username || u.password || u.port) throw Error();
  const host = u.hostname.replace(/^www\./, "");
  const p = u.pathname;
  let m;
  if (host === "openlibrary.org" && (m = p.match(/^\/((?:works\/OL\d+W|books\/OL\d+M|isbn\/[\dXx-]{10,17}))(?=\/|\.json|$)/))) {
    return { book: "/" + m[1].replace(/-/g,""), url: "https://openlibrary.org/" + m[1] };
  }
  if (/^(?:smile\.)?amazon\.(?:com|es|co\.uk|de|fr|it|ca|com\.au|co\.jp)$/.test(host)
      && (m = p.match(/\/(?:dp|gp\/product)\/(\d{9}[\dXx])(?=\/|$)/))) {
    return { book: "/isbn/" + m[1].toUpperCase(), url: "https://www." + host.replace(/^smile\./,"") + "/dp/" + m[1] };
  }
  if (host === "goodreads.com" && (m = p.match(/^\/book\/show\/(\d+[.\w-]{0,180})\/?$/))) {
    return { key: "goodreads:" + m[1].match(/^\d+/)[0], url: "https://www.goodreads.com/book/show/" + m[1], kind: "book" };
  }
  if (host === "boxd.it" && (m = p.match(/^\/([A-Za-z0-9]{2,20})\/?$/))) {
    return { key: "letterboxd-short:" + m[1], url: "https://boxd.it/" + m[1], kind: "film" };
  }
  if (host === "letterboxd.com" && (m = p.match(/^\/film\/([\w-]{1,140})\/?$/))) {
    return { key: "letterboxd:" + m[1], url: "https://letterboxd.com/film/" + m[1] + "/", kind: "film" };
  }
  if (host === "justwatch.com" && (m = p.match(/^\/([a-z]{2})\/(movie|pelicula|film|filme|tv-show|serie|série|tv-series)\/([\w-]{1,140})\/?$/))) {
    return { key: "justwatch:" + m[2] + ":" + m[3], url: "https://www.justwatch.com/" + m.slice(1).join("/"), kind: /^(movie|pelicula|film|filme)$/.test(m[2]) ? "film" : "series" };
  }
  throw Error();
}

async function remote(input, max = 3_000_000) {
  const first = new URL(input);
  let url = first;
  const signal = AbortSignal.timeout(8500);
  for (let n = 0; n < 4; n++) {
    const response = await fetch(url, { signal, redirect: "manual", headers: {
      "Accept": "application/json,text/html;q=0.9,*/*;q=0.8",
      "Accept-Language": "en-US,en;q=0.8",
      "User-Agent": "AlexOS-Shelf/1.0 (https://alexadc.github.io/projects/shelf/)",
    } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) break;
      url = new URL(location, url);
      const letterboxd = first.hostname === "boxd.it" && url.origin === "https://letterboxd.com"
        && /^\/film\/[\w-]+\/?$/.test(url.pathname);
      if ((url.origin !== first.origin && !letterboxd) || url.username || url.password) break;
      continue;
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error("Provider returned HTTP " + response.status);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        size += value.byteLength;
        if (size > max) throw Error("Provider response is too large");
        text += decoder.decode(value, { stream: true });
      }
    } finally { await reader.cancel().catch(() => {}); }
  }
  throw Error("Provider redirect was unavailable");
}

const ol = async (path) => JSON.parse(await remote("https://openlibrary.org" + path + ".json", 500_000));
const olExtra = (path, rule) => rule.test(path ?? "") ? ol(path).catch(() => null) : Promise.resolve(null);
async function openBook(source) {
  const edition = await ol(source.book);
  const related = await olExtra(edition.works?.[0]?.key, /^\/works\/OL\d+W$/);
  const work = related ?? edition;
  const people = await Promise.all(list(edition.authors ?? work.authors).slice(0, 5).map(a =>
    olExtra(a.key ?? a.author?.key, /^\/authors\/OL\d+A$/)));
  const cover = [...list(edition.covers), ...list(work.covers)].find(n => Number.isInteger(n) && n > 0);
  const key = work.key?.match(/^\/works\/(OL\d+W)$/)?.[1] ?? edition.key?.match(/^\/books\/(OL\d+M)$/)?.[1];
  if (!key) throw Error("Missing Open Library ID");
  const editionYear = year(edition.publish_date);
  const firstYear = year(work.first_publish_date);
  return {
    source_key: "openlibrary:" + key, kind: "book", title: clean(edition.title ?? work.title),
    creator: clean(names(people.filter(Boolean)).join(", ")), release_year: editionYear ?? firstYear,
    pages: count(edition.number_of_pages, 100000), length_minutes: null, genres: genres(work.subjects),
    description: clean(work.description ?? edition.description, 8000),
    cover_url: cover ? "https://covers.openlibrary.org/b/id/" + cover + "-L.jpg?default=false" : null,
  };
}

function findData(html, kind) {
  const accepted = kind === "book" ? ["Book"] : ["Movie", "TVSeries", "TVMiniSeries"];
  const inspect = (v) => {
    for (const x of list(v)) {
      if (!x || typeof x !== "object") continue;
      if (list(x["@type"]).some(t => accepted.includes(String(t).split("/").at(-1))) && x.name) return x;
      const nested = x["@graph"] && inspect(x["@graph"]);
      if (nested) return nested;
    }
  };
  for (const [, json] of html.matchAll(/<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try {
      const data = inspect(JSON.parse(json.trim().replace(/^\/\*[\s\S]*?\*\//,"").replace(/\/\*\s*\]\]>\s*\*\//g,"").replace(/^<!--|-->$/g,"").trim()));
      if (data) return data;
    } catch { /* A page can include multiple structured-data blocks. */ }
  }
  throw Error("The page did not return usable catalog metadata");
}
const plain = (value, max) => typeof value === "string"
  ? clean(value.replace(/<[^>]*>/g, " ").replace(/&(amp|quot|apos|#39|nbsp|lt|gt);/g, (_, e) => ({amp:"&",quot:'"',apos:"'","#39":"'",nbsp:" ",lt:"<",gt:">"})[e]), max)
  : clean(value, max);
async function page(source) {
  const html = await remote(source.url);
  const data = findData(html, source.kind);
  const duration = String(data.duration ?? "").match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?$/);
  const meta = data.datePublished ?? data.dateCreated ?? data.startDate ?? list(data.releasedEvent)[0]?.startDate
    ?? html.match(/<a\b[^>]*href=["']\/films\/year\/(\d{4})\//i)?.[1];
  const poster = source.key.startsWith("justwatch:")
    ? html.match(/https?:\/\/images\.justwatch\.com\/poster\/\d+\/(?:s\d+|[a-z0-9]+)\/[^\s"'<>\\,&]+/i)?.[0]
    : null;
  const scrapedGenres = source.key.startsWith("letterboxd")
    ? [...html.matchAll(/<a\b[^>]*href=["']\/films\/genre\/[^"']+["'][^>]*>([^<]+)<\/a>/gi)].map(m => plain(m[1], 65)) : [];
  const type = list(data["@type"]).some(x => /TV(?:Mini)?Series$/.test(x)) ? "series" : source.kind;
  let creator = names(type === "book" ? data.author : data.director ?? data.creator).join(", ");
  if (!creator && source.key.startsWith("letterboxd")) {
    creator = [...html.matchAll(/<a\b[^>]*href=["']\/director\/[^"']+["'][^>]*>([^<]+)<\/a>/gi)]
      .slice(0, 5).map(m => plain(m[1], 100)).filter((name, i, all) => all.indexOf(name) === i).join(", ");
  }
  return {
    source_key: source.key.startsWith("letterboxd-short:") && /^https:\/\/letterboxd\.com\/film\/[\w-]+\/?$/.test(data.url ?? "")
      ? "letterboxd:" + new URL(data.url).pathname.split("/")[2] : source.key,
    kind: type, title: plain(data.name),
    creator: plain(creator), release_year: year(meta),
    description: plain(data.description, 8000), cover_url: image(data.image) ?? image(poster),
    genres: genres(data.genre ?? scrapedGenres), pages: count(data.numberOfPages, 100000),
    length_minutes: duration ? count(60 * +(duration[1] ?? 0) + +(duration[2] ?? 0), 10000) : null,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);
  let source;
  try {
    const body = await req.text();
    if (body.length > 4096) throw Error();
    const { url } = JSON.parse(body);
    if (typeof url !== "string" || url.length > 1000) throw Error();
    source = identify(url.trim());
  } catch {
    return reply({ error: "Use an Open Library, Amazon book ISBN, Goodreads, Letterboxd or JustWatch item link." }, 400);
  }
  try {
    const data = await (source.book ? openBook(source) : page(source));
    if (!data.title) throw Error("Missing title");
    return reply({ ...data, source_url: source.url });
  } catch (error) {
    console.error(source.url.split("/")[2], error.message);
    return reply({ error: "Shelf couldn’t read this listing. Try a link for the same title from another catalog." }, 422);
  }
});