// Builds the static site into _site/: copies site/ and writes data.json from
// the chocolate files plus the latest stock-check results.
//
//   npm run build      build once
//   npm run preview    build, then serve on http://localhost:8080
import { cp, mkdir, rm, writeFile, readFile, appendFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import yaml from 'js-yaml';
import { ROOT, loadChocolates, loadAvailability, loadShops, loadFlavours, mergePrice, mergeStock } from './lib.mjs';
import { HASHTAG, matchPosts } from './social.mjs';
import { pickedPost } from './picked.mjs';
import { assignCodes } from './codes.mjs';
import { fullName } from './report.mjs';
import { ALLERGENS, mergeAllergens } from './allergens.mjs';

export const SITE_URL = 'https://veganselectionbox.co.uk/';

const OUT = path.join(ROOT, '_site');

// Save a copy of each hashtag post's picture with the site, so the page shows it
// without contacting Bluesky or Mastodon. A picture that won't download is left out.
async function savePostImages(posts) {
  const dir = path.join(OUT, 'images', 'tagged');
  await mkdir(dir, { recursive: true });
  const exts = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
  await Promise.all(posts.map(async (p) => {
    const img = p.image;
    p.image = null;
    if (!/^https:\/\//.test(img?.url || '')) return;
    try {
      const res = await fetch(img.url, { signal: AbortSignal.timeout(15000) });
      const ext = exts[(res.headers.get('content-type') || '').split(';')[0].trim()];
      const buf = res.ok && ext ? Buffer.from(await res.arrayBuffer()) : null;
      if (!buf || buf.length < 200 || buf.length > 3e6) return;
      const file = `${createHash('sha1').update(img.url).digest('hex').slice(0, 16)}.${ext}`;
      await writeFile(path.join(dir, file), buf);
      p.image = { src: `images/tagged/${file}`, alt: String(img.alt || '').slice(0, 400) };
    } catch { /* offline or gone: no picture */ }
  }));
}

// Download each shop's own site icon so the page can show it without
// contacting anyone else. Any failure just means the page shows initials.
async function fetchIcons(domains) {
  const dir = path.join(OUT, 'icons');
  await mkdir(dir, { recursive: true });
  const icons = {};
  await Promise.all(
    domains.map(async (domain) => {
      // Some shops only have an icon under www. (morrisons.com has none, but
      // www.morrisons.com does), so that's tried when the bare domain has none.
      for (const host of [domain, `www.${domain}`]) {
        try {
          const res = await fetch(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`, {
            signal: AbortSignal.timeout(10000),
          });
          const type = res.headers.get('content-type') || '';
          // A 404 still sends an image: the generic globe, which isn't wanted.
          if (!res.ok || !type.startsWith('image/')) continue;
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length < 100) continue;
          const file = `${domain.replace(/[^a-z0-9.-]/gi, '_')}.png`;
          await writeFile(path.join(dir, file), buf);
          icons[domain] = `icons/${file}`;
          return;
        } catch {
          /* offline or blocked: try the next, then fall back to initials */
        }
      }
    }),
  );
  return icons;
}

async function build() {
  const chocolates = await loadChocolates();
  const { links, generated_at, next_check_at } = await loadAvailability();

  // Allergens from Open Food Facts (scripts/fetch-allergens.mjs), plus any typed in.
  let off = { products: {} };
  try { off = JSON.parse(await readFile(path.join(ROOT, 'data', 'allergens.json'), 'utf8')); } catch { /* not fetched yet */ }
  for (const c of chocolates) {
    c.allergen_info = mergeAllergens(c, off.products || {});
    for (const code of c.allergen_info.not_found) console.warn(`${c.id}: barcode ${code} isn't on Open Food Facts.`);
    for (const o of c.allergen_info.off) if (!o.has_info) console.warn(`${c.id}: barcode ${o.code} is on Open Food Facts without ingredients or allergens. Add them there from the pack.`);
    const clash = c.vegan !== 'check' && !c.flavours.some((f) => f.not_vegan) ? c.allergen_info.contains.filter((k) => k === 'milk' || k === 'eggs') : [];
    if (clash.length) console.warn(`${c.id}: listed as vegan, but its allergens say it contains ${clash.join(' and ')}. Check the pack.`);
  }

  // Only publish what the page needs for each link.
  const stock = {};
  const flavours = await loadFlavours();
  const flavourNames = new Set(flavours.map((f) => f.name));
  for (const c of chocolates) {
    for (const f of c.flavours) for (const k of [f.flavour, ...f.also].filter(Boolean)) if (!flavourNames.has(k)) console.warn(`${c.id}: flavour "${k}" isn't in content/flavours.yml.`);
    // A product named as dark chocolate should have the Dark chocolate flavour.
    if (/dark choc/i.test(fullName(c)) && !c.flavours.some((f) => [f.flavour, ...f.also].includes('Dark chocolate'))) console.warn(`${c.id}: its name says dark chocolate, but it doesn't have the Dark chocolate flavour (add it under Also tastes of).`);
    for (const s of c.shops) {
      const r = (s.url && s.auto_check && links[s.url]) || null;
      const prices = mergePrice(r, s);
      if (!r && !prices.price && !(s.stock && s.stock_seen)) continue;
      stock[s.key] = {
        // The checker's result, or stock typed in the editor when that's newer.
        ...mergeStock(r, s),
        // Status changes over time, so the page can chart stock history.
        history: (r?.history || []).slice(-20),
        ...prices,
      };
    }
  }

  for (const c of chocolates) {
    for (const s of c.shops) {
      if (s.price != null && !s.price_seen) console.warn(`${c.id}: ${s.shop} price £${s.price} has no "price seen" date, so it isn't used.`);
    }
  }

  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await cp(path.join(ROOT, 'site'), OUT, { recursive: true });
  // The price reader (report.html) reads pages with the stock checker's own code.
  for (const f of ['stock.mjs', 'report.mjs']) await cp(path.join(ROOT, 'scripts', f), path.join(OUT, f));

  const shopInfo = await loadShops(chocolates);
  const icons = process.argv.includes('--no-icons')
    ? {}
    : await fetchIcons([...new Set(Object.values(shopInfo).map((s) => s.domain).filter(Boolean))]);
  const shops = {};
  for (const [name, s] of Object.entries(shopInfo)) shops[name] = { website: s.website, domain: s.domain, icon: icons[s.domain] || null };

  // #VeganSelectionBox posts collected from social media, matched to products.
  let social = { posts: [] };
  try { social = JSON.parse(await readFile(path.join(ROOT, 'data', 'sightings.json'), 'utf8')); } catch { /* none collected yet */ }
  let socialFile = {};
  try { socialFile = yaml.load(await readFile(path.join(ROOT, 'content', 'social.yml'), 'utf8')) || {}; } catch { /* no file */ }
  const hidden = socialFile.hidden_posts || [];
  // Posts picked by hand, shown on the chocolates they mention.
  const picked = (socialFile.picked_posts || []).map((p) => pickedPost(p, chocolates.map((c) => c.id))).filter(Boolean);
  for (const p of picked) {
    if (p.unknown.length) console.warn(`Picked post ${p.url}: no chocolate called ${p.unknown.join(', ')}.`);
    if (p.bad_image) console.warn(`Picked post ${p.url}: its picture must be uploaded to the site (site/images), not linked from ${p.bad_image}.`);
    else if (p.image && !existsSync(path.join(ROOT, 'site', p.image.src))) {
      console.warn(`Picked post ${p.url}: no picture at site/${p.image.src}.`);
      p.image = null;
    }
    if (!p.chocolates.length && !p.box) console.warn(`Picked post ${p.url} isn't linked to any chocolate or marked as a whole box, so it doesn't show.`);
  }
  const matched = matchPosts(social.posts || [], chocolates, Object.keys(shopInfo), hidden);
  const posts = matched.filter((p) => p.product);
  // Posts sharing a box built on the site: the newest few, for the box builder.
  const boxes = matched.filter((p) => p.box).slice(0, 12);
  if (!process.argv.includes('--no-icons')) await savePostImages([...posts.slice(0, 200), ...boxes]);
  else for (const p of matched) p.image = null;
  const unmatched = matched.filter((p) => !p.product && !p.box);
  if (process.env.GITHUB_STEP_SUMMARY && unmatched.length) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, [
      `## #${HASHTAG} posts not matched to a chocolate`, '',
      'Add the product, or a clearer name, and they\'ll be matched on the next build.', '',
      ...unmatched.slice(0, 30).map((p) => `- [${p.author} on ${p.network}](${p.url}): ${p.text.replace(/\s+/g, ' ').slice(0, 140)}`), '',
    ].join('\n'));
  }

  await writeFile(
    path.join(OUT, 'data.json'),
    JSON.stringify({
      built_at: new Date().toISOString(),
      stock_checked_at: generated_at || null,
      stock_next_check_at: next_check_at || null,
      social: { hashtag: HASHTAG, checked_at: social.checked_at || null, sources: social.sources || {} },
      allergens: {
        list: ALLERGENS.map(({ key, label }) => ({ key, label })),
        checked_at: off.checked_at || null,
        source: 'Contains data from Open Food Facts (https://world.openfoodfacts.org), available under the Open Database License (https://opendatacommons.org/licenses/odbl/1-0/).',
      },
      // Shown as brand + name; "product" is the name in the file, without the brand.
      chocolates: chocolates.map((c) => ({ ...c, name: fullName(c), product: c.name })),
      stock, shops, flavours, posts, boxes,
      picked_posts: picked.filter((p) => p.chocolates.length || p.box).map(({ unknown, bad_image, ...p }) => p),
      // Short codes for box links (scripts/codes.mjs).
      codes: {
        chocolates: assignCodes(chocolates.map((c) => c.id), 4),
        shops: assignCodes([...Object.keys(shops), ...chocolates.flatMap((c) => c.shops.map((s) => s.shop))].filter(Boolean), 3),
        flavours: assignCodes(flavours.map((f) => f.name), 3),
      },
    }, null, 1),
  );
  // For search engines.
  await writeFile(path.join(OUT, 'robots.txt'), `User-agent: *\nAllow: /\nSitemap: ${SITE_URL}sitemap.xml\n`);
  await writeFile(path.join(OUT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${SITE_URL}</loc><lastmod>${new Date().toISOString().slice(0, 10)}</lastmod></url></urlset>\n`);
  console.log(
    `Built ${chocolates.length} chocolates into _site/ (${Object.keys(stock).length} links with stock or price data, ${posts.length} matched posts, ${boxes.length} box posts, ${Object.keys(icons).length} shop icons).`,
  );
}

await build();

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
  const port = Number(process.env.PORT) || 8080;
  createServer(async (req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = path.join(OUT, path.normalize(rel));
    if (!file.startsWith(OUT)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  }).listen(port, () => console.log(`Preview at http://localhost:${port}`));
}
