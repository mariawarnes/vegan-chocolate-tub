(() => {
  'use strict';

  // ---------------------------------------------------------------------------
  // Rules (the only fixed numbers on the page)
  // ---------------------------------------------------------------------------
  const DAY = 864e5;
  const HOUR = 36e5;
  // Stock is checked weekly in the season (1 Oct – 15 Jan) and monthly otherwise,
  // so a result stays current until a little after the next check is due.
  const inSeason = (t) => { const d = new Date(t); return d.getUTCMonth() >= 9 || (d.getUTCMonth() === 0 && d.getUTCDate() <= 15); };
  const FRESH_FOR = (inSeason(Date.now()) ? 9 : 35) * DAY;
  const SEEN_FOR = 21 * DAY;   // something added with a date counts as seen for three weeks
  const HISTORY_DAYS = 30;     // span of the history charts
  const FOILS = ['#b8283a', '#6b2c91', '#d18a12', '#1f7a6d', '#2456a8', '#c4501d', '#a3266f', '#3f7d24', '#8c6a12'];

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const unique = (xs) => [...new Set(xs)];
  // Symbols are shown, words are read: screen readers say "north east arrow" for ↗.
  const NEW_TAB = '<span aria-hidden="true"> ↗</span><span class="sr-only"> (opens in a new tab)</span>';
  const WARN = '<span aria-hidden="true">⚠ </span>';
  const arrow = (dir) => `<span aria-hidden="true">${dir === 'down' ? '↓' : '↑'}</span><span class="sr-only">${dir === 'down' ? 'down' : 'up'}</span>`;

  // Redrawing replaces the controls, so put keyboard focus back on the control
  // with the same id or data attributes, instead of dropping it to the page.
  function focusKey(el) {
    if (!el || el === document.body) return null;
    if (el.id) return `#${CSS.escape(el.id)}`;
    const attrs = Object.entries(el.dataset);
    if (!attrs.length) return null;
    return `${el.tagName.toLowerCase()}${attrs.map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}="${v.replace(/["\\]/g, '\\$&')}"]`).join('')}`;
  }
  function restoreFocus(key, fallback) {
    // Nothing was focused before (first load): leave focus alone.
    if (!key || (document.activeElement && document.activeElement !== document.body)) return;
    const el = (key && document.querySelector(key)) || (fallback && document.querySelector(fallback));
    if (el && !el.disabled) el.focus({ preventScroll: true });
  }
  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  const now = Date.now();
  const ms = (iso) => (iso ? Date.parse(iso.length === 10 ? `${iso}T00:00:00` : iso) : NaN);

  // ---------------------------------------------------------------------------
  // Dates
  // ---------------------------------------------------------------------------
  function ago(iso) {
    const d = now - ms(iso);
    if (!Number.isFinite(d)) return '';
    const h = Math.round(d / 36e5);
    if (h < 1) return 'just now';
    if (h < 24) return `${h}h ago`;
    const days = Math.round(h / 24);
    if (days < 30) return `${days}d ago`;
    return fmtDate(iso, true);
  }
  const isoOf = (t) => new Date(t).toISOString();
  const fmtDate = (iso, year) =>
    new Date(ms(iso)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) });
  function seenText(at) {
    if (/^\d{4}$/.test(at)) return at;
    if (/^\d{4}-\d{2}$/.test(at)) return new Date(`${at}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const days = Math.floor((now - ms(at)) / DAY);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days} days ago`;
    return fmtDate(at, true);
  }

  // ---------------------------------------------------------------------------
  // Data
  // ---------------------------------------------------------------------------
  let data = { chocolates: [], stock: {}, shops: {}, posts: [], social: {} };
  const postsFor = (c) => (data.posts || []).filter((p) => p.product === c.id);
  const pickedFor = (c) => (data.picked_posts || []).filter((p) => p.chocolates.includes(c.id));
  // Posts newest first, whichever kind: picked posts have a date (a day, a month
  // or a year), hashtag posts a time. A post with no date goes last.
  const postWhen = (p) => String(p.created_at || p.date || '');
  const newestFirst = (xs) => [...xs].sort((a, b) => postWhen(b[0]).localeCompare(postWhen(a[0])));
  // Set up by the box builder: opens a picked post's chocolates as a box.
  let buildFromPost = () => {};
  const hashtag = () => `#${data.social?.hashtag || 'VeganSelectionBox'}`;

  // State of one shop entry, straight from the latest check results.
  const LINK = {
    in_stock:     { label: 'In stock',             tone: 'good', glyph: '✓' },
    out_of_stock: { label: 'Out of stock',         tone: 'bad',  glyph: '✕' },
    gone:         { label: 'Product page removed', tone: 'bad',  glyph: '✕' },
    blocked:      { label: 'Shop blocked the check', tone: 'warn', glyph: '!' },
    error:        { label: 'Page failed to load',  tone: 'warn', glyph: '!' },
    unknown:      { label: 'Page gave no stock info', tone: 'warn', glyph: '!' },
    stale:        { label: 'No recent result',     tone: 'warn', glyph: '!' },
    unchecked:    { label: 'Not checked yet',      tone: 'none', glyph: '·' },
    nolink:       { label: 'No product link',      tone: 'none', glyph: '·' },
    manual:       { label: 'Not auto-checked',     tone: 'none', glyph: '·' },
    // No current stock result, but a price from the last week (typed in, or read
    // with the price reader): the link's data is up to date.
    priced:       { label: 'Price up to date',     tone: 'good', glyph: '✓', tally: 'priced' },
  };
  const PRICE_CURRENT_FOR = 7 * DAY;

  function linkState(s) {
    const st = stockState(s);
    if (['in_stock', 'out_of_stock', 'gone'].includes(st.kind)) return st;
    const rec = data.stock[s.key || s.url];
    if (rec?.price && now - ms(rec.price.at) < PRICE_CURRENT_FOR) return { kind: 'priced', r: st.r || rec, price: rec.price };
    return st;
  }
  function stockState(s) {
    // Stock typed in the editor counts for any link, even one with no page to check.
    const hand = data.stock[s.key || s.url];
    if (hand?.by_hand && now - ms(hand.last_known.at) < FRESH_FOR) return { kind: hand.last_known.status, r: hand };
    if (!s.url) return { kind: 'nolink' };
    if (!s.auto_check) return { kind: 'manual' };
    const r = data.stock[s.url];
    if (!r || !r.checked_at) return { kind: 'unchecked' };
    const lk = r.last_known;
    if (lk && now - ms(lk.at) < FRESH_FOR) return { kind: lk.status, r };
    if (['blocked', 'error', 'unknown'].includes(r.status)) return { kind: r.status, r };
    return { kind: 'stale', r };
  }

  // Product-level status: the strongest current evidence wins.
  const STATUS = {
    in_stock: { label: 'In stock online', short: 'In stock', rank: 0, tone: 'good' },
    seen:     { label: 'Seen in a shop',  short: 'Seen',     rank: 1, tone: 'seen' },
    out:      { label: 'Out of stock online', short: 'Out of stock', rank: 2, tone: 'bad' },
    no_data:  { label: 'No current data', short: 'No data',  rank: 3, tone: 'none' },
    online: { label: 'Online only: not sold in high street shops', short: 'Online only', rank: 4, tone: 'gone' },
    discontinued: { label: 'Discontinued: no longer made', short: 'Discontinued', rank: 5, tone: 'disc' },
  };

  // The latest dated sighting: the "last seen" date typed in the editor, or a price
  // typed with the date it was seen on a shop's page (it was listed there that day).
  // Posts tagged with the hashtag count too: "posted" rather than "added".
  function sighting(c) {
    const typed = c.last_seen ? { at: c.last_seen, where: c.seen_where || '' } : null;
    // A price read off a page that said out of stock that day (or since) isn't a
    // sighting: out of stock as reported with the price, or as the checker found.
    const outSince = (s) => {
      if (s.stock === 'out' && s.stock_seen && s.stock_seen >= s.price_seen) return true;
      const k = data.stock[s.key || s.url]?.last_known;
      return !!k && ['out_of_stock', 'gone'].includes(k.status) && k.at.slice(0, 10) >= s.price_seen;
    };
    const priced = c.shops.filter((s) => s.price != null && s.price_seen && !outSince(s)).map((s) => ({ at: s.price_seen, shop: s.shop }));
    const posted = postsFor(c).map((p) => ({ at: p.created_at.slice(0, 10), shop: p.shop }));
    const dates = [typed?.at, ...priced.map((p) => p.at), ...posted.map((p) => p.at)].filter(Boolean).sort();
    if (!dates.length) return null;
    const at = dates.pop();
    const where = typed && typed.at === at ? typed.where : '';
    const list = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0]);
    // Shops that had a price that day, unless the typed note already names them.
    const shops = unique(priced.filter((p) => p.at === at).map((p) => p.shop)).filter((sh) => !where.includes(sh));
    const postShops = unique(posted.filter((p) => p.at === at && p.shop).map((p) => p.shop)).filter((sh) => !where.includes(sh) && !shops.includes(sh));
    // Only from hashtag posts when nothing typed in the editor or read off a shop page says so.
    const onlyPosts = !(typed && typed.at === at) && !shops.length;
    return {
      at,
      how: onlyPosts ? 'posted' : 'added',
      where: [where, shops.length ? `${list(shops)} website${shops.length > 1 ? 's' : ''}` : '', postShops.length ? list(postShops) : ''].filter(Boolean).join(' · '),
    };
  }

  function evidence(c) {
    const links = c.shops.map((s) => ({ s, st: linkState(s) }));
    const tracked = links.filter((l) => l.s.url && l.s.auto_check);
    const by = (kinds) => links.filter((l) => kinds.includes(l.st.kind));
    const inStock = by(['in_stock']);
    const out = by(['out_of_stock', 'gone']);
    const failed = by(['blocked', 'error', 'unknown', 'stale']);
    const unchecked = by(['unchecked']);
    const offline = by(['nolink', 'manual']);
    const times = (f) => tracked.map((l) => data.stock[l.s.url]?.[f]).filter(Boolean).sort();
    const lastChecked = times('checked_at').pop() || null;
    const lastInStock = times('last_in_stock_at').pop() || null;
    const firstTracked = tracked.map((l) => data.stock[l.s.url]?.history?.[0]?.at).filter(Boolean).sort()[0] || null;
    const seen = sighting(c);
    const seenRecent = !!seen && /^\d{4}-\d{2}-\d{2}$/.test(seen.at) && now - ms(seen.at) < SEEN_FOR;

    const status = c.discontinued ? 'discontinued' : c.online_only ? 'online' : inStock.length ? 'in_stock' : seenRecent ? 'seen' : out.length ? 'out' : 'no_data';
    const names = (ls) => unique(ls.map((l) => l.s.shop)).join(', ');
    let detail;
    if (status === 'discontinued') detail = `No longer made${seen ? ` · last seen ${seenText(seen.at)}` : ''}`;
    else if (status === 'online') detail = 'Sold online, not in high street shops';
    else if (status === 'in_stock') detail = `${inStock.length} of ${plural(tracked.length, 'tracked link')} · ${names(inStock)} · checked ${ago(lastChecked)}`;
    else if (status === 'seen') detail = `${seen.how} ${seenText(seen.at)}${seen.where ? ` · ${seen.where}` : ''}`;
    else if (status === 'out') detail = `${out.length} of ${plural(tracked.length, 'tracked link')} · ${lastInStock ? `last in stock ${fmtDate(lastInStock)}` : `not in stock since checks began${firstTracked ? ` ${fmtDate(firstTracked)}` : ''}`}`;
    else {
      const parts = [];
      if (!links.length) parts.push('no shops recorded');
      if (unchecked.length) parts.push(`${plural(unchecked.length, 'link')} not checked yet`);
      if (failed.length) parts.push(`${names(failed)}: ${LINK[failed[0].st.kind].label.toLowerCase()}`);
      if (offline.length) parts.push(`${names(offline)}: no checkable link`);
      detail = parts.join(' · ');
    }
    return { status, detail, links, tracked, inStock, out, failed, unchecked, offline, lastChecked, lastInStock, firstTracked };
  }

  // Most recent of: the date typed in the editor, and the last time a link was in stock.
  function lastSeen(c) {
    const ev = c._ev;
    const auto = ev.lastInStock ? { at: ev.lastInStock.slice(0, 10), where: ev.links.find((l) => data.stock[l.s.url]?.last_in_stock_at === ev.lastInStock)?.s.shop, auto: true } : null;
    const manual = sighting(c);
    if (!auto || !manual) return auto || manual;
    return auto.at.slice(0, manual.at.length) >= manual.at ? auto : manual;
  }

  const piecesOf = (c) => c.pieces_per_pack ?? (c.flavours.length && c.flavours.every((f) => f.qty != null) ? c.flavours.reduce((n, f) => n + f.qty, 0) : null);
  // Pieces per pack known but not how many of each flavour: when the pieces left
  // over divide evenly between the flavours without a count, each gets an equal
  // share (12 pieces, 4 flavours: 3 each). Marked as worked out, not from the pack.
  function splitEvenly(c) {
    const open = c.flavours.filter((f) => f.qty == null);
    if (!c.pieces_per_pack || !open.length || c.flavours.length < 2) return;
    const left = c.pieces_per_pack - c.flavours.reduce((n, f) => n + (f.qty || 0), 0);
    if (left <= 0 || left % open.length) return;
    for (const f of open) { f.qty = left / open.length; f.qty_even = true; }
  }

  // ---------------------------------------------------------------------------
  // Prices: read from each shop link by the stock checker
  // ---------------------------------------------------------------------------
  const money = (n, currency = 'GBP') =>
    new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(n);

  const today = new Date(now).toISOString().slice(0, 10);
  const LOYALTY = { Tesco: 'Clubcard', "Sainsbury's": 'Nectar', Boots: 'Advantage Card', Morrisons: 'More Card', Waitrose: 'myWaitrose' };
  const memberLabel = (shop) => `with ${LOYALTY[shop] || 'loyalty card'}`;

  // A count in a size's own description: "200g carton (11 pieces)", "5 pack, 53g",
  // "5 x 53g", "28g pack (2 balls)". Weights ("400g") aren't counts.
  const sizeCount = (size) => {
    const m = /(?:^|[^\dg.])(\d+)[\s-]*(?:x\b|×|pieces?\b|pcs\b|pack\b|balls?\b|bars?\b|chocolates\b|truffles\b|coins\b)/i.exec(size || '');
    return m ? Number(m[1]) : null;
  };
  const sizeKey = (z) => String(z || '').toLowerCase().replace(/\s+/g, '');

  // Pieces in the pack this link sells: its own count; the product's (pieces per
  // pack, or the flavour quantities added up) when it comes in one size; the
  // count in the size this link sells; or the count every size this shop could
  // sell has. A size that names a shop ("300g gift tower (Boots)") is that
  // shop's, so a link at another shop sells one of the others.
  // A pack's pieces: as recorded under Packs, or named in its size ("6-piece pack").
  const packPieces = (c, size) => (c.packs || []).find((p) => p.size === size)?.pieces ?? sizeCount(size);
  function linkPieces(s, c) {
    if (s.pieces != null) return s.pieces;
    if (c.sizes.length <= 1) return piecesOf(c) ?? sizeCount(c.sizes[0]);
    const sold = s.size && c.sizes.find((z) => sizeKey(z).includes(sizeKey(s.size)) || sizeKey(s.size).includes(sizeKey(z)));
    if (sold) return packPieces(c, sold) ?? sizeCount(s.size);
    const names = (z) => Object.keys(data.shops || {}).filter((shop) => sizeKey(z).includes(sizeKey(shop)));
    const here = c.sizes.filter((z) => names(z).includes(s.shop));
    const possible = here.length ? here : c.sizes.filter((z) => !names(z).some((shop) => shop !== s.shop));
    const counts = possible.map((z) => packPieces(c, z));
    if (counts.length && counts.every((n) => n != null && n === counts[0])) return counts[0];
    return sizeCount(s.size);
  }

  // Grams in a size: "200g carton" 200, "1.2kg" 1200, "5 x 53g" 265.
  const sizeGrams = (size) => {
    const z = String(size || '');
    const unit = (u) => (u.toLowerCase() === 'kg' ? 1000 : 1);
    const multi = /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g)\b/i.exec(z);
    if (multi) return Math.round(Number(multi[1]) * Number(multi[2]) * unit(multi[3]));
    const m = /(\d+(?:\.\d+)?)\s*(kg|g)\b/i.exec(z);
    return m ? Math.round(Number(m[1]) * unit(m[2])) : null;
  };
  // Grams in the pack this link sells: the link's own size, the product's only
  // size, or the weight every size this shop could sell has (as for pieces).
  function linkGrams(s, c) {
    const own = sizeGrams(s.size);
    if (own) return own;
    if (c.sizes.length <= 1) return sizeGrams(c.sizes[0]);
    const names = (z) => Object.keys(data.shops || {}).filter((shop) => sizeKey(z).includes(sizeKey(shop)));
    const here = c.sizes.filter((z) => names(z).includes(s.shop));
    const possible = here.length ? here : c.sizes.filter((z) => !names(z).some((shop) => shop !== s.shop));
    const gs = possible.map(sizeGrams);
    return gs.length && gs.every((g) => g != null && g === gs[0]) ? gs[0] : null;
  }
  const weightText = (g) => (g >= 1000 ? `${(g / 1000).toFixed(2).replace(/\.?0+$/, '')}kg` : `${g}g`);

  function linkPrice(s, c) {
    const r = data.stock[s.key || s.url];
    if (!r?.price) return null;
    const hist = r.price_history || [];
    const prev = hist.length > 1 ? hist[hist.length - 2] : null;
    const recent = r.price_changed_at && now - ms(r.price_changed_at) < HISTORY_DAYS * DAY;
    const offerEnds = r.price.offer_ends || '';
    const offerOver = offerEnds && offerEnds < today;
    const pieces = c ? linkPieces(s, c) : null;
    return {
      s, r,
      amount: r.price.amount,
      currency: r.price.currency,
      was: offerOver ? null : r.price.was ?? null,
      member: r.price.member ?? null,
      offerEnds,
      offerOver,
      at: r.price.at,
      // Current if read in the last week, or the shop said the offer runs until a later date.
      fresh: !offerOver && (now - ms(r.price.at) < FRESH_FOR || (offerEnds && offerEnds >= today)),
      prev,
      delta: prev && recent ? r.price.amount - prev.amount : 0,
      pieces,
      perPiece: pieces ? r.price.amount / pieces : null,
      grams: c ? linkGrams(s, c) : null,
    };
  }

  // Cheapest current price (older prices only if there's nothing current),
  // price per piece when the product has a single pack size, and recent moves.
  function priceInfo(c) {
    const rows = c.shops.map((s) => linkPrice(s, c)).filter(Boolean);
    const current = rows.filter((x) => x.fresh);
    const pool = current.length ? current : rows;
    const best = pool.length ? pool.reduce((a, b) => (b.amount < a.amount ? b : a)) : null;
    const perPiece = best?.perPiece ?? null;
    const offers = rows.filter((x) => x.fresh && x.was);
    const drop = rows.filter((x) => x.delta < 0).sort((a, b) => a.delta - b.delta)[0] || null;
    const rise = rows.filter((x) => x.delta > 0).sort((a, b) => b.delta - a.delta)[0] || null;
    const varies = unique(pool.map((x) => x.amount)).length > 1;
    return { rows, best, isCurrent: !!current.length, perPiece, drop, rise, varies, offers };
  }

  function priceLine(c) {
    const p = c._price;
    if (!p.best) return '';
    const b = p.best;
    const move = p.drop
      ? `<span class="pchg" title="${esc(`${p.drop.s.shop}: was ${money(p.drop.prev.amount)} until ${fmtDate(p.drop.r.price_changed_at)}`)}">${arrow('down')} ${money(-p.drop.delta)}</span>`
      : p.rise
        ? `<span class="pchg" title="${esc(`${p.rise.s.shop}: was ${money(p.rise.prev.amount)} until ${fmtDate(p.rise.r.price_changed_at)}`)}">${arrow('up')} ${money(p.rise.delta)}</span>`
        : '';
    const was = b.was && b.fresh ? ` <s class="was"><span class="sr-only">was </span>${money(b.was)}</s>` : '';
    const offer = b.was && b.fresh ? `<span class="pchg offer" title="${esc(b.offerEnds ? `Offer until ${fmtDate(b.offerEnds, true)}` : 'On offer')}">Offer${b.offerEnds ? ` to ${esc(fmtDate(b.offerEnds))}` : ''}</span>` : '';
    const member = b.member ? ` <span class="muted">· ${money(b.member)} ${esc(memberLabel(b.s.shop))}</span>` : '';
    return `<span class="price-line">${p.varies ? 'From ' : ''}<b class="price">${money(b.amount, b.currency)}</b>${was} <span class="muted">${esc(b.s.shop)}${b.s.size ? ` (${esc(b.s.size)})` : ''}${p.isCurrent ? '' : ` · ${esc(ago(b.at))}`}</span>${member}${p.perPiece != null ? ` <span class="muted">· ${money(p.perPiece)} a piece</span>` : ''}${offer}${move}</span>`;
  }

  const VEGAN = {
    mixed: { label: 'Some flavours not vegan', short: 'Some not vegan', cls: 'notvegan', words: 'some flavours not vegan non-vegan mixed' },
    certified: { label: 'Labelled vegan', short: 'Labelled', cls: 'vegan', words: 'labelled vegan certified' },
    accidentally: { label: 'Vegan ingredients, not labelled', short: 'By ingredients', cls: 'accidental', words: 'accidentally vegan ingredients' },
    check: { label: 'Vegan status not verified', short: 'Not verified', cls: 'check', words: 'unverified not verified check' },
  };
  const ALCOHOL = {
    no: { label: 'No alcohol', short: 'No' },
    some: { label: 'Some contain alcohol', short: 'Some' },
    yes: { label: 'Contains alcohol', short: 'Yes' },
  };

  // ---------------------------------------------------------------------------
  // Shop icons: the shop's own site icon when the build could fetch it
  // ---------------------------------------------------------------------------
  const SHOP_COLOURS = ['#5b3a8c', '#1f6f68', '#9a4a1c', '#2c5aa0', '#7a2840', '#4f6b1f', '#8a6a12', '#3b4a6b', '#a0372f'];
  function initials(name) {
    const ws = name.replace(/\(.*?\)/g, '').replace(/['’]s\b/g, '').split(/[^A-Za-z0-9]+/).filter((w) => w && !/^(and|the|of)$/i.test(w));
    if (ws.length === 1) return ws[0].slice(0, 2).replace(/^./, (x) => x.toUpperCase());
    return ws.slice(0, 3).map((w) => w[0].toUpperCase()).join('');
  }
  function shopColour(name) {
    let h = 0;
    for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return SHOP_COLOURS[h % SHOP_COLOURS.length];
  }
  // kind: one link's check result, or a list of { kind, size } when the shop
  // sells several packs: one icon for the shop, with a badge for each pack.
  function shopIcon(name, kind, size = '') {
    const info = data.shops[name] || {};
    const each = (Array.isArray(kind) ? kind : kind ? [{ kind }] : []).map((x) => ({ ...x, st: LINK[x.kind] }));
    const tones = each.map((x) => x.st.tone);
    // The ring says whether the shop has it at all: any pack in stock is good.
    const tone = !tones.length ? '' : ['good', 'warn', 'bad', 'none'].find((t) => tones.includes(t) && (t !== 'bad' || tones.every((u) => u === 'bad' || u === 'none')));
    const face = info.icon
      ? `<img src="${esc(info.icon)}" alt="" loading="lazy">`
      : `<span class="mono" style="--shop:${shopColour(name)}">${esc(initials(name))}</span>`;
    const title = !each.length ? name
      : each.length === 1 ? `${name}: ${each[0].st.label}`
      : `${name}: ${each.map((x, i) => `${x.size || `pack ${i + 1}`} ${x.st.label.toLowerCase()}`).join(', ')}`;
    // With a check result the icon is the only place that says it, so it's an image
    // with a name. Without one it always sits next to the shop's name: decoration.
    const a11y = each.length ? `role="img" aria-label="${esc(title)}"` : 'aria-hidden="true"';
    const glyphs = each.map((x) => `<span class="glyph tone-${x.st.tone}">${x.st.glyph}</span>`).join('');
    return `<span class="shop-icon ${size} ${tone ? `tone-${tone}` : ''}" title="${esc(title)}" ${a11y}>${face}${glyphs ? `<span class="glyphs" aria-hidden="true">${glyphs}</span>` : ''}</span>`;
  }

  // Flavours come from the shared list in content/flavours.yml, so the same
  // flavour adds up across products. "detail" is the product's own name for it.
  let FLAVOUR_ICON = {};
  let FLAVOUR_ORDER = [];
  const flavourIcon = (name) => FLAVOUR_ICON[name] || '';
  // A row's flavours: its flavour, and any others the same pieces have.
  const rowTags = (f) => [f.flavour, ...(f.also || [])].filter(Boolean);
  const flavourText = (f) => (f.detail ? `${rowTags(f).join(' + ')} (${f.detail})` : rowTags(f).join(' + '));
  const byFlavourOrder = (a, b) => {
    const i = FLAVOUR_ORDER.indexOf(a), j = FLAVOUR_ORDER.indexOf(b);
    return (i < 0 ? 999 : i) - (j < 0 ? 999 : j) || a.localeCompare(b);
  };
  // One product's flavours grouped by shared flavour: qty adds up when every entry has one.
  // Flavours in a product that aren't vegan (their reason is in not_vegan).
  const nonVegan = (c) => c.flavours.filter((f) => f.not_vegan);
  const nonVeganText = (c) => nonVegan(c).map((f) => `${f.detail || f.flavour} (${f.not_vegan.toLowerCase()})`).join(', ');
  function nonVeganBanner(c) {
    if (!nonVegan(c).length) return '';
    return `<div class="nv-banner" role="note"><span class="nv-icon" aria-hidden="true">⚠</span><span><b>Not all of this is vegan.</b> ${esc(nonVeganText(c))}. Take those out before the rest go in the selection box.</span></div>`;
  }
  function flavourStack(c) {
    if (c._stack) return c._stack;
    const m = new Map();
    for (const f of c.flavours) {
      for (const k of rowTags(f)) {
        if (!m.has(k)) m.set(k, { name: k, qty: 0, known: true, details: [] });
        const g = m.get(k);
        if (f.qty == null) g.known = false;
        else g.qty += f.qty;
        if (f.detail) g.details.push(f.detail);
      }
    }
    for (const g of m.values()) if (!g.known) g.qty = null;
    return (c._stack = new Map([...m.entries()].sort((a, b) => byFlavourOrder(a[0], b[0]))));
  }
  // Solid, the three kinds of filled, and Crunchy: from the vegan pieces, like flavours.
  function textures(c) {
    if (c._tex) return c._tex;
    const has = new Set(c.flavours.filter((f) => !f.not_vegan).flatMap((f) => f.texture || []));
    return (c._tex = TEXTURES.filter((t) => has.has(t)));
  }
  const TEXTURES = ['Solid', 'Soft filled', 'Chewy filled', 'Liquid filled', 'Crunchy'];
  // One letter each for box links.
  const TEXTURE_CODES = { Solid: 's', 'Soft filled': 'f', 'Chewy filled': 'c', 'Liquid filled': 'l', Crunchy: 'k' };
  // The flavours with vegan pieces: what the flavour filter, the box and swaps go by.
  // A flavour only in pieces that aren't vegan (not_vegan filled in) doesn't count.
  function veganStack(c) {
    if (c._vstack) return c._vstack;
    const vegan = new Set(c.flavours.filter((f) => !f.not_vegan).flatMap(rowTags));
    return (c._vstack = new Map([...flavourStack(c)].filter(([k]) => vegan.has(k))));
  }
  // The packs, as "200g carton, 11 pieces · 400g carton". With none recorded,
  // the pieces worked out from the flavours.
  function packsText(c, pieces) {
    const packs = (c.packs || []).filter((p) => p.size || p.pieces);
    if (!packs.length) return pieces != null ? `${plural(pieces, 'piece')} <span class="muted">(sum of flavours)</span>` : '—';
    return packs.map((p) => esc([p.size, p.pieces && sizeCount(p.size) !== p.pieces ? plural(p.pieces, 'piece') : ''].filter(Boolean).join(', '))).join(' · ');
  }
  const flavourBadge = (name, extra = '') => {
    const icon = flavourIcon(name);
    return icon ? `<span class="ficon" title="${esc(name + extra)}" role="img" aria-label="${esc(name + extra)}">${icon}</span>` : `<span class="ftext" title="${esc(name + extra)}">${esc(name)}</span>`;
  };
  const stackText = (c) => [...flavourStack(c).values()].map((g) => `${g.name}${g.qty != null ? ` ×${g.qty}` : ''}`).join(', ');

  // ---------------------------------------------------------------------------
  // Search
  // ---------------------------------------------------------------------------
  const words = (s) =>
    String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
  const compact = (s) => words(s).join('');

  // Every searchable field of a product, as words and run-together text.
  function buildIndex(c) {
    const ev = c._ev;
    const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
    const fields = {
      name: [c.name],
      brand: [c.brand],
      flavour: c.flavours.flatMap((f) => [...rowTags(f), f.detail, ...(f.not_vegan ? [] : f.texture || [])]),
      size: [...c.sizes, ...c.shops.map((s) => s.size), c.pieces_per_pack ? `${c.pieces_per_pack} pieces` : ''],
      shop: c.shops.flatMap((s) => [s.shop, initials(s.shop || ''), data.shops[s.shop]?.domain || '', host(s.url)]),
      status: [STATUS[ev.status].label, STATUS[ev.status].short],
      // Problems with individual links (blocked, removed, not checked) are searchable too.
      check: ev.links.filter((l) => !['in_stock', 'out_of_stock'].includes(l.st.kind)).map((l) => LINK[l.st.kind].label),
      vegan: [VEGAN[c.vegan].words, nonVegan(c).length ? `${VEGAN.mixed.words} ${nonVegan(c).map((f) => f.not_vegan).join(' ')}` : ''],
      alcohol: [c.contains_alcohol === 'no' ? '' : 'contains alcohol alcoholic liqueur'],
      seen: [c.seen_where, c.last_seen],
      notes: [c.notes],
      price: [
        c._price.best ? 'has price' : 'no price yet',
        c._price.drop ? 'price drop dropped cheaper down' : '',
        c._price.rise ? 'price rise rose dearer up' : '',
        c._price.offers.length ? 'offer deal sale reduced' : '',
      ],
    };
    const idx = {};
    for (const [k, vals] of Object.entries(fields)) {
      const kept = vals.filter(Boolean);
      idx[k] = { words: words(kept.join(' | ')), compact: kept.map(compact) };
    }
    idx.all = { words: Object.values(idx).flatMap((f) => f.words), compact: Object.values(idx).flatMap((f) => f.compact) };
    idx.amount = c._price.best?.amount ?? null;
    return idx;
  }

  const FIELDS = ['name', 'brand', 'flavour', 'size', 'shop', 'status', 'check', 'vegan', 'alcohol', 'seen', 'notes', 'price'];
  const FIELD_ALIASES = { flavor: 'flavour', flavours: 'flavour', shops: 'shop', store: 'shop', sizes: 'size', is: 'status', stock: 'status', where: 'seen', cost: 'price', prices: 'price' };
  const VALUE_ALIASES = {
    status: { in: 'in stock', instock: 'in stock', out: 'out of stock', oos: 'out of stock', none: 'no data', nodata: 'no data', unknown: 'no data' },
    vegan: { labelled: 'labelled', labeled: 'labelled', yes: 'labelled', accidental: 'accidentally', unverified: 'unverified', no: 'unverified' },
    alcohol: { yes: 'contains alcohol', some: 'contains alcohol' },
    price: { none: 'no price', no: 'no price', unpriced: 'no price', any: 'has price', yes: 'has price', priced: 'has price', down: 'drop', up: 'rise', deal: 'offer', sale: 'offer' },
  };

  function parseQuery(q) {
    const terms = [];
    for (const m of q.matchAll(/(-?)(?:([a-z]+):)?(?:"([^"]+)"|(\S+))/gi)) {
      let field = (m[2] || '').toLowerCase();
      field = FIELD_ALIASES[field] || field;
      let value = (m[3] ?? m[4] ?? '').trim();
      if (!value) continue;
      if (field && !FIELDS.includes(field)) {
        value = `${m[2]}:${value}`;
        field = '';
      }
      let neg = m[1] === '-';
      // "alcohol:no" / "alcohol:free" means "does not contain alcohol".
      if (field === 'alcohol' && /^(no|none|free|0)$/i.test(value)) {
        neg = !neg;
        value = 'contains alcohol';
      }
      value = VALUE_ALIASES[field]?.[value.toLowerCase()] || value;
      // price:<5  price:>=2.50  price:2-4  price:3 (up to £3)
      const num = field === 'price' && value.replace(/£/g, '').match(/^(<=?|>=?)?(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?$/);
      terms.push({
        neg, field: field || 'all', value, words: words(value), compact: compact(value),
        num: num ? { op: num[3] ? 'range' : num[1] || '<=', a: Number(num[2]), b: Number(num[3]) } : null,
      });
    }
    return terms;
  }

  // Exact rule: every word of the term starts a word in the field, or the
  // run-together term appears inside a run-together field value.
  function termMatches(idx, t) {
    if (t.num) {
      const a = idx.amount;
      if (a == null) return false;
      const { op, a: x, b: y } = t.num;
      return op === 'range' ? a >= x && a <= y : op === '<' ? a < x : op === '<=' ? a <= x : op === '>' ? a > x : a >= x;
    }
    const f = idx[t.field];
    if (!f || !t.compact) return true;
    if (t.words.every((w) => f.words.some((x) => x.startsWith(w)))) return true;
    return f.compact.some((x) => x.includes(t.compact));
  }

  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }
  const fuzzyLimit = (w) => (w.length >= 8 ? 2 : w.length >= 4 ? 1 : 0);
  function fuzzyMatches(idx, t) {
    const f = idx[t.field];
    return t.words.every((w) => {
      const k = fuzzyLimit(w);
      return k && f.words.some((x) => editDistance(w, x, k) <= k || editDistance(w, x.slice(0, w.length), k) <= k);
    });
  }

  // ---------------------------------------------------------------------------
  // Facets (filter chips with live counts)
  // ---------------------------------------------------------------------------
  const PRICE_FACET = { offer: 'On offer', drop: `Dropped, last ${HISTORY_DAYS}d`, rise: `Went up, last ${HISTORY_DAYS}d`, priced: 'Has a price', unpriced: 'No price yet' };
  // Allergens, from Open Food Facts or typed in from the pack. A chocolate is only
  // "free from" an allergen when its list is known and doesn't have it; with
  // "may contain" left out too, its may-contain list must be known and clear.
  const ALLERGEN_KEYS = () => (data.allergens?.list || []).map((a) => a.key);
  const allergenLabel = (k) => data.allergens?.list.find((a) => a.key === k)?.label || k;
  const allergenText = (keys) => keys.map(allergenLabel).join(', ');
  function freeFrom(c, k, traces = state.traces) {
    const a = c.allergen_info;
    if (!a?.contains_known || a.contains.includes(k)) return false;
    return !traces || (a.may_contain_known && !a.may_contain.includes(k));
  }
  const allergensKnown = (c, traces = state.traces) => !!c.allergen_info?.contains_known && (!traces || !!c.allergen_info.may_contain_known);

  const FACETS = [
    { key: 'status', label: 'Stock', values: (c) => [c._ev.status], name: (v) => STATUS[v].short, order: Object.keys(STATUS) },
    { key: 'shop', label: 'Shop', values: (c) => unique(c.shops.map((s) => s.shop).filter(Boolean)), icon: true },
    { key: 'flavour', label: 'Flavour', values: (c) => [...veganStack(c).keys()], sortBy: byFlavourOrder, icon: 'flavour' },
    { key: 'texture', label: 'Texture', values: textures, order: ['Solid', 'Soft filled', 'Chewy filled', 'Liquid filled', 'Crunchy'] },
    { key: 'brand', label: 'Brand', values: (c) => (c.brand ? [c.brand] : []) },
    { key: 'vegan', label: 'Vegan', values: (c) => [c.vegan, ...(nonVegan(c).length ? ['mixed'] : [])], name: (v) => VEGAN[v].short, order: Object.keys(VEGAN) },
    {
      key: 'price', label: 'Price',
      values: (c) => [c._price.offers.length ? 'offer' : '', c._price.drop ? 'drop' : '', c._price.rise ? 'rise' : '', c._price.best ? 'priced' : 'unpriced'].filter(Boolean),
      name: (v) => PRICE_FACET[v], order: Object.keys(PRICE_FACET),
    },
    { key: 'alcohol', label: 'Alcohol', values: (c) => [c.contains_alcohol], name: (v) => ALCOHOL[v].short, order: Object.keys(ALCOHOL) },
    // Free from: every allergen picked must be absent (not any of them).
    { key: 'free', label: 'Free from', all: true, values: (c) => ALLERGEN_KEYS().filter((k) => freeFrom(c, k)), name: allergenLabel, get order() { return ALLERGEN_KEYS(); } },
  ];

  const state = { q: '', sort: 'stock', view: 'cards', filtersOpen: false, traces: false, filters: Object.fromEntries(FACETS.map((f) => [f.key, new Set()])) };

  function passesFacets(c, except) {
    return FACETS.every((f) => {
      const on = state.filters[f.key];
      if (f.key === except || !on.size) return true;
      const vs = f.values(c);
      return f.all ? [...on].every((v) => vs.includes(v)) : vs.some((v) => on.has(v));
    });
  }

  function runSearch() {
    const terms = parseQuery(state.q);
    const fuzzyUsed = [];
    // A term that matches nothing anywhere falls back to close spellings, and the page says so.
    for (const t of terms) {
      if (t.neg || t.num) continue;
      t.fuzzy = !data.chocolates.some((c) => termMatches(c._idx, t)) && data.chocolates.some((c) => fuzzyMatches(c._idx, t));
      if (t.fuzzy) fuzzyUsed.push(t.value);
    }
    const textMatch = (c) => terms.every((t) => (t.neg ? !termMatches(c._idx, t) : t.fuzzy ? fuzzyMatches(c._idx, t) : termMatches(c._idx, t)));
    return { textMatch, fuzzyUsed };
  }

  // ---------------------------------------------------------------------------
  // Sorting
  // ---------------------------------------------------------------------------
  const byName = (a, b) => a.name.localeCompare(b.name);
  const SORTS = {
    stock: (a, b) => STATUS[a._ev.status].rank - STATUS[b._ev.status].rank || b._ev.inStock.length - a._ev.inStock.length || byName(a, b),
    name: byName,
    recent: (a, b) => (lastSeen(b)?.at || '').localeCompare(lastSeen(a)?.at || '') || byName(a, b),
    checked: (a, b) => (b._ev.lastChecked || '').localeCompare(a._ev.lastChecked || '') || byName(a, b),
    shops: (a, b) => b.shops.length - a.shops.length || byName(a, b),
    pieces: (a, b) => (piecesOf(b) ?? -1) - (piecesOf(a) ?? -1) || byName(a, b),
    price: (a, b) => (a._price.best?.amount ?? Infinity) - (b._price.best?.amount ?? Infinity) || byName(a, b),
    perpiece: (a, b) => (a._price.perPiece ?? Infinity) - (b._price.perPiece ?? Infinity) || byName(a, b),
  };

  // ---------------------------------------------------------------------------
  // Rendering: facets
  // ---------------------------------------------------------------------------
  function renderFacets(textMatch) {
    const html = FACETS.map((f) => {
      let pool = data.chocolates.filter((c) => textMatch(c) && passesFacets(c, f.key));
      // For Free from, a chip's number is what's left with it added to the ones picked.
      if (f.all && state.filters[f.key].size) pool = pool.filter((c) => [...state.filters[f.key]].every((v) => f.values(c).includes(v)));
      const counts = new Map();
      for (const c of data.chocolates) for (const v of f.values(c)) counts.set(v, 0);
      for (const c of pool) for (const v of f.values(c)) counts.set(v, counts.get(v) + 1);
      const label = (v) => (f.name ? f.name(v) : v);
      const values = f.order
        ? f.order.filter((v) => counts.has(v))
        : f.sortBy
          ? [...counts.keys()].sort(f.sortBy)
          : [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || String(label(a)).localeCompare(label(b)));
      const chips = values
        .map((v) => {
          const on = state.filters[f.key].has(v);
          const n = counts.get(v);
          return `<button type="button" class="fchip-btn ${on ? 'on' : ''}" data-facet="${f.key}" data-value="${esc(v)}" aria-pressed="${on}" ${!n && !on ? 'disabled' : ''}>${f.icon === 'flavour' ? (flavourIcon(v) ? `<span aria-hidden="true">${flavourIcon(v)}</span>` : '') : f.icon ? shopIcon(v, null, 'tiny') : ''}${esc(label(v))}<span class="n">${n}</span></button>`;
        })
        .join('');
      // Free from: also leave out "may contain", and how many have no information.
      const extra = f.key === 'free'
        ? `<label class="check facet-check"><input type="checkbox" id="filter-traces" ${state.traces ? 'checked' : ''}> Also leave out “may contain”</label>
           <p class="muted small facet-note">${(() => { const unknown = data.chocolates.filter((c) => !allergensKnown(c)).length; return unknown ? `${unknown} of ${data.chocolates.length} chocolates have no allergen information yet, so they're left out when this is used. ` : ''; })()}From the pack or Open Food Facts; it can be wrong or out of date. Always check the pack. ${OFF_CREDIT}</p>`
        : '';
      return `<div class="facet${f.key === 'free' ? ' facet-free' : ''}"><span class="facet-label">${f.label}</span><div class="facet-chips">${chips}</div>${extra}</div>`;
    }).join('');
    const activeCount = FACETS.reduce((n, f) => n + state.filters[f.key].size, 0);
    $('#facets').innerHTML = `<details class="facet-box" ${state.filtersOpen ? 'open' : ''}>
        <summary>Filters${activeCount ? ` <span class="n">${activeCount} on</span>` : ''}</summary>
        <div class="facet-rows">${html}</div>
      </details>${activeCount || state.q ? '<button type="button" class="clear" id="clear-all">Clear search and filters</button>' : ''}`;
  }

  // ---------------------------------------------------------------------------
  // Rendering: products
  // ---------------------------------------------------------------------------
  function statusPill(c) {
    const ev = c._ev;
    const s = STATUS[ev.status];
    return `<span class="status tone-${s.tone}"><span class="dot" aria-hidden="true"></span><span><span class="status-label">${esc(s.label)}</span>${ev.detail ? `<small>${esc(ev.detail)}</small>` : ''}</span></span>`;
  }

  // One icon per shop; a shop with several packs gets a badge for each.
  const shopStrip = (c) => {
    const by = new Map();
    for (const l of c._ev.links) {
      const shop = l.s.shop || 'Shop';
      if (!by.has(shop)) by.set(shop, []);
      by.get(shop).push({ kind: l.st.kind, size: l.s.size });
    }
    return [...by].map(([shop, xs]) => shopIcon(shop, xs.length > 1 ? xs : xs[0].kind)).join('');
  };

  // Cards stay minimal: brand and name, stock, price, flavour icons and shop icons.
  // Everything else is in the popup.
  function card(c) {
    const i = data.chocolates.indexOf(c);
    const st = STATUS[c._ev.status];
    const p = c._price;
    const flags = [
      c.contains_alcohol !== 'no' ? `<span class="flag" title="${ALCOHOL[c.contains_alcohol].label}" role="img" aria-label="${ALCOHOL[c.contains_alcohol].label}">🍸</span>` : '',
      c.vegan === 'check' ? `<span class="flag" title="${VEGAN.check.label}" role="img" aria-label="${VEGAN.check.label}">❓</span>` : '',
    ].join('');
    const price = p.best
      ? `<span class="mini-price"${c.discontinued ? ` title="Its last price, ${esc(fmtDate(p.best.at, true))}"` : ''}>${c.discontinued ? '<small>was</small> ' : p.varies ? '<small>from</small> ' : ''}<b>${money(p.best.amount, p.best.currency)}</b>${p.best.was && p.best.fresh ? ` <s class="was"><span class="sr-only">was </span>${money(p.best.was)}</s>` : ''}</span>`
      : '';
    const stack = [...flavourStack(c).values()];
    const flav = stack.length
      ? `<span class="mini-flavours">${stack.map((g) => flavourBadge(g.name, `${g.qty != null ? ` ×${g.qty}` : ''}${g.details.length ? `: ${g.details.join(', ')}` : ''}`)).join('')}</span>`
      : '';
    return `<button type="button" class="card compact mini" data-id="${esc(c.id)}" style="--foil:${FOILS[i % FOILS.length]}" aria-haspopup="dialog">
      <span class="card-body">
        <span class="title-row"><span><span class="name">${esc(c.name)}</span></span>${flags ? `<span class="flags">${flags}</span>` : ''}</span>
        <span class="mini-row"><span class="pill tone-${st.tone}" title="${esc(c._ev.detail)}"><span class="dot" aria-hidden="true"></span>${esc(st.short)}</span>${price}</span>
        ${flav}
        ${nonVegan(c).length ? `<span class="nv-pill" title="${esc(nonVeganText(c))}">${WARN}${nonVegan(c).length === 1 ? '1 flavour' : `${nonVegan(c).length} flavours`} not vegan</span>` : ''}
        <span class="shop-row">${c.shops.length ? shopStrip(c) : ''}</span>
      </span>
    </button>`;
  }

  function table(list) {
    // Name and prices sort low to high; everything else puts the most first.
    const dir = (sort) => (['name', 'price', 'perpiece'].includes(sort) ? 'ascending' : 'descending');
    const th = (label, sort, cls = '') => `<th scope="col" class="${cls}"${state.sort === sort ? ` aria-sort="${dir(sort)}"` : ''}>${sort ? `<button type="button" class="th-sort ${state.sort === sort ? 'on' : ''}" data-sort="${sort}">${label}</button>` : label}</th>`;
    return `<div class="table-wrap panel"><table class="data">
      <thead><tr>${th('Product', 'name')}${th('Stock', 'stock')}${th('Shops', 'shops')}${th('Last checked', 'checked')}${th('Last in stock / seen', 'recent')}${th('Price', 'price', 'num')}${th('Per piece', 'perpiece', 'num')}${th('Pieces', 'pieces', 'num')}<th scope="col">Flavours</th><th scope="col">Vegan</th><th scope="col">Alcohol</th></tr></thead>
      <tbody>${list
        .map((c) => {
          const seen = lastSeen(c);
          const ev = c._ev;
          // The whole row opens the popup for a mouse; the name is the button for everyone else.
          return `<tr data-id="${esc(c.id)}">
            <th scope="row"><button type="button" class="linkish t-name" data-id="${esc(c.id)}" aria-haspopup="dialog">${esc(c.name)}</button></th>
            <td>${statusPill(c)}</td>
            <td class="t-shops"><span class="shop-row">${c.shops.length ? shopStrip(c) : '—'}</span><span class="t-count">${ev.tracked.length ? `${ev.inStock.length}/${ev.tracked.length} links in stock` : 'no tracked links'}</span></td>
            <td>${ev.lastChecked ? esc(ago(ev.lastChecked)) : '—'}</td>
            <td>${seen ? `${esc(seenText(seen.at))}${seen.where ? `<br><span class="muted">${esc(seen.where)}</span>` : ''}` : '—'}</td>
            <td class="num">${c._price.best ? `${money(c._price.best.amount)}${c._price.best.was && c._price.best.fresh ? ` <s class="was"><span class="sr-only">was </span>${money(c._price.best.was)}</s>` : ''}${c._price.drop ? ` ${arrow('down')}` : c._price.rise ? ` ${arrow('up')}` : ''}<br><span class="muted">${esc(c._price.best.s.shop)}${c._price.isCurrent ? '' : `, ${esc(ago(c._price.best.at))}`}</span>` : '—'}</td>
            <td class="num">${c._price.perPiece != null ? money(c._price.perPiece) : '—'}</td>
            <td class="num">${piecesOf(c) ?? '—'}</td>
            <td>${c.flavours.length ? esc(stackText(c)) : '—'}</td>
            <td>${VEGAN[c.vegan].short}${nonVegan(c).length ? ` <span class="nv-text">${WARN}${esc(nonVeganText(c))} not vegan</span>` : ''}</td>
            <td>${ALCOHOL[c.contains_alcohol].short}</td>
          </tr>`;
        })
        .join('')}</tbody></table></div>`;
  }

  function shopView(list) {
    const groups = new Map();
    for (const c of list) {
      for (const l of c._ev.links) {
        const key = l.s.shop || 'Shop';
        if (state.filters.shop.size && !state.filters.shop.has(key)) continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ c, l });
      }
    }
    return `<div class="grid shops-grid">${[...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([shop, rows]) => {
        const tally = {};
        for (const r of rows) { const t = LINK[r.l.st.kind].tally || LINK[r.l.st.kind].tone; tally[t] = (tally[t] || 0) + 1; }
        const info = data.shops[shop] || {};
        const summary = [['good', 'in stock'], ['priced', 'with a current price', 'good'], ['bad', 'out'], ['warn', "couldn't check"], ['none', 'no data']]
          .filter(([t]) => tally[t])
          .map(([t, w, tone = t]) => `<span class="tally tone-${tone}"><span class="glyph-inline tone-${tone}" aria-hidden="true">${{ good: '✓', bad: '✕', warn: '!', none: '·' }[tone]}</span>${tally[t]} ${w}</span>`)
          .join('');
        return `<article class="card shop-group"><div class="card-body">
          <header class="shop-head">${shopIcon(shop, null, 'large')}<div><h3>${esc(shop)}</h3>${info.website ? `<a href="${esc(info.website)}" target="_blank" rel="noopener">${esc(info.domain)}${NEW_TAB}</a>` : '<span class="muted small">No website recorded</span>'}</div></header>
          <div class="tallies">${summary}</div>
          <div>${rows
            .sort((a, b) => STATUS[a.c._ev.status].rank - STATUS[b.c._ev.status].rank || byName(a.c, b.c))
            .map(({ c, l }) => {
              const st = LINK[l.st.kind];
              const lp = linkPrice(l.s, c);
              const when = `${lp ? ` · ${esc(money(lp.amount, lp.currency))}${lp.was && lp.fresh ? ` (was ${esc(money(lp.was))})` : ''}${lp.delta < 0 ? ` ${arrow('down')}` : lp.delta > 0 ? ` ${arrow('up')}` : ''}` : ''}${l.st.r?.checked_at ? ` · ${esc(ago(l.st.r.checked_at))}` : ''}`;
              const label = `<span class="glyph-inline tone-${st.tone}" aria-hidden="true">${st.glyph}</span>${esc(st.label)}${when}`;
              return `<div class="row"><button type="button" class="linkish" data-id="${esc(c.id)}" aria-haspopup="dialog">${esc(c.name)}${l.s.size ? ` <span class="muted">${esc(l.s.size)}</span>` : ''}</button>${l.s.url ? `<a class="row-status" href="${esc(l.s.url)}" target="_blank" rel="noopener"><span class="sr-only">${esc(c.name)} at ${esc(shop)}: </span>${label}${NEW_TAB}</a>` : `<span class="row-status">${label}</span>`}</div>`;
            })
            .join('')}</div>
        </div></article>`;
      })
      .join('')}</div>`;
  }

  // ---------------------------------------------------------------------------
  // Popup with everything known about one product
  // ---------------------------------------------------------------------------
  function segmentsOf(r) {
    const start = now - HISTORY_DAYS * DAY;
    const hist = (r?.history || []).map((h) => ({ t: ms(h.at), s: h.status }));
    const segs = [];
    hist.forEach((h, i) => {
      const from = Math.max(h.t, start);
      const to = i + 1 < hist.length ? hist[i + 1].t : now;
      if (to > from) segs.push({ from, to, s: h.s });
    });
    return { start, segs };
  }

  function linkTimeline(r) {
    const { start, segs } = segmentsOf(r);
    if (!segs.length) return '<span class="muted small">no history yet</span>';
    const W = 120, H = 10;
    const x = (t) => ((t - start) / (now - start)) * W;
    // The chart's tooltips need a mouse, so its label carries the same words.
    const said = segs.map((g) => `${LINK[g.s]?.label || g.s} ${fmtDate(isoOf(g.from))} to ${g.to >= now - 36e5 ? 'now' : fmtDate(isoOf(g.to))}`).join('; ');
    return `<svg class="timeline" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(`Last ${HISTORY_DAYS} days: ${said}`)}">
      <rect class="tl-bg" x="0" y="0" width="${W}" height="${H}" rx="2"/>
      ${segs.map((g) => `<rect class="tl tone-${LINK[g.s]?.tone || 'none'}" x="${x(g.from)}" y="0" width="${Math.max(0.8, x(g.to) - x(g.from))}" height="${H}" data-tip="${esc(`${LINK[g.s]?.label || g.s}: ${fmtDate(isoOf(g.from))} – ${g.to >= now - 36e5 ? 'now' : fmtDate(isoOf(g.to))}`)}"/>`).join('')}
    </svg>`;
  }

  function inStockShare(r) {
    const { segs } = segmentsOf(r);
    const total = segs.reduce((n, g) => n + g.to - g.from, 0);
    const good = segs.filter((g) => g.s === 'in_stock').reduce((n, g) => n + g.to - g.from, 0);
    return total ? Math.round((good / total) * 100) : null;
  }

  // Step chart of one link's price. All links of a product share the y-scale
  // so their lines can be compared.
  function priceChart(r, lo, hi) {
    const hist = (r?.price_history || []).map((h) => ({ t: ms(h.at), v: h.amount }));
    if (!hist.length) return '<span class="muted small">—</span>';
    if (hist.length < 2) return `<span class="muted small">one price so far, ${esc(fmtDate(isoOf(hist[0].t)))}</span>`;
    const start = Math.min(hist[0].t, now - HISTORY_DAYS * DAY);
    const W = 140, H = 30, pad = 4;
    const x = (t) => ((Math.max(t, start) - start) / (now - start || 1)) * W;
    const y = (v) => (hi === lo ? H / 2 : pad + ((hi - v) / (hi - lo)) * (H - 2 * pad));
    const segs = hist.map((h, i) => ({ from: h.t, to: i + 1 < hist.length ? hist[i + 1].t : now, v: h.v }));
    let d = '';
    segs.forEach((g, i) => { d += `${i ? 'V' : 'M'}${i ? y(g.v) : `${x(g.from)},${y(g.v)}`}H${x(g.to)}`; });
    const last = segs[segs.length - 1];
    return `<svg class="pricechart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Price since ${fmtDate(isoOf(hist[0].t))}: ${hist.map((h) => money(h.v)).join(', ')}`)}">
      <line class="grid" x1="0" x2="${W}" y1="${H - 1}" y2="${H - 1}"/>
      <path class="pline" d="${d}"/>
      <circle class="pdot" cx="${x(last.to)}" cy="${y(last.v)}" r="2.5"/>
      ${segs.map((g) => `<rect class="hit" x="${x(g.from)}" y="0" width="${Math.max(2, x(g.to) - x(g.from))}" height="${H}" data-tip="${esc(`${money(g.v)}: ${fmtDate(isoOf(g.from))} – ${g.to >= now - 36e5 ? 'now' : fmtDate(isoOf(g.to))}`)}"/>`).join('')}
    </svg>`;
  }

  function priceSection(c) {
    const p = c._price;
    if (!c.shops.some((s) => s.url) && !p.rows.length) return '<p class="muted">No prices yet.</p>';
    if (!p.rows.length) return '<p class="muted">No prices yet. They are read from each shop link at every check.</p>';
    const all = p.rows.flatMap((x) => (x.r.price_history || []).map((h) => h.amount));
    const lo = Math.min(...all), hi = Math.max(...all);
    const rows = c._ev.links
      .filter(({ s }) => s.url || linkPrice(s, c))
      .map(({ s }) => {
        const lp = linkPrice(s, c);
        const shop = `<span class="cell-shop">${shopIcon(s.shop || 'Shop', null, 'small')}<span>${esc(s.shop)}${s.size ? `<br><span class="muted small">${esc(s.size)}</span>` : ''}</span></span>`;
        if (!lp) return `<tr><th scope="row">${shop}</th><td colspan="6" class="muted">${s.auto_check ? 'No price found on this page yet' : 'No price yet'}</td></tr>`;
        const r = lp.r;
        const change = lp.prev && r.price_changed_at
          ? `${arrow(lp.amount < lp.prev.amount ? 'down' : 'up')} from ${money(lp.prev.amount)}<br><span class="muted small">${esc(fmtDate(r.price_changed_at))}</span>`
          : `<span class="muted">no change since ${esc(fmtDate(r.price_history?.[0]?.at || lp.at))}</span>`;
        return `<tr${lp === p.best ? ' class="best"' : ''}>
          <th scope="row">${shop}</th>
          <td class="num"><b>${money(lp.amount, lp.currency)}</b>${lp.was ? ` <s class="was"><span class="sr-only">was </span>${money(lp.was)}</s>` : ''}
            ${lp.member ? `<br><span class="small">${money(lp.member)} ${esc(memberLabel(s.shop))}</span>` : ''}
            ${lp.offerEnds ? `<br><span class="muted small">${lp.offerOver ? 'offer ended' : 'offer until'} ${esc(fmtDate(lp.offerEnds))}</span>` : ''}
            ${lp.fresh ? '' : `<br><span class="muted small">as of ${esc(ago(lp.at))}</span>`}
            <br><span class="muted small">${r.price.method === 'entered by hand' ? `added ${esc(fmtDate(lp.at))}` : `checked ${esc(fmtDate(lp.at))} · ${esc(METHOD[r.price.method] || r.price.method)}`}</span></td>
          <td class="num">${lp.perPiece != null ? money(lp.perPiece) : '—'}</td>
          <td class="num">${r.price_low ? `${money(r.price_low.amount)}<br><span class="muted small">${esc(fmtDate(r.price_low.at))}</span>` : '—'}</td>
          <td class="num">${r.price_high ? `${money(r.price_high.amount)}<br><span class="muted small">${esc(fmtDate(r.price_high.at))}</span>` : '—'}</td>
          <td>${change}</td>
          <td>${priceChart(r, lo, hi)}</td>
        </tr>`;
      })
      .join('');
    return `<div class="table-scroll" tabindex="0" role="region" aria-label="Prices by shop"><table class="data mini shops-table prices-table"><thead><tr><th scope="col">Shop</th><th scope="col" class="num">Price</th><th scope="col" class="num">Per piece</th><th scope="col" class="num">Lowest</th><th scope="col" class="num">Highest</th><th scope="col">Last change</th><th scope="col">Price over time</th></tr></thead><tbody>${rows}</tbody></table></div>
      ${c.sizes.length > 1 && p.rows.some((x) => x.perPiece == null) ? '<p class="muted small">Per piece needs the piece count of that pack, because this product comes in more than one size.</p>' : ''}`;
  }

  const METHOD = { 'structured data': 'structured data', 'meta tags': 'meta tags', 'page data': 'page data', 'page text': 'page wording', http: 'HTTP response', 'entered by hand': 'entered by hand' };

  function details(c) {
    const ev = c._ev;
    const i = data.chocolates.indexOf(c);
    const seen = lastSeen(c);
    const pieces = piecesOf(c);
    const shopRows = ev.links
      .map(({ s, st }) => {
        const r = st.r || data.stock[s.url];
        const L = LINK[st.kind];
        const share = inStockShare(r);
        const name = `${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.shop || new URL(s.url).hostname)}${NEW_TAB}</a>` : esc(s.shop)}${s.size ? `<br><span class="muted small">${esc(s.size)}</span>` : ''}${s.unwrapped ? '<br><span class="muted small">Not individually wrapped</span>' : ''}`;
        return `<tr>
          <th scope="row"><span class="cell-shop">${shopIcon(s.shop || 'Shop', null, 'small')}<span>${name}</span></span></th>
          <td><span class="glyph-inline tone-${L.tone}" aria-hidden="true">${L.glyph}</span>${esc(L.label)}${st.kind === 'priced' ? `<br><span class="muted small">price from ${esc(fmtDate(st.price.at))}${st.price.method && st.price.method !== 'entered by hand' ? `, read from ${esc(METHOD[st.price.method] || st.price.method)}` : ''}</span>` : `${r?.detail && st.kind !== 'in_stock' ? `<br><span class="muted small">${esc(r.detail)}</span>` : ''}${r?.method ? `<br><span class="muted small">read from ${esc(METHOD[r.method] || r.method)}</span>` : ''}`}</td>
          <td>${r?.checked_at ? esc(ago(r.checked_at)) : '—'}</td>
          <td>${r?.changed_at ? esc(fmtDate(r.changed_at)) : '—'}</td>
          <td>${r?.last_in_stock_at ? esc(fmtDate(r.last_in_stock_at)) : '—'}</td>
          <td class="num">${share != null ? `${share}%` : '—'}</td>
          <td>${s.url && s.auto_check ? linkTimeline(r) : '<span class="muted small">—</span>'}</td>
        </tr>`;
      })
      .join('');

    return `<div class="detail-foil" style="--foil:${FOILS[i % FOILS.length]}"></div>
      <div class="detail-body">
        <header><h2 id="detail-title">${esc(c.name)}</h2></header>
        ${nonVeganBanner(c)}
        <div class="tags"><span class="tag ${VEGAN[c.vegan].cls}">${VEGAN[c.vegan].label}</span>${nonVegan(c).length ? `<span class="tag notvegan">${WARN}${VEGAN.mixed.label}</span>` : ''}<span class="tag ${c.contains_alcohol !== 'no' ? 'alcohol' : ''}">${ALCOHOL[c.contains_alcohol].label}</span></div>
        ${statusPill(c)}
        <dl class="kv">
          <div><dt>Last seen</dt><dd>${seen ? `${seen.auto ? 'checked' : seen.how} ${esc(seenText(seen.at))}${seen.where ? ` · ${esc(seen.where)}` : ''}` : '—'}</dd></div>
          <div><dt>${(c.packs || []).length > 1 ? 'Packs' : 'Pack'}</dt><dd>${packsText(c, pieces)}</dd></div>
          <div><dt>Cheapest</dt><dd>${c._price.best ? `${money(c._price.best.amount, c._price.best.currency)}${c._price.best.was && c._price.best.fresh ? ` <s class="was"><span class="sr-only">was </span>${money(c._price.best.was)}</s>` : ''} at ${esc(c._price.best.s.shop)}${c._price.isCurrent ? '' : ` <span class="muted">(as of ${esc(ago(c._price.best.at))})</span>`}${c._price.perPiece != null ? ` · ${money(c._price.perPiece)} a piece` : ''}` : '—'}</dd></div>
          <div><dt>Tracked links</dt><dd>${ev.tracked.length}${ev.firstTracked ? ` · checked since ${esc(fmtDate(ev.firstTracked, true))}` : ''}</dd></div>
        </dl>
        <section>
          <h3 class="section-label">Flavours</h3>
          ${c.flavours.length
            ? `<table class="data mini"><thead><tr><th scope="col">Flavour</th><th scope="col">Detail</th>${c.flavours.some((f) => f.texture?.length) ? '<th scope="col">Texture</th>' : ''}<th scope="col" class="num">Per pack</th></tr></thead><tbody>${c.flavours
                .map((f) => `<tr class="${f.not_vegan ? 'nv-row' : ''}"><td>${rowTags(f).length ? '' : '<span class="muted">—</span>'}${rowTags(f).map((k) => `${flavourIcon(k) ? `<span aria-hidden="true">${flavourIcon(k)}</span> ` : ''}${esc(k)}`).join(' <span class="muted">+</span> ')}</td><td>${esc(f.detail) || '<span class="muted">—</span>'}${f.not_vegan ? ` <span class="nv-text">${WARN}Not vegan: ${esc(f.not_vegan.toLowerCase())}</span>` : ''}</td>${c.flavours.some((x) => x.texture?.length) ? `<td>${(f.texture || []).join(', ') || '<span class="muted">—</span>'}</td>` : ''}<td class="num">${f.qty == null ? '—' : f.qty_even ? `<span title="Worked out: the pack's pieces shared evenly between its flavours"><span aria-hidden="true">≈</span><span class="sr-only">about </span>${f.qty}</span>` : f.qty}</td></tr>`)
                .join('')}</tbody></table>`
            : '<p class="muted">Not recorded.</p>'}
        </section>
        <section>
          <h3 class="section-label">Allergens</h3>
          ${allergenSection(c)}
        </section>
        <section>
          <h3 class="section-label">Spotted on social media</h3>
          ${postsList(c)}
        </section>
        <section>
          <h3 class="section-label">Shops</h3>
          ${ev.links.length
            ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Stock by shop"><table class="data mini shops-table"><thead><tr><th scope="col">Shop</th><th scope="col">Current result</th><th scope="col">Checked</th><th scope="col">Since</th><th scope="col">Last in stock</th><th scope="col" class="num">In stock, ${HISTORY_DAYS}d</th><th scope="col">${HISTORY_DAYS}-day history</th></tr></thead><tbody>${shopRows}</tbody></table></div>`
            : '<p class="muted">No shops recorded.</p>'}
        </section>
        <section>
          <h3 class="section-label">Prices</h3>
          ${priceSection(c)}
        </section>
        ${c.notes ? `<section><h3 class="section-label">Notes</h3><p class="notes">${esc(c.notes)}</p></section>` : ''}
      </div>`;
  }

  // The popup's Allergens section: what it contains and may contain, where that
  // came from, and a reminder to check the pack.
  const OFF_CREDIT = `Contains data from <a href="https://world.openfoodfacts.org" target="_blank" rel="noopener">Open Food Facts${NEW_TAB}</a>, available under the <a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License${NEW_TAB}</a>.`;
  function allergenSection(c) {
    const a = c.allergen_info;
    const from = (f) => (f === 'entered by hand' ? 'from the pack' : f === 'Open Food Facts' ? 'from Open Food Facts' : '');
    const offLinks = (a?.off || []).map((o) => `<a href="https://world.openfoodfacts.org/product/${esc(o.code)}" target="_blank" rel="noopener">${esc(o.code)}${NEW_TAB}</a>${o.quantity ? ` <span class="muted">(${esc(o.quantity)})</span>` : ''}`);
    if (!a || (!a.contains_known && !a.may_contain_known)) {
      return `<p class="muted">No allergen information yet${offLinks.length ? `: Open Food Facts has ${offLinks.join(', ')} but without ingredients or allergens. You can add them there` : ''}. This chocolate is never counted as free from anything until there is.</p>`;
    }
    const row = (label, known, keys, f, none) => `<div><dt>${label}</dt><dd>${known ? (keys.length ? `<b>${esc(allergenText(keys))}</b>` : none) : '<span class="muted">not known</span>'}${known && from(f) ? ` <span class="muted small">· ${from(f)}</span>` : ''}</dd></div>`;
    // A chocolate listed as vegan shouldn't contain milk or eggs: if the allergen
    // list says it does (and no flavour is already marked not vegan), say so.
    const clash = c.vegan !== 'check' && !nonVegan(c).length ? a.contains.filter((k) => k === 'milk' || k === 'eggs') : [];
    return `${clash.length ? `<p class="nv-text">${WARN}This chocolate is listed as vegan, but the allergen information says it contains ${esc(allergenText(clash).toLowerCase())}. One of them is wrong or out of date: check the pack.</p>` : ''}<dl class="kv allergens">
        ${row('Contains', a.contains_known, a.contains, a.contains_from, 'none of the 14 main allergens')}
        ${row('May contain', a.may_contain_known, a.may_contain, a.may_contain_from, 'nothing listed')}
      </dl>
      <p class="muted small">${offLinks.length ? `Open Food Facts: ${offLinks.join(', ')}. ` : ''}This information can be wrong or out of date, and recipes change. Always check the pack.</p>
      ${a.contains_from === 'Open Food Facts' || a.may_contain_from === 'Open Food Facts' ? `<p class="muted small">${OFF_CREDIT}</p>` : ''}`;
  }

  // Posts picked by hand that mention this chocolate, then posts tagged with the
  // hashtag that name it, newest first.
  function postsList(c) {
    const picked = pickedFor(c);
    const ps = postsFor(c);
    const invite = `Seen it in a shop? Post it on Bluesky or Mastodon with <b>${esc(hashtag())}</b>, with the shop and price, and it shows up here.`;
    if (!picked.length && !ps.length) return `<p class="muted small">No posts yet. ${invite}</p>`;
    const items = newestFirst([...picked.map((p) => [p, () => pickedItem(p)]), ...ps.slice(0, 8).map((p) => [p, () => postItem(p)])]);
    return `<ul class="posts">${items.map(([, html]) => html()).join('')}</ul>
      ${ps.length ? '' : `<p class="muted small">${invite}</p>`}`;
  }
  // A post picked by hand: its picture, who, where and when, a note on what's in
  // it, and two buttons: build its box, and open the post itself in a new tab.
  const monthText = (d) => (/^\d{4}-\d{2}/.test(d || '') ? new Date(`${d.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : d || '');
  function pickedItem(p) {
    const i = (data.picked_posts || []).indexOf(p);
    const sub = p.network === 'Reddit' ? p.url.match(/\/r\/([^/]+)/)?.[1] : null;
    return `<li class="picked">
        ${postImg(p)}
        <div class="post-head"><span class="post-net">${esc(p.network)}</span><span class="muted small">${[sub ? `r/${sub}` : '', p.author, monthText(p.date)].filter(Boolean).map(esc).join(' · ')}</span></div>
        ${p.says ? `<p class="post-text">${esc(p.says)}</p>` : ''}
        <div class="post-actions">
          ${p.chocolates.length ? `<button type="button" class="build-box" data-build-box="${i}">Build this box</button>` : ''}
          <a class="post-link" href="${esc(p.url)}" target="_blank" rel="noopener">Open on ${esc(p.network)}${NEW_TAB}</a>
        </div>
      </li>`;
  }
  // The card's picture, saved with the site. A post without one gets a tile
  // in its network's colour, so every card has a picture.
  function postImg(p) {
    if (p.image?.src) return `<img class="post-img" src="${esc(p.image.src)}" alt="${esc(p.image.alt || '')}" loading="lazy" decoding="async">`;
    return `<div class="post-img post-img-none net-${esc(String(p.network).toLowerCase().replace(/[^a-z]/g, ''))}" aria-hidden="true"><span>${esc(p.network)}</span></div>`;
  }
  function postItem(p, facts = true, open = null, about = false) {
    const c = about && p.product ? data.chocolates.find((x) => x.id === p.product) : null;
    return `<li>
        ${postImg(p)}
        <div class="post-head"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.author)}${NEW_TAB}</a><span class="muted small">${esc(p.network)} · ${esc(ago(p.created_at))}</span></div>
        ${facts && (p.shop || p.price) ? `<div class="post-facts">${p.shop ? `${shopIcon(p.shop, null, 'tiny')}<b>${esc(p.shop)}</b>` : ''}${p.price ? ` <b>£${esc(p.price)}</b>` : ''}</div>` : ''}
        <p class="post-text">${esc(p.text)}</p>
        ${c ? `<p class="muted small">About <a href="#${esc(c.id)}">${esc(c.name)}</a>.</p>` : ''}
        ${open && isBoxHash(open) ? `<a class="build-box" href="${esc(open)}" data-box-open="${esc(open)}">Build this box</a>` : ''}
      </li>`;
  }

  // Under the cards: every picked post, newest first, then the latest hashtag
  // posts. Each post itself only loads when asked for.
  function renderSocial() {
    const el = $('#social');
    if (!el) return;
    const picked = data.picked_posts || [];
    const tagged = [...(data.posts || [])].sort((a, b) => ms(b.created_at) - ms(a.created_at)).slice(0, 6);
    const items = newestFirst([...picked.map((p) => [p, () => pickedItem(p)]), ...tagged.map((p) => [p, () => postItem(p, true, null, true)])]);
    if (!picked.length && !tagged.length) return;
    el.innerHTML = `<h2 id="social-title">Spotted on social media</h2>
      <p class="social-intro">Posts about the chocolates on this list. Seen one in a shop? Post it on Bluesky or Mastodon with <b>${esc(hashtag())}</b>, with the shop and price, and it shows up here.</p>
      <ul class="posts">${items.map(([, html]) => html()).join('')}</ul>`;
    el.hidden = false;
    el.addEventListener('click', (e) => {
      const build = e.target.closest('[data-build-box]');
      if (build) buildFromPost(data.picked_posts[Number(build.dataset.buildBox)]);
    });
  }

  // Floating "liveness" indicator: how fresh the data is, with details on tap.
  function renderLive() {
    const el = $('#live');
    if (!el) return;
    const added = data.chocolates.flatMap((c) => [c.last_seen, ...c.shops.map((s) => s.price_seen)])
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '')).map((d) => `${d}T12:00:00.000Z`);
    const postTimes = (data.posts || []).map((p) => p.created_at);
    const checks = [data.stock_checked_at, data.social?.checked_at].filter(Boolean).sort();
    const lastCheck = checks.at(-1) || null;
    const updated = [...added, ...postTimes, ...checks].filter(Boolean).sort().pop();
    const age = lastCheck ? now - ms(lastCheck) : Infinity;
    const tone = !lastCheck ? 'idle' : age < 6 * HOUR ? 'live' : age < 7 * DAY ? 'ok' : 'late';
    const label = tone === 'live' ? `Live · checked ${ago(lastCheck)}` : lastCheck ? `Checked ${ago(lastCheck)}` : `Updated ${updated ? seenText(updated.slice(0, 10)) : '—'}`;
    const src = Object.entries(data.social?.sources || {});
    el.innerHTML = `<summary><span class="live-dot is-${tone}" aria-hidden="true"></span><span>${esc(label)}</span></summary>
      <div class="live-panel">
        <dl>
          <div><dt>Last updated</dt><dd>${updated ? esc(seenText(updated.slice(0, 10))) : '—'}</dd></div>
          <div><dt>Stock and prices checked</dt><dd>${data.stock_checked_at ? esc(ago(data.stock_checked_at)) : 'not yet'}${data.stock_next_check_at && ms(data.stock_next_check_at) > now ? `<br><span class="muted small">next ${esc(new Date(ms(data.stock_next_check_at)).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }))}</span>` : ''}</dd></div>
          <div><dt>${esc(hashtag())} posts checked</dt><dd>${data.social?.checked_at ? esc(ago(data.social.checked_at)) : 'not yet'}${src.length ? `<br><span class="muted small">${src.map(([n, v]) => `${esc(n)} ${v.ok ? '✓' : '✕'}`).join(' · ')}</span>` : ''}</dd></div>
        </dl>
        <p class="muted small">Stock and prices are checked every Monday from October to mid-January, and on the 1st of each month the rest of the year. Posts are collected every 3 hours.</p>
      </div>`;
  }

  function openDetail(id) {
    const c = data.chocolates.find((x) => x.id === id);
    if (!c) return;
    const dlg = $('#detail');
    $('#detail-content').innerHTML = details(c);
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
    history.replaceState(null, '', `${location.pathname}${location.search}#${encodeURIComponent(id)}`);
  }

  // ---------------------------------------------------------------------------
  // Build your own box: pick shops, a budget and flavours
  // ---------------------------------------------------------------------------
  // The box works on the shared flavours, so pieces of the same flavour add up.
  const flavourTags = (c) => veganStack(c);
  function flavourOptions() {
    const count = new Map();
    for (const c of data.chocolates) for (const g of veganStack(c).keys()) count.set(g, (count.get(g) || 0) + 1);
    return [...count.keys()].sort(byFlavourOrder).map((k) => ({ key: k, label: k, products: count.get(k) }));
  }
  // Pieces of each flavour in the pack this pick buys (null when unknown). The
  // flavour quantities describe the product's main pack, so they're used when
  // this is that pack; a pack of one flavour is all that flavour.
  function pickFlavours(x) {
    const stack = flavourStack(x.c);
    const base = piecesOf(x.c);
    const out = new Map();
    for (const g of stack.values()) {
      let n = null;
      if (stack.size === 1 || x.c.flavours.length === 1) n = x.pieces ?? null;
      else if (g.qty != null && x.pieces != null && x.pieces === base) n = g.qty;
      out.set(g.name, n);
    }
    return out;
  }

  // qty: how many of a product to buy, set with − / + (anything not set is 1).
  // variety, fewestShops, onlyFlavours: the "Fill the box for" options on the last step.
  const BOX_DEFAULTS = { step: 0, shops: null, budget: 20, flavours: [], noAlcohol: false, veganOnly: false, allVegan: false, loyalty: false, variety: false, byWeight: false, fewestShops: false, onlyFlavours: false, free: [], textures: [], traces: false, qty: {} };
  const box = { ...BOX_DEFAULTS };
  try { Object.assign(box, JSON.parse(localStorage.getItem('box') || '{}'), { step: 0, qty: {}, fixed: null, source: null, post: null, postMode: null, hidePrices: false }); delete box.quantity; delete box.counts; delete box.excluded; } catch { /* no storage */ }
  const saveBox = () => { try { localStorage.setItem('box', JSON.stringify({ ...box, step: 0, qty: {}, fixed: null, source: null, post: null, postMode: null, hidePrices: false })); } catch { /* no storage */ } };
  let lastPlan = null;
  let lastTotals = null;
  const boxShops = () => unique(data.chocolates.flatMap((c) => c.shops.map((s) => s.shop)).filter(Boolean)).sort();

  // Each product's cheapest pack at the chosen shops, skipping links that are out of stock.
  // Exactly a post's box: only stock swaps it, not your allergy, alcohol or vegan choices.
  const boxFilters = () => (box.fixed && box.postMode === 'exact' ? { noAlcohol: false, veganOnly: false, allVegan: false, free: [], textures: [], traces: false } : box);
  // Picked textures: a pack needs a piece with at least one of them.
  const textureOk = (c, f) => !f.textures?.length || textures(c).some((t) => f.textures.includes(t));
  function boxCandidates() {
    const f = boxFilters();
    const shops = new Set(box.shops || boxShops());
    const priced = [];
    const unpriced = [];
    for (const c of data.chocolates) {
      if (c.discontinued || c.online_only) continue;
      if (f.noAlcohol && c.contains_alcohol !== 'no') continue;
      if (f.veganOnly && c.vegan !== 'certified') continue;
      if (f.allVegan && nonVegan(c).length) continue;
      if (f.free.length && !f.free.every((k) => freeFrom(c, k, f.traces))) continue;
      if (!textureOk(c, f)) continue;
      const links = c._ev.links.filter((l) => shops.has(l.s.shop) && !l.s.unwrapped && !['out_of_stock', 'gone'].includes(l.st.kind));
      if (!links.length) continue;
      // Every priced link, cheapest first: "Fewest shops" may use a dearer one
      // at a shop that's already in the box.
      const tags = flavourTags(c);
      const options = [];
      for (const l of links) {
        const lp = linkPrice(l.s, c);
        if (!lp || lp.offerOver) continue;
        const useMember = box.loyalty && lp.member != null;
        const price = useMember ? lp.member : lp.amount;
        options.push({ c, lp, s: l.s, kind: l.st.kind, price, useMember, pieces: lp.pieces, grams: lp.grams, tags });
      }
      options.sort((a, b) => a.price - b.price);
      options.forEach((x) => { x.options = options; });
      if (options.length) priced.push(options[0]);
      else unpriced.push({ c, shops: unique(links.map((l) => l.s.shop)) });
    }
    return { priced, unpriced };
  }

  // Why a chocolate can't go in the box right now, in a few words.
  function whyNotInBox(c) {
    if (!c) return 'no longer on the site';
    if (c.discontinued) return 'discontinued';
    if (c.online_only) return 'online only, not in high street shops';
    const f = boxFilters();
    if (f.noAlcohol && c.contains_alcohol !== 'no') return 'it has alcohol, which you left out';
    if (f.veganOnly && c.vegan !== 'certified') return "it isn't labelled vegan";
    if (f.allVegan && nonVegan(c).length) return "one of its flavours isn't vegan";
    const has = f.free.filter((k) => !freeFrom(c, k, f.traces));
    if (has.length) return `it has ${f.traces ? 'or may have ' : ''}${allergenText(has).toLowerCase()}`;
    if (!textureOk(c, f)) return `none of its pieces are ${listText(f.textures.map((t) => t.toLowerCase()), 'or')}`;
    const shops = new Set(box.shops || boxShops());
    const links = c._ev.links.filter((l) => shops.has(l.s.shop));
    if (!links.length) return box.shops ? "it isn't sold at your shops" : 'no shop link yet';
    if (links.every((l) => l.s.unwrapped)) return "its pieces aren't individually wrapped";
    if (links.every((l) => ['out_of_stock', 'gone'].includes(l.st.kind))) return 'out of stock';
    return 'no price yet';
  }
  // The available chocolate most like this one. Most of all, one that has its
  // flavours (a selection that includes it counts, with a little off for each
  // other flavour), and better still the very same one inside a mixed box (a
  // flavour named like it, e.g. "Cocoberry Blush"). Then the same brand, the same
  // kind of chocolate (truffles for truffles), alcohol or not, and a similar pack
  // size and price.
  const KINDS = ['truffle', 'cream', 'coin', 'praline', 'liqueur', 'gianduiott', 'thin', 'crisp', 'bar', 'bauble', 'caramel'];
  const kindsOf = (c) => new Set(KINDS.filter((w) => c.name.toLowerCase().includes(w)));
  function nearestMatch(c, pool) {
    const mine = new Set(veganStack(c).keys());
    const myKinds = kindsOf(c);
    const myWords = [c.name, ...c.flavours.map((f) => f.detail)].join(' ').toLowerCase();
    const pieces = piecesOf(c);
    const prices = c.shops.map((s) => linkPrice(s, c)?.amount).filter((n) => n > 0);
    const price = prices.length ? Math.min(...prices) : null;
    const near = (a, b) => (a && b ? -Math.abs(Math.log(a / b)) : -0.7);
    let best = null;
    let bestScore = -Infinity;
    for (const x of pool) {
      const theirs = new Set(x.tags.keys());
      const shared = [...mine].filter((k) => theirs.has(k)).length;
      // A match must share a flavour, unless this one has none recorded.
      if (mine.size && !shared) continue;
      const same = x.c.flavours.some((f) => f.detail && f.detail.length > 3 && myWords.includes(f.detail.toLowerCase()));
      const score = (mine.size ? (shared / mine.size) * 8 : 0)
        - (theirs.size - shared) * 0.5
        + (same ? 5 : 0)
        + (x.c.brand && x.c.brand === c.brand ? 3 : 0)
        + ([...kindsOf(x.c)].some((k) => myKinds.has(k)) ? 2 : 0)
        + ((x.c.contains_alcohol === 'no') === (c.contains_alcohol === 'no') ? 1.5 : 0)
        + (x.c.vegan === c.vegan ? 0.5 : 0)
        + near(x.pieces, pieces) + near(x.price, price);
      if (score > bestScore) { bestScore = score; best = x; }
    }
    return best;
  }

  // The "Fill the box for" options that apply right now. One goal (most for the money,
  // or most variety), plus fewest shops and only selected flavours. An option that
  // can't do anything is off: only selected flavours needs flavours picked, fewest
  // shops needs more than one shop, and variety needs more than one flavour to vary.
  function boxModes() {
    const only = !!box.onlyFlavours && box.flavours.length > 0;
    const variety = !!box.variety && !(only && box.flavours.length < 2);
    return {
      only,
      variety,
      weight: !variety && !!box.byWeight,
      fewest: !!box.fewestShops && (box.shops || boxShops()).length > 1,
    };
  }

  // Fill the box. Products you set a quantity for go in first, at that quantity.
  // Then one of each other chocolate while the budget lasts: ones that add a flavour
  // you asked for first, then the mix with the most pieces or grams (or, for most variety,
  // flavours not yet in the box). Fewest shops keeps to the shops already in the box.
  function planBox(qty = box.qty, bare = false) {
    const { priced, unpriced } = boxCandidates();
    // A saved or shared box: exactly those chocolates, at today's prices.
    // One that isn't available is swapped for the nearest match that is.
    if (box.fixed) {
      const picks = [];
      const missing = [];
      const swaps = [];
      const out = [];
      for (const [id, count] of Object.entries(box.fixed)) {
        const x = priced.find((p) => p.c.id === id);
        if (x) picks.push({ ...x, count, fixedId: id });
        else out.push([id, count]);
      }
      for (const [id, count] of out) {
        const c = data.chocolates.find((y) => y.id === id);
        const why = whyNotInBox(c);
        // Not one the box already has as itself. One already swapped in for
        // another chocolate of the same brand can stand in for this one too.
        const own = new Set([...Object.keys(box.fixed), ...picks.filter((x) => !x.swaps).map((x) => x.c.id)]);
        const shared = (x) => picks.find((y) => y.swaps && y.c.id === x.c.id);
        let alt = c && nearestMatch(c, priced.filter((x) => !own.has(x.c.id)));
        if (alt && shared(alt) && !shared(alt).swaps.every((s) => s.from.brand && s.from.brand === c.brand)) {
          alt = nearestMatch(c, priced.filter((x) => !own.has(x.c.id) && !shared(x)));
        }
        if (alt) {
          const swap = { from: c, to: alt.c, why };
          swaps.push(swap);
          if (shared(alt)) shared(alt).swaps.push(swap);
          else picks.push({ ...alt, count, fixedId: id, swaps: [swap] });
        } else missing.push({ name: c?.name || 'A chocolate no longer on the site', why });
      }
      const left = box.budget - picks.reduce((n, x) => n + x.price * x.count, 0);
      return (lastPlan = { picks, left, extras: [], pushedOut: [], missing, swaps, fixed: true, pricedCount: priced.length });
    }
    const o = boxModes();
    const wanted = new Set(box.flavours);
    // Any of your flavours, or with "Only selected flavours" every flavour in the pack.
    const matches = (tags) => {
      if (!wanted.size) return true;
      const keys = [...tags.keys()];
      return o.only ? keys.length > 0 && keys.every((k) => wanted.has(k)) : keys.some((k) => wanted.has(k));
    };
    const pool = priced.filter((x) => matches(x.tags));
    // Pieces in a pack, or grams for most grams; and that per pound.
    const packPieces = (x) => x.pieces || 0;
    const packGrams = (x) => x.grams || 0;
    const amount = o.weight ? packGrams : packPieces;
    const value = (x) => amount(x) / x.price;
    const pence = (n) => Math.round(n * 100);
    const budgetPence = (b) => Math.max(0, Math.floor(b.left * 100 + 1e-6));
    // A box being filled: its picks, the flavours and shops in it, and what's left to spend.
    // It starts with the products you set a quantity for.
    const add = (b, x, count) => { b.picks.push({ ...x, count }); x.tags.forEach((_, k) => b.covered.add(k)); b.used.add(x.s.shop); b.left -= x.price * count; };
    const kept = [];
    const swaps = [];
    const missing = [];
    for (const [id, n] of Object.entries(qty)) {
      const x = priced.find((p) => p.c.id === id);
      if (x) kept.push({ x, n });
    }
    for (const [id, n] of Object.entries(qty)) {
      if (kept.some((k) => k.x.c.id === id)) continue;
      const c = data.chocolates.find((y) => y.id === id);
      const why = whyNotInBox(c);
      const taken = new Set([...Object.keys(qty), ...kept.map((k) => k.x.c.id)]);
      const alt = c && nearestMatch(c, pool.filter((p) => !taken.has(p.c.id)));
      if (alt) {
        const swap = { from: c, to: alt.c, why };
        swaps.push(swap);
        kept.push({ x: alt, n, fixedId: id });
      } else missing.push({ name: c?.name || 'A chocolate no longer on the site', why });
    }
    const start = () => {
      const b = { picks: [], covered: new Set(), used: new Set(), left: box.budget };
      for (const k of kept) { add(b, k.x, k.n); if (k.fixedId) b.picks[b.picks.length - 1].fixedId = k.fixedId; }
      return b;
    };
    const adds = (b, x) => [...x.tags.keys()].filter((k) => wanted.has(k) && !b.covered.has(k)).length;
    const fresh = (b, x) => [...x.tags.keys()].filter((k) => !b.covered.has(k)).length;
    const got = (b) => [...b.covered].filter((k) => wanted.has(k)).length;
    const total = (b, m = amount) => b.picks.reduce((n, x) => n + m(x) * x.count, 0);
    const fits = (b, l, shops) => (!shops || shops.has(l.s.shop)) && l.price <= b.left + 1e-9;
    const rest = (b) => pool.filter((x) => !b.picks.some((p) => p.c === x.c));

    // Budget left once there's one of each: more of the same, levelled out. Each
    // round the next pack goes to the chocolate with the fewest so far (the most
    // pieces or grams per pound first when they're level), so the box doesn't pile
    // up on one. Any you set a quantity for are left alone.
    const topUp = (b, m) => {
      const more = b.picks.filter((x) => !qty[x.fixedId || x.c.id]);
      for (;;) {
        const fit = more.filter((x) => x.price <= b.left + 1e-9);
        if (!fit.length) return b;
        const x = fit.sort((x, y) => x.count - y.count || m(y) / y.price - m(x) / x.price || x.price - y.price)[0];
        x.count += 1;
        b.left -= x.price;
      }
    };

    // One way of filling the box: one of each chocolate that fits, ones that add a
    // flavour you asked for first, then in the order `rank` gives (most variety:
    // flavours not yet in the box, then cheaper packs so more different chocolates
    // fit). Fewest shops keeps to the shops already in the box.
    const plan = (rank, m = amount) => {
      const better = (b) => (o.variety
        ? (x, y) => adds(b, y) - adds(b, x) || fresh(b, y) - fresh(b, x) || x.price - y.price || value(y) - value(x)
        : (x, y) => adds(b, y) - adds(b, x) || rank(y) - rank(x) || x.price - y.price);
      const fill = (b, shops = null) => {
        for (;;) {
          const fit = rest(b).map((x) => x.options.find((l) => fits(b, l, shops))).filter(Boolean);
          if (!fit.length) return b;
          add(b, fit.sort(better(b))[0], 1);
        }
      };
      const st = start();
      if (!o.fewest) fill(st);
      else {
        // Fill from the shops already in the box; when nothing more fits, add the one
        // shop that gives the best box, and go again.
        const best = (a, b) => got(a) - got(b) || (o.variety ? a.covered.size - b.covered.size || a.picks.length - b.picks.length : total(a, m) - total(b, m)) || a.left - b.left;
        const copy = (b) => ({ picks: [...b.picks], covered: new Set(b.covered), used: new Set(b.used), left: b.left });
        // A chocolate that went in at a dearer shop before a cheaper one for it joined
        // the box moves to the cheaper one; the money saved goes back into the box.
        const reprice = (b) => {
          let saved = 0;
          b.picks = b.picks.map((x) => {
            const l = x.options.find((y) => b.used.has(y.s.shop));
            if (!l || l.price >= x.price - 1e-9) return x;
            saved += (x.price - l.price) * x.count;
            return { ...l, count: x.count };
          });
          b.left += saved;
          b.used = new Set(b.picks.map((x) => x.s.shop));
          return saved > 1e-9;
        };
        for (;;) {
          fill(st, st.used);
          if (reprice(st)) continue;
          const open = unique(rest(st).flatMap((x) => x.options.filter((l) => !st.used.has(l.s.shop) && fits(st, l)).map((l) => l.s.shop)));
          if (!open.length) break;
          const tries = open.map((sh) => fill(copy(st), new Set([...st.used, sh])));
          Object.assign(st, tries.reduce((a, b) => (best(b, a) > 0 ? b : a)));
        }
      }
      return topUp(st, m);
    };

    // The best set of different chocolates for the budget, worked out exactly rather
    // than one pack at a time: after the packs that add a flavour you asked for, the
    // set with the most pieces (or grams), then the most chocolates.
    const exact = (m) => {
      const b = start();
      for (;;) {
        const fit = rest(b).filter((x) => fits(b, x) && adds(b, x) > 0);
        if (!fit.length) break;
        add(b, fit.sort((x, y) => adds(b, y) - adds(b, x) || m(y) / y.price - m(x) / x.price || x.price - y.price)[0], 1);
      }
      const items = rest(b).filter((x) => fits(b, x));
      const C = budgetPence(b);
      const best = new Float64Array(C + 1);
      const take = new Uint8Array(items.length * (C + 1));
      items.forEach((x, i) => {
        const p = pence(x.price);
        const w = m(x) * 1e6 + 1e4 + p;
        for (let c = C; c >= p; c--) if (best[c - p] + w > best[c]) { best[c] = best[c - p] + w; take[i * (C + 1) + c] = 1; }
      });
      for (let i = items.length - 1, c = C; i >= 0; i--) if (take[i * (C + 1) + c]) { add(b, items[i], 1); c -= pence(items[i].price); }
      return topUp(b, m);
    };

    // Most pieces and most grams try the same ways of filling the box (each aimed at
    // pieces and at grams) and keep the one that does best at the goal, so neither
    // ever loses to the other at its own goal:
    // the flavours you asked for first, then (with fewest shops) the fewest shops, then
    // the most pieces or grams, then the most chocolates, then the most budget left.
    const score = (a, b) => got(a) - got(b) || (o.fewest ? b.used.size - a.used.size : 0) || total(a) - total(b) || a.picks.length - b.picks.length || a.left - b.left;
    const tries = o.variety
      ? [plan(value)]
      : [packPieces, packGrams].flatMap((m) => [plan((x) => m(x) / x.price, m), plan((x) => 1 / x.price, m), plan(m, m), ...(o.fewest ? [] : [exact(m)])]);
    const st = tries.reduce((a, b) => (score(b, a) > 0 ? b : a));
    const { picks, left } = st;
    const extras = unpriced.filter((u) => matches(flavourTags(u.c)));
    // Chocolates the quantities you set pushed out of the box.
    const pushedOut = Object.keys(qty).length && !bare
      ? planBox({}, true).picks.filter((x) => !picks.some((p) => p.c === x.c)).map((x) => x.c.name)
      : [];
    return (lastPlan = { picks, left, extras, pushedOut, missing, swaps, pricedCount: priced.length });
  }

  // ---------------------------------------------------------------------------
  // Box links: a finished box as a short link that opens the same chocolates again.
  //   #box=rkrywuto2lfax-b20-sabcdef-fghi-ola
  // First the chocolates: 4 letters each (data.codes, from scripts/codes.mjs),
  // with a count after any you have more than one of. Then parts that each start
  // with a letter: b budget · n shared without prices · s shops (3 letters each,
  // left out when all) · f flavours (3 letters each) · o options (l loyalty
  // prices, a no alcohol, v labelled vegan, n all flavours vegan, r most variety,
  // g most grams, f fewest shops, x only selected flavours, t leave out "may
  // contain" too) · a allergens to leave out (1 letter each, see ALLERGEN_CODES).
  // Older links (#box?p=id,id*2&b=20&s=Tesco|Waitrose&f=Mint&o=la&np=1) still open.
  // ---------------------------------------------------------------------------
  const SITE_URL = 'https://veganselectionbox.co.uk/';
  const BOX_OPTS = { l: 'loyalty', a: 'noAlcohol', v: 'veganOnly', n: 'allVegan', r: 'variety', g: 'byWeight', f: 'fewestShops', x: 'onlyFlavours', t: 'traces' };
  const ALLERGEN_CODES = { milk: 'm', eggs: 'e', peanuts: 'p', nuts: 'n', soya: 's', gluten: 'g', sesame: 'z', sulphites: 'u', celery: 'c', mustard: 'd', lupin: 'l', fish: 'f', crustaceans: 'r', molluscs: 'o' };
  const isBoxHash = (h = location.hash) => /^#box([?=]|$)/.test(h);
  const reverse = (map = {}) => Object.fromEntries(Object.entries(map).map(([k, v]) => [v, k]));
  function boxHash(plan, { prices = true } = {}) {
    const codes = data.codes;
    // A saved box keeps every chocolate in its link, even one that isn't
    // available right now, so it comes back when it's in stock again.
    const items = box.fixed ? Object.entries(box.fixed) : plan.picks.map((x) => [x.c.id, x.count]);
    const code = (id) => codes.chocolates[id] || (id.startsWith('gone-') ? id.slice(5) : '');
    const parts = [items.map(([id, n]) => `${code(id)}${n > 1 ? n : ''}`).join('')];
    parts.push(prices ? `b${box.budget}` : 'n');
    // Shops: whichever list is shorter, the ones chosen (s) or the ones left out (x).
    if (box.shops && box.shops.length < boxShops().length) {
      const out = boxShops().filter((sh) => !box.shops.includes(sh));
      parts.push(out.length < box.shops.length ? `x${out.map((sh) => codes.shops[sh] || '').join('')}` : `s${box.shops.map((sh) => codes.shops[sh] || '').join('')}`);
    }
    if (box.flavours.length) parts.push(`f${box.flavours.map((fl) => codes.flavours[fl] || '').join('')}`);
    if (box.free.length) parts.push(`a${box.free.map((k) => ALLERGEN_CODES[k] || '').join('')}`);
    if (box.textures.length) parts.push(`t${box.textures.map((t) => TEXTURE_CODES[t]).join('')}`);
    const o = Object.entries(BOX_OPTS).filter(([, k]) => box[k]).map(([l]) => l).join('');
    if (o) parts.push(`o${o}`);
    return `#box=${parts.join('-')}`;
  }
  const boxUrl = (plan, opts) => `${SITE_URL}${boxHash(plan, opts)}`;
  function readBoxHash(hash) {
    const m = /^#box=([a-z0-9.-]+)$/i.exec(hash || '');
    if (!m) return readOldBoxHash(hash);
    const codes = data.codes || {};
    const [items, ...rest] = m[1].toLowerCase().split('-');
    const ids = reverse(codes.chocolates);
    const fixed = {};
    // A code that's no longer on the site is kept, so the box says one is missing.
    for (const [, code, n] of items.matchAll(/([a-z]{4})(\d*)/g)) fixed[ids[code] || `gone-${code}`] = Math.max(1, Math.min(99, Number(n) || 1));
    if (!Object.keys(fixed).length) return null;
    const field = (letter) => rest.find((part) => part[0] === letter)?.slice(1);
    const names = (str, map) => (str?.match(/[a-z]{3}/g) || []).map((c) => map[c]).filter(Boolean);
    const left = names(field('x'), reverse(codes.shops));
    const shops = field('x') != null ? boxShops().filter((sh) => !left.includes(sh)) : names(field('s'), reverse(codes.shops)).filter((sh) => boxShops().includes(sh));
    const opts = field('o') || '';
    return {
      fixed,
      hidePrices: rest.includes('n'),
      budget: Number(field('b')) > 0 ? Number(field('b')) : box.budget,
      shops: shops.length ? shops : null,
      flavours: names(field('f'), reverse(codes.flavours)).filter((k) => FLAVOUR_ORDER.includes(k)),
      free: unique([...(field('a') || '')].map((ch) => reverse(ALLERGEN_CODES)[ch]).filter((k) => ALLERGEN_KEYS().includes(k))),
      textures: TEXTURES.filter((t) => (field('t') || '').includes(TEXTURE_CODES[t])),
      ...Object.fromEntries(Object.entries(BOX_OPTS).map(([l, k]) => [k, opts.includes(l)])),
    };
  }
  function readOldBoxHash(hash) {
    const m = /^#box\?(.*)$/.exec(hash || '');
    if (!m) return null;
    const p = {};
    for (const kv of m[1].split('&')) {
      const i = kv.indexOf('=');
      if (i > 0) try { p[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); } catch { /* bad escape */ }
    }
    const fixed = {};
    for (const item of (p.p || '').split(',')) {
      const [id, n] = item.split('*');
      if (/^[a-z0-9-]+$/.test(id || '')) fixed[id] = Math.max(1, Math.min(99, Math.round(Number(n)) || 1));
    }
    if (!Object.keys(fixed).length) return null;
    const shops = p.s ? p.s.split('|').filter((s) => boxShops().includes(s)) : [];
    return {
      fixed,
      hidePrices: p.np === '1',
      budget: Number(p.b) > 0 ? Number(p.b) : box.budget,
      shops: shops.length ? shops : null,
      flavours: (p.f || '').split('|').filter((k) => FLAVOUR_ORDER.includes(k)),
      free: [],
      textures: [],
      ...Object.fromEntries(Object.entries(BOX_OPTS).map(([l, k]) => [k, (p.o || '').includes(l)])),
    };
  }

  // Boxes saved on this device, newest first.
  const SAVED_KEY = 'saved-boxes';
  const savedBoxes = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY) || '[]').filter((b) => isBoxHash(b.hash)); } catch { return []; } };
  const storeSaved = (xs) => { try { localStorage.setItem(SAVED_KEY, JSON.stringify(xs.slice(0, 12))); return true; } catch { return false; } };
  function savedList() {
    const xs = savedBoxes();
    if (!xs.length) return '';
    return `<section class="saved-boxes" aria-labelledby="saved-title">
        <h3 id="saved-title">Your saved boxes</h3>
        <ul>${xs.map((b, i) => `<li>
          <a href="${esc(b.hash)}" data-box-open="${esc(b.hash)}">${esc(plural(b.count, 'chocolate'))}${b.total != null ? ` · ${esc(money(b.total))}` : ''}</a>
          <span class="muted small">${esc(b.names)} · saved ${esc(fmtDate(b.saved_at, true))}</span>
          <button type="button" class="clear" data-box-forget="${i}" aria-label="Remove the box saved ${esc(fmtDate(b.saved_at, true))}">Remove</button>
        </li>`).join('')}</ul>
      </section>`;
  }

  const STEPS = ['Shops', 'Budget', 'Flavours', 'Your box'];

  function boxStep() {
    if (box.step === 0) {
      const chosen = new Set(box.shops || boxShops());
      const chips = boxShops().map((shop) => {
        const products = data.chocolates.filter((c) => c.shops.some((s) => s.shop === shop));
        const priced = products.filter((c) => c.shops.some((s) => s.shop === shop && linkPrice(s, c)));
        const on = chosen.has(shop);
        return `<button type="button" class="fchip-btn ${on ? 'on' : ''}" data-box-shop="${esc(shop)}" aria-pressed="${on}">${shopIcon(shop, null, 'tiny')}${esc(shop)}<span class="n">${priced.length}/${products.length} priced</span></button>`;
      }).join('');
      return `<h3>Where can you shop?</h3>
        <p class="muted">Only chocolates sold at these shops go in the box. The numbers show how many have a known price there.</p>
        <p class="box-quick"><button type="button" class="clear" data-box-all="1">Select all</button> <button type="button" class="clear" data-box-all="0">Select none</button></p>
        <div class="facet-chips">${chips}</div>
        ${savedList()}`;
    }
    if (box.step === 1) {
      return `<h3>What's your budget?</h3>
        <label class="budget"><span aria-hidden="true">£</span><span class="sr-only">Budget in pounds</span><input id="box-budget" type="number" inputmode="decimal" min="1" step="0.5" value="${box.budget}"></label>
        <p class="box-quick">${[15, 20, 30, 50, 75].map((n) => `<button type="button" class="fchip-btn ${box.budget === n ? 'on' : ''}" data-box-budget="${n}">£${n}</button>`).join('')}</p>
        <label class="check"><input type="checkbox" id="box-loyalty" ${box.loyalty ? 'checked' : ''}> Use loyalty card prices (Clubcard, Nectar…) where known</label>`;
    }
    if (box.step === 2) {
      const chosen = new Set(box.flavours);
      const chips = flavourOptions().map((o) => {
        const on = chosen.has(o.key);
        return `<button type="button" class="fchip-btn ${on ? 'on' : ''}" data-box-flavour="${esc(o.key)}" aria-pressed="${on}">${flavourIcon(o.key) ? `<span aria-hidden="true">${flavourIcon(o.key)}</span>` : ''}${esc(o.label)}<span class="n">${o.products}</span></button>`;
      }).join('');
      return `<h3>Which flavours?</h3>
        <p class="muted">Pick the ones you like, or none for any flavour. The numbers are how many chocolates have that flavour.</p>
        <div class="facet-chips">${chips}</div>
        ${boxTextures()}
        <label class="check"><input type="checkbox" id="box-noalcohol" ${box.noAlcohol ? 'checked' : ''}> Leave out chocolates with alcohol</label>
        <label class="check"><input type="checkbox" id="box-vegan" ${box.veganOnly ? 'checked' : ''}> Only ones labelled vegan</label>
        <label class="check"><input type="checkbox" id="box-allvegan" ${box.allVegan ? 'checked' : ''}> Leave out boxes where any flavour isn't vegan</label>
        ${boxAllergens()}`;
    }
    return boxResult();
  }

  // "Fill the box for": one goal (radio buttons), plus two extras. An option that
  // can't apply is shown off and unavailable, with the reason beside it.
  // The box the options would give with some of them changed, as text to compare
  // (each chocolate, how many and from which link). The box on screen is untouched.
  const sameCache = new Map();
  function boxWith(change) {
    const saved = Object.fromEntries(Object.keys(change).map((k) => [k, box[k]]));
    const shown = lastPlan;
    Object.assign(box, change);
    try {
      const key = JSON.stringify(box);
      if (!sameCache.has(key)) {
        if (sameCache.size > 300) sameCache.clear();
        sameCache.set(key, planBox(box.qty, true).picks.map((x) => `${x.c.id}*${x.count}@${x.s.key || x.s.url}`).sort().join(','));
      }
      return sameCache.get(key);
    } finally {
      Object.assign(box, saved);
      lastPlan = shown;
    }
  }

  function boxModePanel() {
    const o = boxModes();
    // An option that would give exactly the box you have now is shown unavailable.
    // (Not for a saved box: changing an option makes it your own box again.)
    const now = box.fixed ? null : boxWith({});
    const same = (change) => now !== null && boxWith(change) === now;
    const goalSame = (value, on) => !on && same({ variety: value === 'variety', byWeight: value === 'weight' });
    const nShops = (box.shops || boxShops()).length;
    const varietyOff = box.onlyFlavours && box.flavours.length === 1;
    const valueOn = !o.variety && !o.weight;
    const valueSame = goalSame('value', valueOn);
    const weightSame = goalSame('weight', o.weight);
    const varietySame = !varietyOff && goalSame('variety', o.variety);
    const fewestOne = nShops < 2;
    const fewestSame = !fewestOne && same({ fewestShops: !box.fewestShops });
    const onlyNone = !box.flavours.length;
    const onlySame = !onlyNone && same({ onlyFlavours: !box.onlyFlavours });
    // Why an option is unavailable, in full sentences for its tooltip.
    const goalWhy = (what) => `With your shops, budget and flavours, the box with the most ${what} is the one you already have, so this would give the same box.`;
    const offWhy = (name) => `Turning ${name} off would give exactly the same box.`;
    const reasons = {
      value: valueSame && goalWhy('pieces'),
      weight: weightSame && goalWhy('grams'),
      variety: varietyOff ? 'Only one flavour is picked and Only selected flavours is on, so there are no other flavours to add.' : varietySame && goalWhy('different flavours'),
      fewest: fewestOne ? 'You chose one shop in step 1, so the box already comes from one shop.' : fewestSame && (box.fewestShops ? offWhy('Fewest shops') : 'Your box already comes from as few shops as it can, so this would give the same box.'),
      only: onlyNone ? 'Pick some flavours in step 3 first.' : onlySame && (box.onlyFlavours ? offWhy('Only selected flavours') : 'Every pack in your box already has only flavours you picked, so this would give the same box.'),
    };
    // An unavailable option gets a "?" button with the reason in a tooltip. It shows
    // on hover (of the option or the button) and on focus, stays while the pointer is
    // over it, and Escape hides it. The option itself is described by the same text.
    const opt = (type, id, key, on, label, hint, extra = '') => {
      const why = reasons[key];
      const tip = `why-${id}`;
      return `<div class="opt${why ? ' off' : ''}"><label class="check${why ? ' off' : ''}"><input type="${type}" id="${id}" ${extra} ${on ? 'checked' : ''} ${why ? `disabled aria-describedby="${tip}"` : ''}> <span><b>${label}</b> <span class="hint">${hint}</span></span></label>${why
        ? `<span class="why-wrap"><button type="button" class="why-btn" aria-label="Why is ${esc(label)} unavailable?" aria-describedby="${tip}">?</button><span class="why-tip" role="tooltip" id="${tip}">${esc(why)}</span></span>`
        : ''}</div>`;
    };
    return `<fieldset class="box-mode">
        <legend>Fill the box for</legend>
        <div class="box-mode-goal">
          ${opt('radio', 'box-goal-value', 'value', valueOn, 'Most pieces', 'the most chocolates for your budget', 'name="box-goal" value="value"')}
          ${opt('radio', 'box-goal-weight', 'weight', o.weight, 'Most grams', 'the most chocolate by weight for your budget', 'name="box-goal" value="weight"')}
          ${opt('radio', 'box-goal-variety', 'variety', o.variety, 'Most variety', 'as many different flavours as fit', 'name="box-goal" value="variety"')}
        </div>
        <div class="box-mode-extra">
          ${opt('checkbox', 'box-fewest', 'fewest', o.fewest, 'Fewest shops', 'fewer trips, even if the box holds a bit less')}
          ${opt('checkbox', 'box-only', 'only', o.only, 'Only selected flavours', 'every flavour in a pack is one you picked')}
        </div>
      </fieldset>`;
  }
  function boxHow() {
    const o = boxModes();
    const parts = [
      'one of each chocolate, skipping links that are out of stock',
      o.fewest ? 'from as few of your shops as it can: it fills from one shop, and adds another (whichever gives the best box) only when nothing more fits' : 'from whichever of your shops is cheapest',
    ];
    const tex = box.textures.length ? `Only packs with ${listText(box.textures.map((t) => t.toLowerCase()), 'or')} pieces. ` : '';
    const flav = tex + (box.flavours.length ? (o.only ? 'Only packs where every flavour is one you picked. ' : 'Packs that add a flavour you asked for come first. ') : '');
    const lead = flav ? 'Then' : 'It fills with';
    const unit = o.weight ? 'grams' : 'pieces';
    const goal = o.variety ? `${lead} packs that add a flavour not yet in the box, then cheaper packs so more different chocolates fit.` : `${lead} the mix of chocolates that comes to the most ${unit} in total for your budget.`;
    return `How it picks: ${parts.join(', ')}. ${flav}${goal} When every chocolate that fits is in, any budget left buys more of the same, levelled out: each extra pack goes to the chocolate you have fewest of, so no one chocolate piles up. Use Qty − / + to set how many of a product you want: those go in first, and the rest of the budget is filled around them.`;
  }

  function boxResult() {
    const plan = planBox();
    const { picks } = plan;
    const total = picks.reduce((n, x) => n + x.price * x.count, 0);
    const packs = picks.reduce((n, x) => n + x.count, 0);
    const pieces = picks.reduce((n, x) => n + (x.pieces || 0) * x.count, 0);
    const unknownPieces = picks.filter((x) => !x.pieces).reduce((n, x) => n + x.count, 0);
    const grams = picks.reduce((n, x) => n + (x.grams || 0) * x.count, 0);
    const unknownGrams = picks.filter((x) => !x.grams).reduce((n, x) => n + x.count, 0);
    // Pieces per flavour across the whole box.
    const stacked = new Map();
    for (const x of picks) {
      for (const [g, n] of pickFlavours(x)) {
        if (!stacked.has(g)) stacked.set(g, { pieces: 0, unknown: 0, packs: 0 });
        const t = stacked.get(g);
        t.packs += x.count;
        if (n == null) t.unknown += x.count;
        else t.pieces += n * x.count;
      }
    }
    const flavours = [...stacked.keys()].sort(byFlavourOrder);
    const flavourRows = flavours.map((g) => {
      const t = stacked.get(g);
      return `<li>${flavourIcon(g) ? `<span aria-hidden="true">${flavourIcon(g)}</span>` : ''}<span>${esc(g)}</span><b>${t.pieces || (t.unknown ? '?' : 0)}</b>${t.unknown && t.pieces ? `<span class="muted small">+ ${plural(t.unknown, 'pack')} unknown</span>` : ''}</li>`;
    }).join('');
    const byShop = new Map();
    for (const x of picks) { if (!byShop.has(x.s.shop)) byShop.set(x.s.shop, []); byShop.get(x.s.shop).push(x); }

    const missingNote = plan.missing.length ? `<p class="box-note">Not available right now, with nothing close enough to swap in, so left out: ${plan.missing.map((m) => `${esc(m.name)} (${esc(m.why)})`).join(', ')}.</p>` : '';
    const swapNote = plan.swaps?.length ? `<div class="box-swaps" role="note"><b>${plan.swaps.length === 1 ? "One chocolate isn't" : `${plan.swaps.length} chocolates aren't`} available right now, so ${plan.swaps.length === 1 ? "it's" : "they're"} swapped for the nearest match:</b>
        <ul>${plan.swaps.map((s) => `<li><s>${esc(s.from.name)}</s> <span class="muted">(${esc(s.why)})</span> <span aria-hidden="true">→</span><span class="sr-only">swapped for</span> <b>${esc(s.to.name)}</b></li>`).join('')}</ul></div>` : '';
    const postName = box.post ? `the ${esc(box.post.network)} post${box.post.author ? ` by ${esc(box.post.author)}` : ''}` : '';
    const fromPost = !box.post ? '' : plan.fixed
      ? `<p class="box-saved-note">Exactly the box from ${postName}: one of each, at today's prices from any shop. Only stock swaps anything. <button type="button" class="linkish" data-box-post="refine">Make it fit my shops and budget</button></p>`
      : `<p class="box-saved-note">Built from ${postName}: its chocolates go in first, then your budget fills the rest. <button type="button" class="linkish" data-box-post="exact">Use exactly the post's box</button></p>`;
    const exactPost = plan.fixed && box.postMode === 'exact';
    if (!picks.length && plan.fixed) {
      return `<h3>None of this box is available right now</h3>
        <p>None of its chocolates, or anything close to them, has a price at these shops, or they're out of stock there. Start again to build a new one.</p>${missingNote}${box.post ? `<p><button type="button" class="btn ghost" data-box-post="refine">Make it fit my shops and budget</button></p>` : ''}`;
    }
    if (!picks.length) {
      return `<h3>Nothing fits yet</h3>
        <p>${plan.pricedCount ? `No chocolate with a known price fits £${box.budget} with these choices. Try a bigger budget, more shops or more flavours${boxModes().only ? ', or turn off Only selected flavours' : ''}.` : 'None of the chocolates at your shops has a price yet.'}</p>
        ${plan.extras.length ? `<p class="muted">Sold at your shops but no price yet: ${plan.extras.map((u) => esc(u.c.name)).join(', ')}.</p>` : ''}
        ${boxModePanel()}`;
    }
    const tile = (label, value, sub, cls = '') => `<div class="tile ${cls}"><span class="tile-label">${label}</span><span class="tile-value">${value}</span><span class="tile-sub">${sub}</span></div>`;
    lastTotals = { total, pieces: unknownPieces ? 0 : pieces, flavours: flavours.map((g) => ({ name: g, pieces: stacked.get(g).pieces })) };
    return `${box.hidePrices ? `<p class="box-saved-note">A box shared with you, with prices hidden. <button type="button" class="linkish" data-box-show-prices="1">Show prices</button></p>` : fromPost || (plan.fixed ? `<p class="box-saved-note">A saved box: the same chocolates, with today's prices and stock. Change a quantity or an option below, or start again to build your own.</p>` : '')}
      ${swapNote}
      ${missingNote}
      ${exactPost ? '' : boxModePanel()}
      <div class="tiles box-tiles">
        ${tile('Total', money(total), plan.left < -1e-9 ? `${money(-plan.left)} over £${box.budget}` : `${money(plan.left)} left of £${box.budget}`, 'pv')}
        ${tile('Pieces', pieces || '—', [plural(packs, 'pack'), unknownPieces ? `${unknownPieces} with an unknown count` : ''].filter(Boolean).join(' · '))}
        ${boxModes().weight
          ? tile('Weight', grams ? weightText(grams) : '—', unknownGrams ? `${plural(unknownGrams, 'pack')} with an unknown weight` : `<span class="pv">${money((total / grams) * 100)} per 100g</span>`)
          : tile('Per piece', pieces && !unknownPieces ? money(total / pieces) : '—', pieces && !unknownPieces ? 'average' : 'needs every piece count', 'pv')}
        ${tile('Flavours', flavours.length, `from ${plural(picks.length, 'chocolate')}`)}
      </div>
      <h3>Flavours in your box</h3>
      <ul class="flavour-stack">${flavourRows}</ul>
      ${stacked.has('Mint') && flavours.length > 1 ? `<p class="box-tip"><span aria-hidden="true">🌿</span> <span><b>Keep the mints apart.</b> Mint's scent travels, even through foil, so other chocolates packed with them can end up tasting minty. Keep them in their own bag or tub until the box is opened.</span></p>` : ''}
      ${plan.left < -1e-9 ? `<p class="box-note pv">The quantities you set come to ${money(-plan.left)} more than your £${box.budget} budget. Lower a quantity or raise the budget.</p>` : ''}
      ${plan.pushedOut.length ? `<p class="box-note">Left out to make room for your quantities: ${plan.pushedOut.map(esc).join(', ')}.</p>` : ''}
      ${picks.some((x) => nonVegan(x.c).length) ? `<div class="nv-banner" role="note"><span class="nv-icon" aria-hidden="true">⚠</span><span><b>Not everything here is vegan.</b> ${picks.filter((x) => nonVegan(x.c).length).map((x) => `${esc(x.c.name)}: ${esc(nonVeganText(x.c))}`).join('; ')}. Take those out before the rest go in the selection box.</span></div>` : ''}
      <h3>Shopping list</h3>
      ${[...byShop.entries()].map(([shop, xs]) => `<section class="box-shop">
          <header>${shopIcon(shop, null, 'small')}<b>${esc(shop)}</b><span class="muted pv">${money(xs.reduce((n, x) => n + x.price * x.count, 0))}</span></header>
          <ul>${xs.map((x) => `<li${x.swaps ? ' class="swapped"' : ''}>
            <div class="box-item">
              <span><button type="button" class="linkish" data-open="${esc(x.c.id)}" aria-haspopup="dialog">${esc(x.c.name)}</button>${x.s.size ? ` <span class="muted">${esc(x.s.size)}</span>` : ''}</span>
              ${x.swaps ? `<span class="swap-tag">Swapped in for ${x.swaps.map((s) => `${esc(s.from.name)} (${esc(s.why)})`).join(' and ')}</span>` : ''}
              <span class="small muted">${x.pieces ? `${x.pieces} pieces a pack` : 'pieces unknown'}${x.c.flavours.length ? ` · ${esc(stackText(x.c))}` : ''}</span>
              ${nonVegan(x.c).length ? `<span class="nv-text">${WARN}Not vegan: ${esc(nonVeganText(x.c))}</span>` : ''}<span class="small muted">${['warn', 'bad'].includes(LINK[x.kind].tone) ? ` · ${esc(LINK[x.kind].label.toLowerCase())}` : ''}${x.lp.fresh ? '' : `<span class="pv"> · price from ${esc(ago(x.lp.at))}</span>`}</span>
            </div>
            <span class="qty" role="group" aria-label="Quantity of ${esc(x.c.name)}"><span class="qty-label" aria-hidden="true">Qty</span><button type="button" data-box-dec="${esc(x.c.id)}" aria-label="One fewer ${esc(x.c.name)}, ${x.count} now" ${x.count <= 1 ? 'disabled' : ''}>−</button><b aria-hidden="true">${x.count}</b><button type="button" data-box-inc="${esc(x.c.id)}" aria-label="One more ${esc(x.c.name)}, ${x.count} now">+</button></span>
            <span class="box-price pv"><b>${money(x.price * x.count)}</b>${x.count > 1 ? `<br><span class="small muted">${x.count} × ${money(x.price)}</span>` : ''}${x.useMember ? `<br><span class="small muted">${esc(memberLabel(x.s.shop))}</span>` : x.lp.was && x.lp.fresh ? ` <s class="was"><span class="sr-only">was </span>${money(x.lp.was)}</s>` : ''}</span>
            <span class="box-actions">${x.s.url ? `<a href="${esc(x.s.url)}" target="_blank" rel="noopener" aria-label="${esc(x.c.name)} at ${esc(shop)} (opens in a new tab)">↗</a>` : ''}</span>
          </li>`).join('')}</ul>
        </section>`).join('')}
      ${plan.fixed ? '' : `<p class="muted small box-how">${boxHow()}</p>`}
      ${boxShareMenu(plan)}
      ${boxGallery()}`;
  }

  // ---------------------------------------------------------------------------
  // Sharing a box: a ready-made post with the hashtag. Posts that link back to
  // the builder are collected under "Boxes people built", not as sightings.
  // ---------------------------------------------------------------------------
  const BLUESKY_LIMIT = 300;
  const listText = (xs, and = 'and') => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} ${and} ${xs.at(-1)}` : xs[0] || '');
  const chars = (s) => [...s].length;
  // Bluesky shows long links shortened (host + 13 characters + …), and counts them that way.
  const blueskyLength = (text) => chars(text.replace(/https?:\/\/\S+/g, (u) => {
    try { const x = new URL(u); const path = (x.pathname === '/' ? '' : x.pathname) + x.search + x.hash; return x.host + (path.length > 15 ? `${path.slice(0, 13)}...` : path); } catch { return u; }
  }));
  let sharePrices = true;
  try { sharePrices = localStorage.getItem('share-prices') !== '0'; } catch { /* no storage */ }
  const sharingPrices = () => sharePrices && !box.hidePrices;
  const shareUrl = (plan) => boxUrl(plan, { prices: sharingPrices() });

  function boxPostText(plan, { total, pieces }) {
    const shops = unique(plan.picks.map((x) => x.s.shop));
    const head = `I built a vegan selection box: ${plural(plan.picks.length, 'chocolate')}${pieces ? `, ${pieces} pieces` : ''}${sharingPrices() ? ` for ${money(total)}` : ''} from ${listText(shops)} 🎁`;
    const names = plan.picks.map((x) => (x.count > 1 ? `${x.count} × ${x.c.name}` : x.c.name));
    const text = (n) => [head, names.slice(0, n).join(', ') + (n < names.length ? ` and ${names.length - n} more` : ''), `${hashtag()} ${shareUrl(plan)}`].join('\n\n');
    // Name as many chocolates as fit in a Bluesky post.
    let n = names.length;
    while (n > 1 && blueskyLength(text(n)) > BLUESKY_LIMIT) n--;
    return text(n);
  }

  // The image they would share, drawn after each render of a finished box.
  const BLANK_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  let preview = { key: '', url: '', blob: null };
  let previewJob = 0;
  const previewKey = (plan) => `${boxHash(plan)}|${sharingPrices()}`;
  function previewAlt(plan, totals) {
    const names = plan.picks.map((x) => (x.count > 1 ? `${x.count} × ${x.c.name}` : x.c.name));
    return `The image: "My box", ${[plural(plan.picks.length, 'chocolate'), totals.pieces ? `${totals.pieces} pieces` : '', sharingPrices() ? money(totals.total) : ''].filter(Boolean).join(', ')}, listing ${listText(names)}, with ${hashtag()}.`;
  }
  async function updatePreview() {
    const plan = lastPlan;
    if (!$('#box-preview') || !plan?.picks.length) return;
    const key = previewKey(plan);
    if (key === preview.key) return;
    const job = ++previewJob;
    const blob = await boxImage(plan, lastTotals, sharingPrices());
    if (job !== previewJob || !blob) return;
    if (preview.url) URL.revokeObjectURL(preview.url);
    preview = { key, url: URL.createObjectURL(blob), blob };
    const img = $('#box-preview');
    if (img) { img.src = preview.url; img.closest('.box-preview')?.classList.remove('loading'); }
  }

  // The ways to share a box, always shown under it: the image with a ready-made
  // post (words, hashtag and link), the link, or the shopping list.
  function boxShareMenu(plan) {
    const ready = preview.key === previewKey(plan);
    return `<section class="box-share" aria-labelledby="box-share-title">
        <h3 id="box-share-title">Share this box</h3>
        <div id="box-share-menu" class="box-share-menu">
          <figure class="box-preview ${ready ? '' : 'loading'}">
            <img id="box-preview" width="1080" height="1350" src="${ready ? preview.url : BLANK_IMG}" alt="${esc(previewAlt(plan, lastTotals))}">
          </figure>
          <div class="box-share-options">
            ${box.hidePrices ? '' : `<label class="check"><input type="checkbox" id="box-share-prices" ${sharePrices ? 'checked' : ''}> Include prices</label>`}
            <div class="box-share-option">
              <button type="button" class="btn" data-box-share="post">Share image and post</button>
              <p class="small muted">This image, a few words about your box with ${esc(hashtag())}, and its link. Post it on Bluesky or Mastodon and it shows up under <i>Boxes people built</i>.</p>
            </div>
            <button type="button" class="btn ghost" data-box-share="link">Copy link</button>
            <button type="button" class="btn ghost" data-box-share="copy-list">Copy shopping list</button>
            <button type="button" class="btn ghost" data-box-share="download-list">Download shopping list</button>
            <p class="small" id="box-share-status" role="status"></p>
          </div>
        </div>
      </section>`;
  }

  // The shopping list as plain text, shop by shop, with a box to tick for each pack.
  function shoppingList(plan, totals) {
    const prices = sharingPrices();
    const packs = plan.picks.reduce((n, x) => n + x.count, 0);
    const byShop = new Map();
    for (const x of plan.picks) { if (!byShop.has(x.s.shop)) byShop.set(x.s.shop, []); byShop.get(x.s.shop).push(x); }
    const lines = ['My vegan selection box', [plural(packs, 'pack'), totals.pieces ? `${totals.pieces} pieces` : '', prices ? money(totals.total) : '', prices ? `prices from ${fmtDate(new Date().toISOString(), true)}` : ''].filter(Boolean).join(' · ')];
    for (const [shop, xs] of byShop) {
      lines.push('', prices ? `${shop} (${money(xs.reduce((n, x) => n + x.price * x.count, 0))})` : shop);
      for (const x of xs) {
        lines.push(`[ ] ${x.count > 1 ? `${x.count} × ` : ''}${x.c.name}${x.s.size ? ` (${x.s.size})` : ''}${prices ? ` · ${money(x.price * x.count)}` : ''}`);
        if (nonVegan(x.c).length) lines.push(`    Not vegan: ${nonVeganText(x.c)}`);
      }
    }
    if (totals.flavours.length) lines.push('', `Flavours: ${totals.flavours.map((fl) => `${fl.name}${fl.pieces ? ` ${fl.pieces}` : ''}`).join(', ')}`);
    lines.push('', `Open this box online: ${shareUrl(plan)}`);
    return lines.join('\n');
  }
  function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  async function shareBox(how) {
    const plan = lastPlan;
    if (!plan?.picks.length) return;
    const status = $('#box-share-status');
    const say = (msg) => { if (status) status.textContent = msg; };
    const copy = (text) => navigator.clipboard.writeText(text).then(() => true, () => false);
    if (how === 'link') return say(await copy(shareUrl(plan)) ? 'Link copied.' : 'Couldn\'t copy in this browser.');
    if (how === 'copy-list') return say(await copy(shoppingList(plan, lastTotals)) ? 'Shopping list copied.' : 'Couldn\'t copy in this browser. Download it instead.');
    if (how === 'download-list') {
      const name = 'vegan-selection-box-shopping-list.txt';
      download(new Blob([shoppingList(plan, lastTotals)], { type: 'text/plain;charset=utf-8' }), name);
      return say(`Saved ${name} to your downloads.`);
    }
    if (how !== 'post') return;
    const text = boxPostText(plan, lastTotals);
    say('Making the image…');
    const blob = preview.key === previewKey(plan) && preview.blob ? preview.blob : await boxImage(plan, lastTotals, sharingPrices());
    const file = blob && new File([blob], 'my-vegan-selection-box.png', { type: 'image/png' });
    // The device's share sheet, with the image and the words together.
    if (file && navigator.canShare?.({ files: [file], text })) {
      say('');
      try { await navigator.share({ files: [file], text }); } catch { /* closed without sharing */ }
      return;
    }
    // No share sheet for images here: save the image and copy the words.
    if (file) download(blob, file.name);
    const copied = await copy(text);
    say([file ? 'Saved the image to your downloads' : 'Couldn\'t make the image in this browser', copied ? 'and copied the post with its link. Paste it into a new post and add the image.' : 'but couldn\'t copy the post. Use Copy link instead.'].join(' '));
  }

  // A picture of the box, sized for a phone screen or a photo post (1080 × 1350).
  async function boxImage(plan, totals, prices = true) {
    const W = 1080, H = 1350, P = 72;
    const SANS = '"Nunito Sans", system-ui, sans-serif';
    const SERIF = 'Fraunces, Georgia, serif';
    await Promise.all(['800 76px Fraunces', '800 30px "Nunito Sans"', '600 30px "Nunito Sans"'].map((f) => document.fonts?.load(f).catch(() => null)));
    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    if (!g) return null;
    const rr = (x, y, w, h, r) => { g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); g.fill(); };
    // Background, like the site's.
    g.fillStyle = '#0d2419'; g.fillRect(0, 0, W, H);
    for (const [x, y, r, c] of [[W / 2, -120, 950, '43,94,67'], [W, H, 720, '42,15,21']]) {
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      grd.addColorStop(0, `rgb(${c})`); grd.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = grd; g.fillRect(0, 0, W, H);
    }
    // Foil stripe.
    ['#b8283a', '#e6b450', '#2f8f5b', '#6a3fa0', '#d9682b', '#2b6cb0'].forEach((c, i, all) => { g.fillStyle = c; g.fillRect((W / all.length) * i, 0, W / all.length + 1, 18); });

    let y = P + 40;
    g.textBaseline = 'alphabetic';
    g.fillStyle = '#e6b450'; g.font = `800 28px ${SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = '6px';
    g.fillText('VEGAN SELECTION BOX', P, y);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    y += 88;
    g.fillStyle = '#fff8ec'; g.font = `800 80px ${SERIF}`;
    g.fillText('My box', P, y);

    // Tiles.
    y += 44;
    const tiles = [...(prices ? [['Total', money(totals.total)]] : []), ['Pieces', totals.pieces ? String(totals.pieces) : '—'], ['Chocolates', String(plan.picks.reduce((n, x) => n + x.count, 0))], ['Flavours', String(totals.flavours.length)]];
    const gap = 18, tw = (W - 2 * P - gap * (tiles.length - 1)) / tiles.length, th = 128;
    tiles.forEach(([label, value], i) => {
      const x = P + i * (tw + gap);
      g.fillStyle = '#fff8ec'; rr(x, y, tw, th, 22);
      g.fillStyle = '#6b5646'; g.font = `800 23px ${SANS}`; g.fillText(label, x + 22, y + 42);
      g.fillStyle = '#2a1d14';
      let size = 46;
      do g.font = `800 ${size}px ${SANS}`; while (g.measureText(value).width > tw - 44 && --size > 16);
      g.fillText(value, x + 22, y + 100);
    });
    y += th + 34;

    // Flavours as chips.
    g.font = `800 26px ${SANS}`;
    let x = P;
    for (const f of totals.flavours) {
      const label = `${flavourIcon(f.name) ? `${flavourIcon(f.name)} ` : ''}${f.name}${f.pieces ? ` ${f.pieces}` : ''}`;
      const w = g.measureText(label).width + 36;
      if (x + w > W - P) { x = P; y += 58; }
      g.fillStyle = 'rgba(255,248,236,.14)'; rr(x, y, w, 46, 23);
      g.fillStyle = '#fff8ec'; g.fillText(label, x + 18, y + 32);
      x += w + 12;
    }
    y += 46 + 50;

    // What's in it: every chocolate, in full. The text shrinks, and the list
    // splits into columns, until it all fits; long names wrap rather than cut.
    g.fillStyle = '#e6b450'; g.font = `800 26px ${SANS}`;
    if ('letterSpacing' in g) g.letterSpacing = '4px';
    g.fillText('IN THE BOX', P, y);
    if ('letterSpacing' in g) g.letterSpacing = '0px';
    y += 30;
    const footerTop = H - P - 40;
    const listBottom = footerTop - 54;
    const items = plan.picks.map((p) => ({
      name: `${p.count > 1 ? `${p.count} × ` : ''}${p.c.name}`,
      sub: `${p.s.shop}${p.s.size ? ` · ${p.s.size}` : ''}${prices ? ` · ${money(p.price * p.count)}` : ''}`,
    }));
    // Lines of text no wider than max, or null if a single word is too wide.
    const wrap = (text, font, max) => {
      g.font = font;
      const lines = [];
      let line = '';
      for (const word of text.split(' ')) {
        if (g.measureText(word).width > max) return null;
        const next = line ? `${line} ${word}` : word;
        if (g.measureText(next).width <= max) line = next;
        else { lines.push(line); line = word; }
      }
      if (line) lines.push(line);
      return lines;
    };
    const COL_GAP = 40;
    const layoutAt = (size, cols) => {
      const colW = (W - 2 * P - COL_GAP * (cols - 1)) / cols;
      const nameFont = `800 ${size}px ${SANS}`, subFont = `600 ${Math.round(size * 0.75)}px ${SANS}`;
      const nameH = size * 1.18, subH = size * 0.75 * 1.3, gapH = size * 0.6;
      const placed = [];
      let col = 0, cy = y;
      for (const it of items) {
        const name = wrap(it.name, nameFont, colW);
        const sub = wrap(it.sub, subFont, colW);
        if (!name || !sub) return null;
        const h = name.length * nameH + sub.length * subH;
        if (cy + h > listBottom && cy > y) { col++; cy = y; }
        if (col >= cols || cy + h > listBottom) return null;
        placed.push({ x: P + col * (colW + COL_GAP), y: cy, name, sub });
        cy += h + gapH;
      }
      return { placed, nameFont, subFont, nameH, subH };
    };
    // The largest text that fits, with as few columns as that allows.
    let layout = null;
    for (let size = 40; size >= 10 && !layout; size--) for (let cols = 1; cols <= 4 && !layout; cols++) layout = layoutAt(size, cols);
    for (const it of layout?.placed || []) {
      let ty = it.y;
      g.textBaseline = 'top';
      g.fillStyle = '#fff8ec'; g.font = layout.nameFont;
      for (const l of it.name) { g.fillText(l, it.x, ty); ty += layout.nameH; }
      g.fillStyle = '#f3d79a'; g.font = layout.subFont;
      for (const l of it.sub) { g.fillText(l, it.x, ty + 2); ty += layout.subH; }
      g.textBaseline = 'alphabetic';
    }

    // Footer.
    g.fillStyle = 'rgba(255,248,236,.2)'; g.fillRect(P, footerTop - 34, W - 2 * P, 2);
    g.fillStyle = '#e6b450'; g.font = `800 34px ${SANS}`; g.fillText(hashtag(), P, footerTop + 20);
    g.fillStyle = '#fff8ec'; g.font = `600 28px ${SANS}`; g.textAlign = 'right'; g.fillText('veganselectionbox.co.uk', W - P, footerTop + 20);
    return new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
  }

  function boxGallery() {
    const boxes = data.boxes || [];
    const picked = (data.picked_posts || []).filter((p) => p.box);
    const items = newestFirst([...picked.map((p) => [p, () => pickedItem(p)]), ...boxes.map((p) => [p, () => postItem(p, false, p.box_hash)])]);
    return `<section class="box-gallery" aria-labelledby="box-gallery-title">
        <h3 id="box-gallery-title">Boxes people built</h3>
        ${items.length ? `<ul class="posts">${items.map(([, html]) => html()).join('')}</ul>` : '<p class="muted small">None yet. Yours could be the first.</p>'}
      </section>`;
  }

  function postChoice() {
    const p = box.post;
    const names = p.chocolates.map((id) => data.chocolates.find((c) => c.id === id)?.name).filter(Boolean);
    return `<h3>The box from the ${esc(p.network)} post${p.author ? ` by ${esc(p.author)}` : ''}</h3>
      <p class="muted">${plural(names.length, 'chocolate')}: ${names.map(esc).join(', ')}.</p>
      <div class="box-fork">
        <button type="button" class="box-fork-card" data-box-post="exact"><b>Exactly this box</b>
          <span>One of each, at today's prices from any shop. Only something out of stock or no longer sold is swapped for the nearest match.</span></button>
        <button type="button" class="box-fork-card" data-box-post="refine"><b>Make it fit me</b>
          <span>Go through your shops, budget and flavours. Its chocolates go in first, swapped for the nearest match where your shops don't sell them, and the rest of your budget fills the box.</span></button>
      </div>`;
  }

  let shownStep = null;
  function renderBox() {
    const key = focusKey(document.activeElement);
    const choosing = !!box.post && !box.postMode;
    const moved = shownStep !== (choosing ? 'post' : box.step);
    shownStep = choosing ? 'post' : box.step;
    if (choosing) {
      $('#box-content').innerHTML = `
      <div class="detail-foil" style="--foil:var(--gold)"></div>
      <div class="detail-body">
        <header><h2 id="box-title">Build your own box</h2></header>
        <div class="box-step">${postChoice().replace('<h3>', '<h3 tabindex="-1">')}</div>
        <footer class="box-nav"><span></span><button type="button" class="btn ghost" data-box-restart="1">Build my own box instead</button></footer>
      </div>`;
      if ($('#box').open && moved) $('#box .box-step h3')?.focus();
      return;
    }
    $('#box-content').innerHTML = `
      <div class="detail-foil" style="--foil:var(--gold)"></div>
      <div class="detail-body">
        <header><h2 id="box-title">Build your own box</h2></header>
        <ol class="steps" aria-label="Steps">${STEPS.map((t, i) => `<li class="${i === box.step ? 'on' : i < box.step ? 'done' : ''}"><button type="button" data-box-step="${i}" ${i === box.step ? 'aria-current="step"' : ''} ${i > box.step && !boxStepValid() ? 'disabled' : ''}>${i + 1}. ${t}</button></li>`).join('')}</ol>
        <div class="box-step${box.step === 3 && box.hidePrices ? ' prices-hidden' : ''}">${boxStep().replace('<h3>', '<h3 tabindex="-1">')}</div>
        <footer class="box-nav">
          ${box.step ? '<button type="button" class="btn ghost" data-box-go="-1">Back</button>' : '<span></span>'}
          ${box.step < 3 ? `<span class="muted small">${boxSummary()}</span><button type="button" class="btn" data-box-go="1" ${boxStepValid() ? '' : 'disabled'}>${box.step === 2 ? 'Build my box' : 'Next'}</button>` : '<button type="button" class="btn" data-box-restart="1">Start again</button>'}
        </footer>
      </div>`;
    // A new step moves focus to its heading so it is read out; otherwise focus
    // goes back to the control that was used.
    const dlg = $('#box');
    if (!dlg.open) return;
    const hash = box.step === 3 && lastPlan?.picks.length ? boxHash(lastPlan, { prices: !box.hidePrices }) : '#box';
    if (location.hash !== hash) history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    if (moved) $('.box-step h3', dlg)?.focus();
    else restoreFocus(key && `#box ${key}`, '#box .box-step h3');
    updatePreview();
  }
  const boxStepValid = () => (box.shops || boxShops()).length > 0 && box.budget > 0;
  // The flavour step's allergy choice: chips for each allergen to leave out, with
  // how many chocolates are known to be free from it.
  // The flavour step's texture choice: optional, any of the picked ones.
  function boxTextures() {
    const on = new Set(box.textures);
    const chips = TEXTURES.map((t) => `<button type="button" class="fchip-btn ${on.has(t) ? 'on' : ''}" data-box-texture="${esc(t)}" aria-pressed="${on.has(t)}">${esc(t)}<span class="n">${data.chocolates.filter((c) => textures(c).includes(t)).length}</span></button>`).join('');
    return `<fieldset class="box-free">
        <legend>Which textures? <span class="muted small">(optional)</span></legend>
        <p class="muted small">Pick any you'd like, or none for every texture. A pack goes in if it has pieces of at least one you picked. Soft filled is creams, truffles and pralines; chewy filled is caramel, nougat or marzipan; liquid filled is liqueurs.</p>
        <div class="facet-chips">${chips}</div>
      </fieldset>`;
  }
  function boxAllergens() {
    const keys = ALLERGEN_KEYS();
    if (!keys.length) return '';
    const on = new Set(box.free);
    const chips = keys.map((k) => `<button type="button" class="fchip-btn ${on.has(k) ? 'on' : ''}" data-box-free="${esc(k)}" aria-pressed="${on.has(k)}">${esc(allergenLabel(k))}<span class="n">${data.chocolates.filter((c) => freeFrom(c, k, box.traces)).length}</span></button>`).join('');
    const known = data.chocolates.filter((c) => allergensKnown(c, box.traces)).length;
    return `<fieldset class="box-free">
        <legend>Any allergies?</legend>
        <p class="muted small">Pick any the box must be free from. The numbers are how many chocolates are known to be free from each. Only ${known} of ${data.chocolates.length} have allergen information so far; the rest are left out when you pick one.</p>
        <div class="facet-chips">${chips}</div>
        <label class="check"><input type="checkbox" id="box-traces" ${box.traces ? 'checked' : ''}> Also leave out “may contain”</label>
        <p class="muted small">From the pack or Open Food Facts; it can be wrong or out of date. Always check the pack. ${OFF_CREDIT}</p>
      </fieldset>`;
  }

  function boxSummary() {
    const { priced, unpriced } = boxCandidates();
    return `${plural(priced.length + unpriced.length, 'chocolate')} at your shops, ${priced.length} with a price`;
  }

  function initBox() {
    const dlg = $('#box');
    // Drop remembered flavours that are no longer on the shared list.
    box.flavours = (box.flavours || []).filter((k) => FLAVOUR_ORDER.includes(k));
    box.free = (box.free || []).filter((k) => ALLERGEN_KEYS().includes(k));
    box.textures = (box.textures || []).filter((t) => TEXTURES.includes(t));
    const restart = () => { Object.assign(box, { step: 0, qty: {}, fixed: null, source: null, post: null, postMode: null, hidePrices: false }); };
    const open = () => { restart(); renderBox(); if (!dlg.open) dlg.showModal(); };
    // A post's box: first you choose between exactly that box, or one made to fit
    // your shops, budget and flavours (going through each step again).
    buildFromPost = (p) => {
      if (!p?.chocolates?.length) return;
      restart();
      box.post = { chocolates: [...p.chocolates], network: p.network, author: p.author };
      shownStep = null;
      if (!dlg.open) dlg.showModal();
      renderBox();
      dlg.scrollTop = 0;
    };
    // Exactly: one of each, at any shop; the budget goes up to fit it if it has to.
    // Fit me: its chocolates kept as quantities of one, starting at your shops.
    const choosePost = (mode, counts) => {
      const one = counts || Object.fromEntries(box.post.chocolates.map((id) => [id, 1]));
      box.postMode = mode;
      box.hidePrices = false;
      if (mode === 'exact') {
        Object.assign(box, { fixed: one, qty: {}, step: 3, savedShops: box.shops, shops: null });
        const total = planBox().picks.reduce((n, x) => n + x.price * x.count, 0);
        if (total > box.budget) box.budget = Math.ceil(total / 5) * 5;
      } else {
        Object.assign(box, { qty: one, fixed: null, step: 0, shops: box.savedShops !== undefined ? box.savedShops : box.shops });
        delete box.savedShops;
      }
    };
    // A box link (shared, saved or bookmarked) opens straight on that box.
    const openLink = (hash) => {
      const saved = readBoxHash(hash);
      if (!saved) return open();
      Object.assign(box, saved, { step: 3, qty: {}, source: null, post: null, postMode: null });
      shownStep = null;
      if (!dlg.open) dlg.showModal();
      renderBox();
    };
    // A saved, shared or post box becomes your own, keeping every quantity.
    const leaveFixed = () => {
      if (box.post) {
        const step = box.step;
        choosePost('refine', { ...box.fixed });
        box.step = step;
        return;
      }
      Object.assign(box, { qty: { ...box.fixed }, fixed: null, source: null, hidePrices: false });
    };
    dlg.addEventListener('close', () => { if (isBoxHash()) history.replaceState(null, '', location.pathname + location.search); });
    addEventListener('hashchange', () => { if (isBoxHash()) openLink(location.hash); });
    $$('[data-open-box]').forEach((b) => b.addEventListener('click', open));
    $('#box-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) return dlg.close();
      const link = e.target.closest('a[data-box-open]');
      if (link) { e.preventDefault(); return openLink(link.dataset.boxOpen); }
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.buildBox != null) return buildFromPost(data.picked_posts[Number(t.dataset.buildBox)]);
      const d = t.dataset;
      if (d.boxShop) {
        const set = new Set(box.shops || boxShops());
        set.has(d.boxShop) ? set.delete(d.boxShop) : set.add(d.boxShop);
        box.shops = [...set];
      } else if (d.boxAll) box.shops = d.boxAll === '1' ? boxShops() : [];
      else if (d.boxBudget) box.budget = Number(d.boxBudget);
      else if (d.boxInc || d.boxDec) {
        const id = d.boxInc || d.boxDec;
        const pick = lastPlan?.picks.find((x) => x.c.id === id);
        const n = Math.max(1, (pick?.count || 1) + (d.boxInc ? 1 : -1));
        if (box.fixed) box.fixed[pick?.fixedId || id] = n;
        else box.qty[pick?.fixedId || id] = n; // kept even at 1, so the box doesn't top it up again
      }
      else if (d.boxFlavour) {
        const set = new Set(box.flavours);
        set.has(d.boxFlavour) ? set.delete(d.boxFlavour) : set.add(d.boxFlavour);
        box.flavours = [...set];
      } else if (d.boxTexture) {
        const set = new Set(box.textures);
        set.has(d.boxTexture) ? set.delete(d.boxTexture) : set.add(d.boxTexture);
        box.textures = TEXTURES.filter((t) => set.has(t));
      } else if (d.boxFree) {
        const set = new Set(box.free);
        set.has(d.boxFree) ? set.delete(d.boxFree) : set.add(d.boxFree);
        box.free = ALLERGEN_KEYS().filter((k) => set.has(k));
      } else if (d.boxGo) box.step = Math.max(0, Math.min(3, box.step + Number(d.boxGo)));
      else if (d.boxStep) box.step = Number(d.boxStep);
      else if (d.boxRestart) restart();
      else if (d.boxPost && box.post) choosePost(d.boxPost, d.boxPost === 'exact' ? null : box.fixed && { ...box.fixed });
      else if (d.open) return openDetail(d.open);
      else if (d.boxShare) return shareBox(d.boxShare);
      else if (d.boxShowPrices) box.hidePrices = false;
      else if (d.boxForget) storeSaved(savedBoxes().filter((_, i) => i !== Number(d.boxForget)));
      else return;
      // Leaving a saved box's result goes back to building: its quantities carry over.
      if (box.fixed && box.step < 3) leaveFixed();
      saveBox();
      renderBox();
      $('.box-step', dlg)?.scrollIntoView?.({ block: 'nearest' });
    });
    // Typing a budget updates in place, so the Next button isn't redrawn mid-click.
    dlg.addEventListener('input', (e) => {
      if (e.target.id !== 'box-budget') return;
      box.budget = Math.max(0, Number(e.target.value) || 0);
      saveBox();
      $$('[data-box-budget]', dlg).forEach((b) => b.classList.toggle('on', Number(b.dataset.boxBudget) === box.budget));
      $$('[data-box-go="1"]', dlg).forEach((b) => { b.disabled = !boxStepValid(); });
    });
    dlg.addEventListener('change', (e) => {
      const id = e.target.id;
      if (id === 'box-loyalty') box.loyalty = e.target.checked;
      else if (id === 'box-noalcohol') box.noAlcohol = e.target.checked;
      else if (id === 'box-vegan') box.veganOnly = e.target.checked;
      else if (id === 'box-allvegan') box.allVegan = e.target.checked;
      else if (id === 'box-traces') box.traces = e.target.checked;
      else if (['box-goal-value', 'box-goal-weight', 'box-goal-variety', 'box-fewest', 'box-only'].includes(id)) {
        if (e.target.name === 'box-goal') { box.variety = e.target.value === 'variety'; box.byWeight = e.target.value === 'weight'; }
        else if (id === 'box-fewest') box.fewestShops = e.target.checked;
        else box.onlyFlavours = e.target.checked;
        // A saved or shared box becomes your own again, keeping its quantities.
        if (box.fixed) leaveFixed();
      } else if (id === 'box-share-prices') {
        sharePrices = e.target.checked;
        try { localStorage.setItem('share-prices', sharePrices ? '1' : '0'); } catch { /* no storage */ }
      } else return;
      saveBox();
      renderBox();
    });
    if (isBoxHash()) openLink(location.hash);
  }

  // ---------------------------------------------------------------------------
  // Page state <-> URL, so a filtered view can be shared
  // ---------------------------------------------------------------------------
  function readUrl() {
    const p = new URLSearchParams(location.search);
    state.q = p.get('q') || '';
    state.sort = SORTS[p.get('sort')] ? p.get('sort') : 'stock';
    state.view = ['cards', 'table', 'shops'].includes(p.get('view')) ? p.get('view') : 'cards';
    for (const f of FACETS) state.filters[f.key] = new Set((p.get(f.key) || '').split('|').filter(Boolean));
    state.traces = p.get('traces') === '1';
  }
  function writeUrl() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.sort !== 'stock') p.set('sort', state.sort);
    if (state.view !== 'cards') p.set('view', state.view);
    for (const f of FACETS) if (state.filters[f.key].size) p.set(f.key, [...state.filters[f.key]].join('|'));
    if (state.traces) p.set('traces', '1');
    const qs = p.toString();
    history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
  }

  const lastRank = (c) => (c.discontinued ? 2 : c.online_only ? 1 : 0);
  function render() {
    const key = focusKey(document.activeElement);
    const { textMatch, fuzzyUsed } = runSearch();
    const list = data.chocolates.filter((c) => textMatch(c) && passesFacets(c)).sort((a, b) => lastRank(a) - lastRank(b) || SORTS[state.sort](a, b));

    renderFacets(textMatch);

    const meta = [`Showing <b>${list.length}</b> of ${data.chocolates.length} products`];
    if (fuzzyUsed.length) meta.push(`no exact match for ${fuzzyUsed.map((w) => `“${esc(w)}”`).join(', ')}, so close spellings are included`);
    $('#result-meta').innerHTML = meta.join(' · ');

    $('#list').innerHTML = !list.length
      ? '<p class="empty">Nothing matches. Try fewer words or clear the filters.</p>'
      : state.view === 'table'
        ? table(list)
        : state.view === 'shops'
          ? shopView(list)
          : `<div class="grid">${list.map(card).join('')}</div>`;

    if ($('#q').value !== state.q) $('#q').value = state.q;
    $('#sort').value = state.sort;
    $$('.view-toggle [data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === state.view));
    writeUrl();
    // "Clear search and filters" removes itself, so focus goes to the search box.
    restoreFocus(key, '#q');
  }

  // ---------------------------------------------------------------------------
  // Tooltip for chart marks
  // ---------------------------------------------------------------------------
  function initTooltip() {
    const tip = $('#tooltip');
    const hide = () => {
      tip.hidden = true;
      $$('svg.history .cross').forEach((c) => c.setAttribute('visibility', 'hidden'));
    };
    document.addEventListener('pointermove', (e) => {
      const el = e.target.closest?.('[data-tip]');
      if (!el) return hide();
      tip.textContent = el.dataset.tip;
      tip.hidden = false;
      const x = Math.max(8, Math.min(e.clientX + 14, innerWidth - tip.offsetWidth - 8));
      tip.style.transform = `translate(${x}px, ${e.clientY + 16}px)`;
      const svg = el.closest('svg.history');
      if (svg && el.dataset.x) {
        const cross = $('.cross', svg);
        cross.setAttribute('x1', el.dataset.x);
        cross.setAttribute('x2', el.dataset.x);
        cross.setAttribute('visibility', 'visible');
      }
    });
    document.addEventListener('scroll', hide, { passive: true });
  }

  // "Why is this unavailable?" tooltips on the box options: Escape hides the one
  // showing (without closing the box), and it shows again once you move to
  // something else and come back.
  function initWhyTips() {
    const showing = () => $$('.opt.off:not(.tip-off)').filter((o) => o.matches(':hover') || o.contains(document.activeElement));
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const open = showing();
      if (!open.length) return;
      open.forEach((o) => o.classList.add('tip-off'));
      e.preventDefault();
      e.stopPropagation();
    }, true);
    const reset = (e) => $$('.opt.tip-off').forEach((o) => { if (!o.contains(e.target)) o.classList.remove('tip-off'); });
    document.addEventListener('mouseover', reset);
    document.addEventListener('focusin', reset);
  }

  // ---------------------------------------------------------------------------
  // Start
  // ---------------------------------------------------------------------------
  async function init() {
    try {
      const res = await fetch('data.json', { cache: 'no-cache' });
      data = await res.json();
      data.shops ||= {};
      data.flavours ||= [];
      FLAVOUR_ORDER = data.flavours.map((f) => f.name);
      FLAVOUR_ICON = Object.fromEntries(data.flavours.filter((f) => f.icon).map((f) => [f.name, f.icon]));
    } catch {
      $('#list').innerHTML = '<p class="empty">Couldn’t load the chocolate list. Try refreshing.</p>';
      return;
    }
    for (const c of data.chocolates) {
      splitEvenly(c);
      c._ev = evidence(c);
      c._price = priceInfo(c);
      c._idx = buildIndex(c);
    }

    readUrl();

    let typing;
    $('#q').addEventListener('input', (e) => {
      clearTimeout(typing);
      typing = setTimeout(() => { state.q = e.target.value; render(); }, 120);
    });
    $('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
    document.addEventListener('click', (e) => {
      const facet = e.target.closest('[data-facet]');
      if (facet) {
        const set = state.filters[facet.dataset.facet];
        if (set.has(facet.dataset.value)) set.delete(facet.dataset.value);
        else set.add(facet.dataset.value);
        return render();
      }
      if (e.target.closest('#clear-all')) {
        state.q = '';
        FACETS.forEach((f) => state.filters[f.key].clear());
        state.traces = false;
        return render();
      }
      const view = e.target.closest('.view-toggle [data-view]');
      if (view) { state.view = view.dataset.view; return render(); }
      const sort = e.target.closest('[data-sort]');
      if (sort) { state.sort = sort.dataset.sort; return render(); }
      const item = e.target.closest('#list [data-id]');
      if (item && !e.target.closest('a')) openDetail(item.dataset.id);
    });
    document.addEventListener('change', (e) => {
      if (e.target.id === 'filter-traces') { state.traces = e.target.checked; render(); }
    });
    const dlg = $('#detail');
    $('#detail-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) return dlg.close();
      const build = e.target.closest('[data-build-box]');
      if (build) { dlg.close(); buildFromPost(data.picked_posts[Number(build.dataset.buildBox)]); }
    });
    dlg.addEventListener('close', () => history.replaceState(null, '', location.pathname + location.search));
    addEventListener('hashchange', () => { if (location.hash.length > 1 && !isBoxHash()) openDetail(decodeURIComponent(location.hash.slice(1))); });

    // Remember whether the filter list is open across re-renders.
    $('#facets').addEventListener('toggle', (e) => { if (e.target.matches('.facet-box')) state.filtersOpen = e.target.open; }, true);

    initTooltip();
    initWhyTips();
    initBox();
    renderLive();
    renderSocial();
    render();
    if (location.hash.length > 1 && !isBoxHash()) openDetail(decodeURIComponent(location.hash.slice(1)));
  }

  // ---------------------------------------------------------------------------
  // Snow
  // ---------------------------------------------------------------------------
  // Off for anyone who asks their device for less motion, and anyone can stop it
  // with the button in the footer (remembered for next time).
  function snow() {
    const canvas = $('#snow');
    const toggle = $('#snow-toggle');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let on = true;
    let running = false;
    try { on = localStorage.getItem('snow') !== 'off'; } catch { /* no storage */ }
    const show = () => {
      toggle.hidden = false;
      toggle.lastElementChild.textContent = on ? 'Stop the snow' : 'Start the snow';
      canvas.hidden = !on;
    };
    toggle.addEventListener('click', () => {
      on = !on;
      try { localStorage.setItem('snow', on ? 'on' : 'off'); } catch { /* no storage */ }
      show();
      if (on && !running) tick();
    });
    show();
    const ctx = canvas.getContext('2d');
    let flakes = [];
    const resize = () => {
      canvas.width = innerWidth * devicePixelRatio;
      canvas.height = innerHeight * devicePixelRatio;
      flakes = Array.from({ length: Math.min(110, Math.round(innerWidth / 13)) }, () => ({
        x: Math.random() * canvas.width, y: Math.random() * canvas.height,
        r: (Math.random() * 2 + 0.6) * devicePixelRatio, s: Math.random() * 0.5 + 0.25, d: Math.random() * Math.PI * 2,
      }));
    };
    resize();
    addEventListener('resize', resize);
    function tick() {
      running = on;
      if (!on) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      for (const f of flakes) {
        f.y += f.s * devicePixelRatio;
        f.d += 0.01;
        f.x += Math.sin(f.d) * 0.3 * devicePixelRatio;
        if (f.y > canvas.height) { f.y = -5; f.x = Math.random() * canvas.width; }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      requestAnimationFrame(tick);
    }
    tick();
  }

  snow();
  init();
})();
