(() => {
  const DAY = 864e5;
  const FRESH_FOR = 7 * DAY;           // stock results older than this count as unknown
  const SPOTTED_FRESH_FOR = 21 * DAY;  // a sighting in a shop counts for 3 weeks
  const FOILS = ['#b8283a', '#6b2c91', '#d18a12', '#1f7a6d', '#2456a8', '#c4501d', '#a3266f', '#3f7d24', '#8c6a12'];

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const now = Date.now();

  const ago = (iso) => {
    const ms = now - Date.parse(iso);
    if (!Number.isFinite(ms)) return '';
    const h = Math.round(ms / 36e5);
    if (h < 1) return 'just now';
    if (h < 24) return `${h}h ago`;
    const d = Math.round(h / 24);
    if (d < 30) return `${d} day${d === 1 ? '' : 's'} ago`;
    return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const date = (iso) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const inSeason = () => { const d = new Date(); return d.getMonth() >= 9 || (d.getMonth() === 0 && d.getDate() <= 15); };
  const unique = (xs) => [...new Set(xs)];

  let data = { chocolates: [], stock: {} };

  // ---------- availability ----------
  function linkState(url) {
    const r = data.stock[url];
    if (!r) return { kind: 'unchecked' };
    const lk = r.last_known;
    if (lk && now - Date.parse(lk.at) < FRESH_FOR) return { kind: lk.status, at: lk.at, r };
    if (lk) return { kind: 'stale', r };
    return { kind: r.status, r }; // blocked / error / unknown
  }

  function shopLine(s) {
    if (!s.url) return { kind: 'none', text: s.auto_check === false ? 'in store' : 'no link yet' };
    if (!s.auto_check) return { kind: 'none', text: 'not auto-checked' };
    const st = linkState(s.url);
    const r = st.r;
    switch (st.kind) {
      case 'in_stock': return { kind: st.kind, text: `in stock · checked ${ago(r.checked_at)}` };
      case 'out_of_stock': return { kind: st.kind, text: `out of stock${r.last_in_stock_at ? ` · last in stock ${date(r.last_in_stock_at)}` : ''} · checked ${ago(r.checked_at)}` };
      case 'gone': return { kind: st.kind, text: 'page gone or delisted' };
      case 'blocked': return { kind: st.kind, text: 'shop blocks the checker, look yourself' };
      case 'error': return { kind: st.kind, text: "couldn't load page" };
      case 'unknown': return { kind: st.kind, text: "page didn't say" };
      case 'stale': return { kind: st.kind, text: `no fresh result (last: ${r.last_known.status.replace(/_/g, ' ')} ${ago(r.last_known.at)})` };
      default: return { kind: 'unchecked', text: 'waiting for first check' };
    }
  }

  function summarise(c) {
    if (c.availability === 'discontinued') return { tone: 'grey', label: 'Discontinued' };
    const checked = c.shops.filter((s) => s.url && s.auto_check).map((s) => ({ s, st: linkState(s.url) }));
    const inStock = checked.filter((x) => x.st.kind === 'in_stock');
    const outish = checked.filter((x) => ['out_of_stock', 'gone'].includes(x.st.kind));

    if (inStock.length) return { tone: 'green', label: 'In stock online', sub: `at ${unique(inStock.map((x) => x.s.shop)).join(', ')}` };

    // Only a full date counts as "seen recently"; a month or year is too vague.
    const seenMs = /^\d{4}-\d{2}-\d{2}$/.test(c.last_seen) ? now - Date.parse(c.last_seen) : Infinity;
    if (seenMs < SPOTTED_FRESH_FOR) {
      return { tone: 'green', label: 'Spotted in store', sub: `${seenText(c.last_seen)}${c.seen_where ? ` at ${c.seen_where}` : ''}` };
    }
    if (c.availability === 'widely') return { tone: 'green', label: 'Widely available', sub: 'Most supermarkets stock these' };

    if (checked.length && outish.length === checked.length) {
      const last = checked.map((x) => x.st.r?.last_in_stock_at).filter(Boolean).sort().pop();
      return { tone: 'red', label: 'Out of stock online', sub: last ? `Last seen in stock ${ago(last)}` : 'Checked automatically, so you’ll see it here when it’s back' };
    }
    if (outish.length) return { tone: 'amber', label: 'Not in stock where checked', sub: 'Some shops couldn’t be checked' };

    if (c.availability === 'seasonal') {
      return inSeason()
        ? { tone: 'amber', label: 'Seasonal: in season now', sub: 'Usually around Nov–Dec, so look in the shops' }
        : { tone: 'grey', label: 'Seasonal', sub: 'Usually back around November' };
    }
    if (c.availability === 'in-store') return { tone: 'amber', label: 'In shops only, hit & miss', sub: `Worth a look in ${unique(c.shops.map((s) => s.shop)).join(' / ') || 'store'}` };
    if (!checked.length) return { tone: 'grey', label: 'Unknown', sub: 'Add a shop link so it can be checked' };
    if (checked.every((x) => x.st.kind === 'unchecked')) return { tone: 'grey', label: 'Unknown', sub: 'Waiting for the first stock check' };
    return { tone: 'grey', label: 'Unknown', sub: 'Shops couldn’t be checked right now' };
  }

  // ---------- last seen ----------
  // The most recent of: the date/month/year typed in the editor, and the last
  // time the stock checker saw it in stock at one of the linked shops.
  function lastSeen(c) {
    let auto = null;
    for (const s of c.shops) {
      const t = s.url && data.stock[s.url]?.last_in_stock_at;
      if (t && (!auto || t > auto.at)) auto = { at: t.slice(0, 10), where: s.shop, auto: true };
    }
    const manual = c.last_seen ? { at: c.last_seen, where: c.seen_where } : null;
    if (!auto || !manual) return auto || manual;
    // Compare at the precision the person typed, preferring the exact date on a tie.
    return auto.at.slice(0, manual.at.length) >= manual.at ? auto : manual;
  }

  function seenText(at) {
    if (/^\d{4}$/.test(at)) return at;
    if (/^\d{4}-\d{2}$/.test(at)) return new Date(`${at}-01T12:00:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
    const days = Math.floor((now - Date.parse(`${at}T00:00:00`)) / DAY);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days} days ago`;
    return new Date(`${at}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // ---------- rendering ----------
  const VEGAN_TAG = {
    certified: '<span class="tag vegan">Labelled vegan</span>',
    accidentally: '<span class="tag accidental">Accidentally vegan</span>',
    check: '<span class="tag check">Check the label</span>',
  };
  const ALCOHOL_TAG = { yes: '<span class="tag alcohol">Contains alcohol</span>', some: '<span class="tag alcohol">Some contain alcohol</span>', no: '' };

  function seenLine(c) {
    const seen = lastSeen(c);
    const body = seen
      ? `${esc(seenText(seen.at))}${seen.where ? ` at ${esc(seen.where)}` : ''}${seen.auto ? ' <span class="muted">(in stock online)</span>' : ''}`
      : '<span class="muted">not recorded yet</span>';
    return `<p class="last-seen"><span class="section-label">Last seen</span> ${body}</p>`;
  }

  // ---------- icons ----------
  // Flavour → emoji. First match wins, so more specific words come first.
  const FLAVOUR_ICONS = [
    [/coconut/, '🥥'], [/cookie/, '🍪'], [/salted caramel/, '🧂'], [/caramel|toffee|fudge/, '🍮'],
    [/mint/, '🌿'], [/orange/, '🍊'], [/coffee|espresso|mocha/, '☕'], [/strawberr|raspberr/, '🍓'],
    [/cherr/, '🍒'], [/peanut/, '🥜'], [/hazelnut|gianduja|nut|praline|almond|marzipan/, '🌰'],
    [/rose|violet/, '🌹'], [/liqueur|rum|whisk|brandy|gin\b|baileys/, '🍸'], [/jell|fruit/, '🍬'],
    [/truffle/, '🍫'], [/assorted|mix|selection/, '🎁'], [/choc|cocoa|cream/, '🍫'],
  ];
  const flavourIcon = (name) => (FLAVOUR_ICONS.find(([re]) => re.test(name.toLowerCase())) || [, '🍬'])[1];

  // Shops get a little monogram badge in a colour of their own.
  const SHOP_CODES = { 'holland & barrett': 'H&B', "sainsbury's": 'S', tesco: 'T', waitrose: 'W', ocado: 'O', asda: 'A', morrisons: 'M', lakeland: 'L', 'tk maxx': 'TK', poundland: 'P', 'one beyond': '1B', 'grape tree': 'GT', 'fab finds': 'FF', boots: 'B', 'polish shops': 'PL', 'various supermarkets': '•••' };
  const SHOP_COLOURS = ['#5b3a8c', '#1f6f68', '#9a4a1c', '#2c5aa0', '#7a2840', '#4f6b1f', '#8a6a12', '#3b4a6b', '#a0372f'];
  function shopCode(name) {
    const key = name.toLowerCase().replace(/\s*\(.*\)\s*/, '').trim();
    if (SHOP_CODES[key]) return SHOP_CODES[key];
    const words = key.split(/[^a-z0-9]+/).filter(Boolean);
    return (words.length > 1 ? words.slice(0, 2).map((w) => w[0]) : [words[0]?.[0] || '?']).join('').toUpperCase();
  }
  function shopColour(name) {
    let h = 0;
    for (const ch of name.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return SHOP_COLOURS[h % SHOP_COLOURS.length];
  }
  // One icon per shop name; if a shop has several links, show the best news.
  const RANK = { in_stock: 5, out_of_stock: 4, gone: 3, blocked: 2, error: 2, unknown: 2, stale: 2, unchecked: 1, none: 0 };
  function shopIcons(c) {
    const byShop = new Map();
    for (const s of c.shops) {
      const name = s.shop || 'Shop';
      const l = shopLine(s);
      const prev = byShop.get(name);
      if (!prev || RANK[l.kind] > RANK[prev.kind]) byShop.set(name, { name, ...l });
    }
    return [...byShop.values()]
      .map((x) => `<span class="shop-icon ${x.kind}" style="--shop:${shopColour(x.name)}" title="${esc(`${x.name}: ${x.text}`)}">${esc(shopCode(x.name))}</span>`)
      .join('');
  }

  // ---------- compact card ----------
  function card(c, i) {
    const sum = c._summary;
    const flags = [
      c.contains_alcohol !== 'no' ? `<span class="flag" title="${c.contains_alcohol === 'some' ? 'Some contain alcohol' : 'Contains alcohol'}">🍸</span>` : '',
      c.vegan === 'check' ? '<span class="flag" title="Not sure it’s vegan, check the label">❓</span>' : '',
    ].join('');
    const flavours = c.flavours
      .map((f) => `<span class="ficon" title="${esc(f.flavour)}${f.qty != null ? ` ×${f.qty}` : ''}">${flavourIcon(f.flavour)}${f.qty != null ? `<small>${esc(f.qty)}</small>` : ''}</span>`)
      .join('');
    return `<button type="button" class="card compact" data-id="${esc(c.id)}" style="--foil:${FOILS[i % FOILS.length]}" aria-haspopup="dialog">
      <span class="card-body">
        <span class="title-row"><span><span class="name">${esc(c.name)}</span>${c.brand ? `<span class="brand">${esc(c.brand)}</span>` : ''}</span>${flags ? `<span class="flags">${flags}</span>` : ''}</span>
        <span class="status ${sum.tone}"><span class="dot"></span><span>${esc(sum.label)}</span></span>
        <span class="icon-rows">
          ${flavours ? `<span class="icons flavour-icons" aria-label="Flavours">${flavours}</span>` : ''}
          ${c.shops.length ? `<span class="icons shop-icons" aria-label="Shops">${shopIcons(c)}</span>` : ''}
        </span>
      </span>
    </button>`;
  }

  // ---------- full details (popup) ----------
  function details(c) {
    const sum = c._summary;
    const i = data.chocolates.indexOf(c);
    const flavours = c.flavours.length
      ? `<section><h3 class="section-label">Flavours</h3><ul class="flavours">${c.flavours
          .map((f) => `<li><span>${flavourIcon(f.flavour)} ${esc(f.flavour)}</span>${f.qty != null ? `<span class="qty">×${esc(f.qty)}</span>` : '<span class="muted">qty ?</span>'}</li>`)
          .join('')}</ul></section>`
      : '';
    const sizes = c.sizes.length ? `<section><h3 class="section-label">Sizes</h3><p class="sizes">${c.sizes.map(esc).join(' · ')}</p></section>` : '';
    const shops = c.shops.length
      ? `<section><h3 class="section-label">Where to buy</h3><ul class="shops">${c.shops
          .map((s) => {
            const l = shopLine(s);
            const label = s.shop || new URL(s.url).host;
            const name = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(label)} ↗</a>` : `<strong>${esc(label)}</strong>`;
            return `<li><span class="shop-icon small ${l.kind}" style="--shop:${shopColour(label)}">${esc(shopCode(label))}</span>${name}<span class="meta">${esc(l.text)}</span></li>`;
          })
          .join('')}</ul></section>`
      : '';
    return `<div class="detail-foil" style="--foil:${FOILS[i % FOILS.length]}"></div>
      <div class="detail-body">
        <header><h2 id="detail-title">${esc(c.name)}</h2>${c.brand ? `<p class="brand">${esc(c.brand)}</p>` : ''}</header>
        <div class="tags">${VEGAN_TAG[c.vegan] || ''}${ALCOHOL_TAG[c.contains_alcohol] || ''}</div>
        <div class="status ${sum.tone}"><span class="dot"></span><div>${esc(sum.label)}${sum.sub ? `<small>${esc(sum.sub)}</small>` : ''}</div></div>
        ${seenLine(c)}
        ${flavours}${sizes}${shops}
        ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
      </div>`;
  }

  function openDetail(id) {
    const c = data.chocolates.find((x) => x.id === id);
    const dlg = $('#detail');
    if (!c) return;
    $('#detail-content').innerHTML = details(c);
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
    history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  }

  // Short status for one chocolate at one shop in the "By shop" view.
  function rowText(c, l) {
    if (l.kind === 'none' || l.kind === 'unchecked') {
      if (['widely', 'in-store', 'seasonal', 'discontinued'].includes(c.availability)) return c._summary.label;
      return l.text;
    }
    return l.text.split(' · ')[0];
  }

  function shopView(list, shopFilter) {
    const groups = new Map();
    for (const c of list) {
      for (const s of c.shops) {
        const key = s.shop || 'Other';
        if (shopFilter && key !== shopFilter) continue;
        if (!groups.has(key)) groups.set(key, []);
        if (!groups.get(key).some((x) => x.c === c)) groups.get(key).push({ c, s });
      }
    }
    return [...groups.entries()]
      .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
      .map(([shop, items], i) => `<article class="card shop-group" style="--foil:${FOILS[i % FOILS.length]}"><div class="card-body">
        <h2>${esc(shop)}</h2>
        <div>${items
          .map(({ c, s }) => {
            const l = shopLine(s);
            const tone = l.kind === 'in_stock' ? 'var(--green-ok)' : ['out_of_stock', 'gone'].includes(l.kind) ? 'var(--berry)' : 'var(--ink-soft)';
            const status = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:${tone}">${esc(rowText(c, l))} ↗</a>` : `<span style="color:${tone}">${esc(rowText(c, l))}</span>`;
            return `<div class="row"><button type="button" class="linkish" data-id="${esc(c.id)}">${esc(c.name)}${c.contains_alcohol !== 'no' ? ' 🍸' : ''}</button>${status}</div>`;
          })
          .join('')}</div>
      </div></article>`)
      .join('');
  }

  const state = { view: 'cards' };

  function render() {
    const q = $('#q').value.trim().toLowerCase();
    const onlyAvailable = $('#f-available').checked;
    const noAlcohol = $('#f-noalcohol').checked;
    const certified = $('#f-certified').checked;
    const shop = $('#f-shop').value;

    const list = data.chocolates.filter((c) => {
      if (onlyAvailable && c._summary.tone !== 'green') return false;
      if (noAlcohol && c.contains_alcohol !== 'no') return false;
      if (certified && c.vegan !== 'certified') return false;
      if (shop && !c.shops.some((s) => s.shop === shop)) return false;
      if (q) {
        const hay = [c.name, c.brand, c.notes, ...c.sizes, ...c.flavours.map((f) => f.flavour), ...c.shops.map((s) => s.shop)].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    $('#list').innerHTML = state.view === 'cards' ? list.map((c) => card(c, data.chocolates.indexOf(c))).join('') : shopView(list, shop);
    $('#empty').hidden = list.length > 0;
  }

  function setView(v) {
    state.view = v;
    $('#v-cards').setAttribute('aria-selected', v === 'cards');
    $('#v-shops').setAttribute('aria-selected', v === 'shops');
    try { localStorage.setItem('tub-view', v); } catch { /* ignore */ }
    render();
  }

  async function init() {
    try {
      const res = await fetch('data.json', { cache: 'no-cache' });
      data = await res.json();
    } catch {
      $('#list').innerHTML = '<p class="empty">Couldn’t load the chocolate list. Try refreshing.</p>';
      return;
    }
    data.chocolates.forEach((c) => (c._summary = summarise(c)));

    const shops = unique(data.chocolates.flatMap((c) => c.shops.map((s) => s.shop)).filter(Boolean)).sort();
    $('#f-shop').insertAdjacentHTML('beforeend', shops.map((s) => `<option>${esc(s)}</option>`).join(''));

    const available = data.chocolates.filter((c) => c._summary.tone === 'green').length;
    const flavourCount = data.chocolates.reduce((n, c) => n + c.flavours.length, 0);
    $('#stats').textContent = `${data.chocolates.length} chocolates · ${flavourCount} flavours · ${available} available right now`;
    $('#updated').textContent = data.stock_checked_at ? `Stock last checked ${ago(data.stock_checked_at)}.` : 'Stock hasn’t been checked yet.';

    ['#q', '#f-available', '#f-noalcohol', '#f-certified', '#f-shop'].forEach((s) => $(s).addEventListener('input', render));
    $('#v-cards').addEventListener('click', () => setView('cards'));
    $('#v-shops').addEventListener('click', () => setView('shops'));
    // Popup: click a card (or a name in the shop view) for full details.
    $('#list').addEventListener('click', (e) => {
      const el = e.target.closest('[data-id]');
      if (el) openDetail(el.dataset.id);
    });
    const dlg = $('#detail');
    $('#detail-close').addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); }); // click outside
    dlg.addEventListener('close', () => history.replaceState(null, '', location.pathname + location.search));

    let saved = 'cards';
    try { saved = localStorage.getItem('tub-view') || 'cards'; } catch { /* ignore */ }
    setView(saved === 'shops' ? 'shops' : 'cards');
    // Links like /#nomo-sharing-box open that chocolate straight away.
    if (location.hash.length > 1) openDetail(decodeURIComponent(location.hash.slice(1)));
  }

  // ---------- snow ----------
  function snow() {
    const canvas = $('#snow');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const ctx = canvas.getContext('2d');
    let flakes = [];
    const resize = () => {
      canvas.width = innerWidth * devicePixelRatio;
      canvas.height = innerHeight * devicePixelRatio;
      const n = Math.min(120, Math.round(innerWidth / 12));
      flakes = Array.from({ length: n }, () => ({
        x: Math.random() * canvas.width, y: Math.random() * canvas.height,
        r: (Math.random() * 2 + 0.6) * devicePixelRatio, s: Math.random() * 0.5 + 0.25, d: Math.random() * Math.PI * 2,
      }));
    };
    resize();
    addEventListener('resize', resize);
    (function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(255,255,255,.75)';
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
    })();
  }

  snow();
  init();
})();
