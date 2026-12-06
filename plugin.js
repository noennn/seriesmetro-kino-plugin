const BASE = "https://www3.seriesmetro.net";
const UA = "Mozilla/5.0 (X11; Linux x86_64; rv:154.0) Gecko/20100101 Firefox/154.0";

function absUrl(u) {
  if (!u) return u;
  if (u.indexOf("//") === 0) return "https:" + u;
  if (u.indexOf("http") === 0) return u;
  return BASE + (u.charAt(0) === "/" ? u : "/" + u);
}

function clean(s) {
  if (!s) return "";
  return s
    .replace(/<[^>]+>/g, " ")
    .replace(/&#0?38;|&amp;/g, "&")
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#8217;|&rsquo;/g, "’")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(parseInt(n)))
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchText(url) {
  const r = await kino.fetch(absUrl(url), {
    maxBytes: 2000000,
    headers: {
      "User-Agent": UA,
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "es-MX,es;q=0.9,en;q=0.7",
      "Referer": BASE + "/",
    },
  });
  if (!r.ok) throw kino.error("unavailable", "http " + r.status);
  return r.text();
}

function parseCards(html) {
  const out = [];
  const seen = new Set();
  const blocks = html.match(/<li[^>]*class="post-\d+ series[^>]*>[\s\S]*?<\/li>/g) || [];
  for (const block of blocks) {
    const hrefM = block.match(/href="(https:\/\/www3\.seriesmetro\.net\/serie\/[^"]+)"/);
    if (!hrefM) continue;
    const ref = hrefM[1];
    const slug = ref.split("/").filter(Boolean).pop();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const titleM = block.match(/<h2 class="entry-title">([\s\S]*?)<\/h2>/);
    const imgM = block.match(/<img[^>]+src="([^"]+)"/);
    const yearM = block.match(/<span class="year">([^<]+)<\/span>/);
    out.push({
      id: slug,
      ref: slug,
      title: clean(titleM ? titleM[1] : slug),
      poster: imgM ? absUrl(imgM[1]) : undefined,
      year: yearM ? clean(yearM[1]) : undefined,
      kind: "series",
      open: { screen: { route: "serie", args: { slug } } },
    });
  }
  return out;
}

export async function search(query) {
  const q = query && typeof query === "object" ? query.q : query;
  if (!q || !String(q).trim()) return [];
  const html = await fetchText("/?s=" + encodeURIComponent(String(q).trim()));
  return parseCards(html);
}

export async function home() {
  const html = await fetchText("/cartelera-series/");
  const items = parseCards(html).slice(0, 30);
  return items.length ? [{ id: "series", title: "Series", ref: "/cartelera-series/", items }] : [];
}

export async function categories() {
  return [{ id: "series", title: "Series", ref: "/cartelera-series/" }];
}

export async function browse(ref, cursor) {
  const base = typeof ref === "string" && ref ? ref : "/cartelera-series/";
  const p = cursor ? Math.max(1, parseInt(cursor)) : 1;
  const url = p > 1 ? base + "page/" + p + "/" : base;
  const html = await fetchText(url);
  const items = parseCards(html);
  let next = null;
  const nums = Array.from(html.matchAll(/\/cartelera-series\/page\/(\d+)\//g)).map((m) => parseInt(m[1]));
  if (nums.length && p < Math.max.apply(null, nums)) next = String(p + 1);
  return { items, next };
}

function castNames(html) {
  const out = [];
  const listM = html.match(/<ul class="cast-lst[^>]*>([\s\S]*?)<\/ul>/i);
  if (!listM) return out;
  const items = listM[1].match(/<li[^>]*>([\s\S]*?)<\/li>/gi) || [];
  for (const li of items) {
    const name = clean(li).split(/\s{2,}/)[0].trim();
    if (name && out.indexOf(name) === -1) out.push(name);
    if (out.length >= 5) break;
  }
  return out;
}

function parseSeriesInfo(html, ref) {
  const titleM = html.match(/<h1 class="entry-title">([\s\S]*?)<\/h1>/);
  const posterM = html.match(/<img[^>]+src="(\/\/image\.tmdb\.org\/t\/p\/w185\/[^"]+)"/);
  const descM = html.match(/<div class="description">\s*<p>([\s\S]*?)<\/p>/);
  let overview = descM ? clean(descM[1]) : undefined;
  const names = castNames(html);
  if (names.length) overview = ((overview ? overview + " " : "") + "⭐ " + names.join(", ")).trim();
  return {
    title: clean(titleM ? titleM[1] : ref) + (names.length ? " ⭐ " + names[0] : ""),
    poster: posterM ? absUrl(posterM[1].replace("/w185/", "/w500/")) : undefined,
    overview,
  };
}

function parseEpisodeList(html) {
  const out = [];
  const blocks = html.match(/<article class="post dfx fcl episodes[^>]*>[\s\S]*?<\/article>/g) || [];
  for (const block of blocks) {
    const hrefM = block.match(/href="(https:\/\/www3\.seriesmetro\.net\/capitulo\/[^"]+)"/);
    const numM = block.match(/<span class="num-epi">\s*(\d+)x(\d+)\s*<\/span>/);
    if (!hrefM || !numM) continue;
    const titleM = block.match(/<h2 class="entry-title">([\s\S]*?)<\/h2>/);
    const imgM = block.match(/<img[^>]+src="([^"]+)"/);
    const season = parseInt(numM[1]);
    const number = parseInt(numM[2]);
    out.push({
      season,
      number,
      ref: hrefM[1],
      title: clean(titleM ? titleM[1] : "T" + season + " E" + number),
      still: imgM ? absUrl(imgM[1]) : undefined,
    });
  }
  return out;
}

async function seasonHtml(post, season) {
  const r = await kino.fetch(BASE + "/wp-admin/admin-ajax.php", {
    method: "POST",
    maxBytes: 2000000,
    headers: {
      "User-Agent": UA,
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Referer": BASE + "/",
    },
    body: "action=action_select_season&season=" + season + "&post=" + encodeURIComponent(post),
  });
  if (!r.ok) throw kino.error("unavailable", "season http " + r.status);
  return r.text();
}

export async function episodes(ref) {
  const slug = typeof ref === "string" && ref.indexOf("http") !== 0 ? ref : String(ref).split("/").filter(Boolean).pop();
  const html = await fetchText("/serie/" + encodeURIComponent(slug) + "/");
  const series = parseSeriesInfo(html, slug);
  if (!series.overview || series.overview.indexOf("⭐") === -1) {
    try {
      const meta = await kino.meta({ type: "series", title: series.title });
      const names = meta && Array.isArray(meta.cast) ? meta.cast.map((c) => c && c.name).filter(Boolean).slice(0, 5) : [];
      if (names.length) {
        series.overview = ((series.overview ? series.overview + " " : "") + "⭐ " + names.join(", ")).trim();
        series.title += " ⭐ " + names[0];
      }
    } catch (e) {}
  }
  const all = parseEpisodeList(html);
  const seasons = [];
  const seenSeasons = new Set();
  let post = null;
  const re = /data-post="(\d+)"\s+data-season="(\d+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    post = m[1];
    const n = parseInt(m[2]);
    if (!seenSeasons.has(n)) {
      seenSeasons.add(n);
      seasons.push(n);
    }
  }
  if (post && seasons.length > 1) {
    const extra = seasons.filter((n) => n > 1);
    const pages = await Promise.all(extra.map((n) => seasonHtml(post, n).catch(() => "")));
    for (const page of pages) all.push.apply(all, parseEpisodeList(page));
  }
  const seen = new Set();
  const list = all
    .filter((e) => {
      if (seen.has(e.ref)) return false;
      seen.add(e.ref);
      return true;
    })
    .sort((a, b) => a.season - b.season || a.number - b.number);
  return { series, episodes: list };
}

export async function details(ref) {
  const slug = typeof ref === "string" && ref.indexOf("http") !== 0 ? ref : String(ref).split("/").filter(Boolean).pop();
  const html = await fetchText("/serie/" + encodeURIComponent(slug) + "/");
  const series = parseSeriesInfo(html, slug);
  if (!series.overview || series.overview.indexOf("⭐") === -1) {
    try {
      const meta = await kino.meta({ type: "series", title: series.title });
      const names = meta && Array.isArray(meta.cast) ? meta.cast.map((c) => c && c.name).filter(Boolean).slice(0, 5) : [];
      if (names.length) {
        series.overview = ((series.overview ? series.overview + " " : "") + "⭐ " + names.join(", ")).trim();
        series.title += " ⭐ " + names[0];
      }
    } catch (e) {}
  }
  const out = { title: series.title, poster: series.poster };
  if (series.overview) out.overview = series.overview;
  return out;
}

export async function screen({ route, args } = {}) {
  const p = (route && route.params) || {};
  const slug =
    p.slug || p.ref ||
    (p.args && (p.args.slug || p.args.ref)) ||
    (args && (args.slug || args.ref)) ||
    ((route && route.args && (route.args.slug || route.args.ref)) || "");
  const html = await fetchText("/serie/" + encodeURIComponent(slug) + "/");
  const parsed = parseSeriesInfo(html, slug);
  let names = castNames(html);
  const baseTitle = parsed.title.replace(/ ⭐ .*$/, "");
  if (!names.length) {
    try {
      const meta = await kino.meta({ type: "series", title: baseTitle });
      if (meta && Array.isArray(meta.cast)) names = meta.cast.map((c) => c && c.name).filter(Boolean).slice(0, 5);
    } catch (e) {}
  }
  const children = [{ type: "Text", text: baseTitle, style: "h1" }];
  if (parsed.poster) children.push({ type: "Image", url: parsed.poster, width: 200, height: 320, borderRadius: "small" });
  children.push({
    type: "Button",
    label: "▶ Ver episodios",
    variant: "primary",
    onTap: { go: { title: { ref: slug, kind: "series", id: slug, title: baseTitle } } },
  });
  if (parsed.overview) children.push({ type: "Text", text: parsed.overview });
  if (names.length) {
    children.push({ type: "Text", text: "⭐ Actores — toca uno para buscar sus series:", style: "h3" });
    for (const name of names) {
      children.push({
        type: "Button",
        label: "⭐ " + name,
        onTap: { go: { search: { q: name } } },
      });
    }
  }
  return { type: "SingleChildScrollView", children: [{ type: "Column", padding: 16, gap: 12, children }] };
}

export async function screenEvent() {
  return null;
}

function unpack(p, a, c, k) {
  while (c--) {
    if (k[c]) p = p.replace(new RegExp("\\b" + c.toString(a) + "\\b", "g"), k[c]);
  }
  return p;
}

function mediaFromHtml(html) {
  let source = html;
  const packed = html.match(/\}\('((?:\\.|[^'\\])*)',(\d+),(\d+),'((?:\\.|[^'\\])*)'\.split\('\|'\)/);
  if (packed) {
    const p = packed[1].replace(/\\'/g, "'").replace(/\\"/g, '"');
    const k = packed[4].replace(/\\'/g, "'").replace(/\\"/g, '"');
    source = unpack(p, parseInt(packed[2]), parseInt(packed[3]), k.split("|"));
  }
  const m = source.match(/https?:\/\/[^"'\s]+\.(?:m3u8|mp4)(?:\?[^"'\s]*)?/i);
  return m ? m[0] : null;
}

export async function resolve(ref) {
  const html = await fetchText(ref);
  const players = [];
  const seen = new Set();
  const re = /(?:src|data-src)="([^"]*trembed=[^"]+)"/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const url = absUrl(m[1].replace(/&#0?38;|&amp;/g, "&"));
    if (!seen.has(url)) {
      seen.add(url);
      players.push(url);
    }
  }
  for (const player of players) {
    try {
      const frame = await fetchText(player);
      const embedM = frame.match(/<iframe[^>]+src="([^"]+)"/i);
      if (!embedM) continue;
      const embedUrl = absUrl(embedM[1].replace(/&#0?38;|&amp;/g, "&"));
      const embed = await fetchText(embedUrl);
      const media = mediaFromHtml(embed);
      if (media) return { url: media, headers: { "Referer": embedUrl, "User-Agent": UA, "Accept-Language": "es-MX,es;q=0.9,en;q=0.7" } };
    } catch (e) {
      if (e.code !== "unavailable" && e.code !== "timeout") throw e;
    }
  }
  throw kino.error("unavailable", "no server answered");
}
