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

  function card(c, i) {
    const sum = c._summary;
    const flavours = c.flavours.length
      ? `<div><p class="section-label">Flavours</p><ul class="flavours">${c.flavours
          .map((f) => `<li><span>${esc(f.flavour)}</span>${f.qty != null ? `<span class="qty">×${esc(f.qty)}</span>` : ''}</li>`)
          .join('')}</ul></div>`
      : '';
    const sizes = c.sizes.length ? `<div><p class="section-label">Sizes</p><p class="sizes">${c.sizes.map(esc).join(' · ')}</p></div>` : '';
    const shops = c.shops.length
      ? `<div><p class="section-label">Where to buy</p><ul class="shops">${c.shops
          .map((s) => {
            const l = shopLine(s);
            const name = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.shop || new URL(s.url).host)}</a>` : `<strong>${esc(s.shop)}</strong>`;
            return `<li><span class="pip ${l.kind}"></span>${name}<span class="meta">${esc(l.text)}</span></li>`;
          })
          .join('')}</ul></div>`
      : '';
    return `<article class="card" style="--foil:${FOILS[i % FOILS.length]}">
      <div class="card-body">
        <div><h2>${esc(c.name)}</h2>${c.brand ? `<p class="brand">${esc(c.brand)}</p>` : ''}</div>
        <div class="tags">${VEGAN_TAG[c.vegan] || ''}${ALCOHOL_TAG[c.contains_alcohol] || ''}</div>
        <div class="status ${sum.tone}"><span class="dot"></span><div>${esc(sum.label)}${sum.sub ? `<small>${esc(sum.sub)}</small>` : ''}</div></div>
        ${seenLine(c)}
        ${flavours}${sizes}${shops}
        ${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}
      </div>
    </article>`;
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
            const name = s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(c.name)}</a>` : esc(c.name);
            const tone = l.kind === 'in_stock' ? 'var(--green-ok)' : ['out_of_stock', 'gone'].includes(l.kind) ? 'var(--berry)' : 'var(--ink-soft)';
            return `<div class="row"><span>${name}${c.contains_alcohol !== 'no' ? ' 🍸' : ''}</span><span style="color:${tone}">${esc(rowText(c, l))}</span></div>`;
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
    let saved = 'cards';
    try { saved = localStorage.getItem('tub-view') || 'cards'; } catch { /* ignore */ }
    setView(saved === 'shops' ? 'shops' : 'cards');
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
