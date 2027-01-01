// Public headlines for My Day. No sports.
export const FEEDS = {
  local: [["KXCV Maryville", "https://www.kxcv.org/news.rss"]],
  missouri: [["Missouri Independent", "https://missouriindependent.com/feed/"], ["Missourinet", "https://www.missourinet.com/feed/"]],
  national: [["Fox News", "https://moxie.foxnews.com/google-publisher/politics.xml"], ["Fox News", "https://moxie.foxnews.com/google-publisher/us.xml"]],
};
const SPORT = /\b(sports?|football|basketball|baseball|softball|volleyball|soccer|hockey|golf|wrestling|nfl|nba|wnba|mlb|nhl|ncaa|super bowl|playoffs?|touchdown|quarterback|chiefs|royals|bearcats|spoofhounds?)\b/i;
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", ndash: "–", mdash: "—", hellip: "…" };
const text = (s: string) =>
  s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, c) => {
      if (c[0] !== "#") return NAMED[c.toLowerCase()] ?? m;
      const n = c[1] === "x" || c[1] === "X" ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }).trim();
const tag = (item: string, name: string) => text(item.match(new RegExp("<" + name + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + name + ">"))?.[1] ?? "");

export function parseFeed(xml: string, source: string) {
  return (xml.match(/<item[\s>][\s\S]*?<\/item>/g) ?? []).map((item) => {
    const cats = [...item.matchAll(/<category(?:\s[^>]*)?>([\s\S]*?)<\/category>/g)].map((m) => text(m[1]));
    return { source, title: tag(item, "title"), link: tag(item, "link"), when: Date.parse(tag(item, "pubDate")) || 0, about: cats.join(" ") };
  }).filter((x) => x.title && /^https?:\/\//i.test(x.link) && !SPORT.test(x.title + " " + x.about + " " + x.link.replace(/[\/_-]+/g, " ")))
    .map(({ about: _about, ...x }) => x);
}

export async function headlines() {
  const groups: Record<string, unknown[]> = {}, failed: string[] = [];
  await Promise.all(Object.entries(FEEDS).map(async ([group, feeds]) => {
    const lists = await Promise.all(feeds.map(async ([source, url]) => {
      try {
        const res = await fetch(url, { headers: { "User-Agent": "MyDay/1.0" }, signal: AbortSignal.timeout(15000) });
        if (!res.ok) throw new Error(String(res.status));
        return parseFeed(await res.text(), source);
      } catch (_e) {
        failed.push(source);
        return [];
      }
    }));
    const seen = new Set<string>();
    groups[group] = lists.flat().sort((a, b) => b.when - a.when).filter((x) => !seen.has(x.link) && !!seen.add(x.link)).slice(0, 8);
  }));
  return { groups, failed: [...new Set(failed)] };
}
