// Sightings from social media: posts tagged #VeganSelectionBox on Bluesky and
// Mastodon. People post on their own accounts; the scheduled job collects the
// posts, and each build matches them to a chocolate, a shop and a price.
//
// Only networks that let anyone read hashtag posts are used. Instagram, Threads
// and Facebook need a Meta business account and App Review, and X charges for
// reading posts, so those aren't collected.

export const HASHTAG = 'VeganSelectionBox';
export const KEEP_DAYS = 120;

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '');
const words = (s) => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
// Words too common in chocolate names to tell products apart.
const COMMON = new Set(['vegan', 'chocolate', 'chocolates', 'choc', 'the', 'and', 'of', 'with', 'in', 'box', 'boxes', 'pack', 'selection', 'collection', 'mini', 'minis', 'dark', 'bar', 'bars']);

export const hasHashtag = (text) => new RegExp(`#${HASHTAG}\\b`, 'i').test(text || '');

// Plain text from Mastodon's HTML, plus the links in it.
export function fromHtml(html) {
  const links = [...String(html || '').matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const text = String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>\s*<p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, ' ')
    .trim();
  return { text, links };
}

// A post sharing a box built on the site, rather than a sighting in a shop: it
// links to the box builder, or says the poster built or packed a box. These go
// under "Boxes people built" and are never matched to one chocolate.
const BOX_LINK = /veganselectionbox\.co\.uk\/?#box\b/i;
export function isBoxPost(text, links = []) {
  if (links.some((l) => BOX_LINK.test(l)) || BOX_LINK.test(text || '')) return true;
  return /\b(built|made|packed|put together) (a|my|our|this) (vegan )?(selection )?box\b/.test(norm(text));
}

// The box link in a box post ("#box=rkrywuto2-b20", or the older "#box?p=…"),
// from its links first: Bluesky may shorten a long link in the text ("…/#box?p=bendic..."),
// which can't be opened.
export function boxHashOf(p) {
  for (const l of [...(p.links || []), p.text || '']) {
    const m = /veganselectionbox\.co\.uk\/?(#box[?=][^\s]+)/i.exec(l);
    if (m && !/(\.\.\.|…)$/.test(m[1])) return m[1].replace(/&amp;/g, '&');
  }
  return null;
}

// Which chocolate a post is about. A link to the product on this site wins;
// otherwise the post must name most of the product's distinctive words (and its
// brand), and one product must clearly match best.
export function matchProduct(text, chocolates, links = []) {
  for (const l of links) {
    const m = /#([a-z0-9-]+)\s*$/i.exec(l);
    if (m && chocolates.some((c) => c.id === m[1])) return m[1];
  }
  const tw = new Set(words(text));
  const compact = words(text).join('');
  const has = (w) => tw.has(w) || (w.length > 4 && compact.includes(w));
  const scored = chocolates
    .map((c) => {
      const name = words(c.name).filter((w) => !COMMON.has(w) && !/^\d+g?$/.test(w));
      if (!name.length) return { id: c.id, score: 0 };
      let score = name.filter(has).length / name.length;
      const brand = words(c.brand).filter((w) => !COMMON.has(w));
      if (brand.length && !brand.every(has)) score *= 0.5;
      return { id: c.id, score };
    })
    .sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  if (!best || best.score < 0.6) return null;
  if (next && next.score === best.score) return null; // e.g. "Whitakers creams": which flavour?
  return best.id;
}

// Which shop on the list a post names.
export function matchShop(text, shopNames) {
  const spaced = ` ${words(text).join(' ')} `;
  const compact = words(text).join('');
  const found = shopNames.filter((name) => {
    const w = words(name);
    if (!w.length) return false;
    return spaced.includes(` ${w.join(' ')} `) || (w.join('').length > 5 && compact.includes(w.join('')));
  });
  // Prefer the longest name ("Holland & Barrett" over a shorter one inside it).
  return found.sort((a, b) => b.length - a.length)[0] || null;
}

// A price in the post: £3.50, £3 or 99p.
export function matchPrice(text) {
  const t = String(text || '');
  const pounds = /£\s*(\d{1,3}(?:\.\d{1,2})?)\b/.exec(t);
  if (pounds) return Number(pounds[1]).toFixed(2);
  const pence = /\b(\d{1,2})p\b/i.exec(t);
  if (pence) return (Number(pence[1]) / 100).toFixed(2);
  return null;
}

// Posts from the latest collection merged into what was kept before, newest
// first, dropping anything older than KEEP_DAYS.
export function mergePosts(previous = [], fresh = [], now = Date.now()) {
  const byId = new Map();
  for (const p of [...previous, ...fresh]) byId.set(p.id, { ...byId.get(p.id), ...p });
  const cutoff = now - KEEP_DAYS * 864e5;
  return [...byId.values()]
    .filter((p) => Date.parse(p.created_at) >= cutoff && hasHashtag(p.text))
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 1000);
}

// Match collected posts to chocolates, shops and prices for the page.
export function matchPosts(posts, chocolates, shopNames, hidden = []) {
  const hide = new Set(hidden);
  return posts
    .filter((p) => !hide.has(p.url))
    .map((p) => ({ p, box: isBoxPost(p.text, p.links || []) }))
    .map(({ p, box }) => ({
      network: p.network,
      url: p.url,
      author: p.author,
      created_at: p.created_at,
      text: p.text.slice(0, 280),
      image: p.image || null,
      box,
      // The box's own link, so the page can open it: "#box?p=…".
      box_hash: box ? boxHashOf(p) : undefined,
      product: box ? null : matchProduct(p.text, chocolates, p.links || []),
      shop: matchShop(p.text, shopNames),
      price: matchPrice(p.text),
    }));
}

// ---------------------------------------------------------------------------
// Collecting (network)
// ---------------------------------------------------------------------------
const UA = 'VeganSelectionBox/1.0 (+hashtag collector)';

export async function fetchBluesky(env = process.env) {
  const q = new URLSearchParams({ q: `#${HASHTAG}`, sort: 'latest', limit: '100' });
  const get = (base, headers = {}) =>
    fetch(`${base}/xrpc/app.bsky.feed.searchPosts?${q}`, { headers: { accept: 'application/json', 'user-agent': UA, ...headers }, signal: AbortSignal.timeout(20000) });
  let res = await get('https://api.bsky.app');
  // Bluesky sometimes refuses search without a login; a free app password fixes that.
  if (!res.ok && env.BSKY_HANDLE && env.BSKY_APP_PASSWORD) {
    const s = await fetch('https://bsky.social/xrpc/com.atproto.server.createSession', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'user-agent': UA },
      body: JSON.stringify({ identifier: env.BSKY_HANDLE, password: env.BSKY_APP_PASSWORD }),
      signal: AbortSignal.timeout(20000),
    });
    if (!s.ok) throw new Error(`Bluesky login failed (HTTP ${s.status})`);
    const { accessJwt } = await s.json();
    res = await get('https://bsky.social', { authorization: `Bearer ${accessJwt}` });
  }
  if (!res.ok) throw new Error(`Bluesky search refused (HTTP ${res.status})${env.BSKY_HANDLE ? '' : '; add BSKY_HANDLE and BSKY_APP_PASSWORD secrets'}`);
  const { posts = [] } = await res.json();
  // The post's first picture, or a linked page's preview picture.
  const picture = (e) => {
    const img = e?.images?.[0] || e?.media?.images?.[0];
    if (img?.thumb) return { url: img.thumb, alt: img.alt || '' };
    const ext = e?.external || e?.media?.external;
    return ext?.thumb ? { url: ext.thumb, alt: '' } : null;
  };
  return posts.map((p) => {
    const links = [
      ...(p.record?.facets || []).flatMap((f) => (f.features || []).map((x) => x.uri).filter(Boolean)),
      p.embed?.external?.uri,
    ].filter(Boolean);
    return {
      id: `bsky:${p.uri}`,
      network: 'Bluesky',
      url: `https://bsky.app/profile/${p.author.handle}/post/${p.uri.split('/').pop()}`,
      author: `@${p.author.handle}`,
      text: p.record?.text || '',
      links,
      image: picture(p.embed),
      created_at: p.record?.createdAt || p.indexedAt,
    };
  });
}

export async function fetchMastodon(instance) {
  const res = await fetch(`https://${instance}/api/v1/timelines/tag/${HASHTAG}?limit=40`, {
    headers: { accept: 'application/json', 'user-agent': UA },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`${instance} refused (HTTP ${res.status})`);
  const statuses = await res.json();
  return statuses
    .filter((s) => !s.reblog)
    .map((s) => {
      const { text, links } = fromHtml(s.content);
      const media = (s.media_attachments || []).find((m) => m.preview_url && m.type !== 'audio');
      const card = s.card?.image;
      return {
        id: `mastodon:${s.uri}`,
        network: 'Mastodon',
        url: s.url || s.uri,
        author: `@${s.account?.acct?.includes('@') ? s.account.acct : `${s.account?.acct}@${instance}`}`,
        text,
        links,
        image: media ? { url: media.preview_url, alt: media.description || '' } : card ? { url: card, alt: '' } : null,
        created_at: s.created_at,
      };
    });
}
