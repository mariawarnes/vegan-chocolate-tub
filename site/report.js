// The price reader: the page the reader bookmarklet opens. It reads the price
// and stock from the shop page you were looking at, with the same code as the
// stock checker (stock.mjs), lets you check them, and sends them to GitHub as
// an issue, which .github/workflows/report.yml saves into the chocolate's file.
// It can also add a product or a shop the site doesn't have yet.
import { detectStock, detectPrice, readTrolley } from './stock.mjs';
import { TEXTURES } from './report.mjs';
import { checkEntry, sameUrl, checkNewChocolate, checkNewShop, checkNewFlavour, slugify, squash, samePack, stripBrand, fullName } from './report.mjs';

const REPO = 'mariawarnes/vegan-chocolate-tub';
const NEW = '__new';
const main = document.getElementById('report');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const unent = (s) => String(s ?? '').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const money = (n) => (n == null || n === '' ? '' : Number(n).toFixed(2));
const head = '<p class="eyebrow">Vegan Selection Box</p><h1>Price reader</h1>';

// A product link without tracking bits, as the editor stores it.
function cleanLink(v) {
  try {
    const u = new URL(v);
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^(icid|utm_.*|gclid|gclsrc|fbclid|mc_.*|ref|cmpid|sc_cmp|s_kwcid)$/i.test(k)) u.searchParams.delete(k);
    if (![...u.searchParams.keys()].length) u.search = '';
    return u.toString();
  } catch {
    return '';
  }
}

// The report the bookmarklet sent, kept for this tab so a reload still shows it.
function readPayload() {
  if (location.hash === '#setup') {
    sessionStorage.removeItem('vsb-report');
    history.replaceState(null, '', location.pathname);
    return null;
  }
  if (location.hash.startsWith('#r=')) {
    try {
      const raw = decodeURIComponent(location.hash.slice(3));
      JSON.parse(raw);
      sessionStorage.setItem('vsb-report', raw);
    } catch { /* not ours */ }
    history.replaceState(null, '', location.pathname);
  }
  try {
    const p = JSON.parse(sessionStorage.getItem('vsb-report') || 'null');
    return p && typeof p.u === 'string' && typeof p.h === 'string' ? p : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Setting it up: the bookmark to drag to the bookmarks bar.
// ---------------------------------------------------------------------------
async function showSetup() {
  const src = await (await fetch('bookmarklet.js', { cache: 'no-cache' })).text();
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace('__ORIGIN__', location.origin).trim();
  const href = `javascript:${encodeURIComponent(code)}`;
  main.innerHTML = `${head}
    <p>For the shops that block the stock checker (Tesco, Asda, Boots and Lakeland), and for Trolley.co.uk. It reads the price and stock from a product page you're looking at, in your own browser, and saves them to the site.</p>
    <h2>Set it up once</h2>
    <p><a class="btn bookmarklet" href="${esc(href)}" id="bookmarklet">🍫 Read price</a></p>
    <p>Drag the button above to your bookmarks bar. (Show the bar with Ctrl+Shift+B, or ⌘+Shift+B on a Mac.)</p>
    <details class="report-more">
      <summary>On a phone or tablet</summary>
      <p>Bookmark any page, then edit the bookmark: name it <i>Read price</i> and paste this as its address. To use it, type <i>Read price</i> in the address bar and pick the bookmark.</p>
      <p><button type="button" class="btn ghost" id="copy-code">Copy the bookmark's address</button> <span class="small" id="copy-status" role="status"></span></p>
    </details>
    <h2>Using it</h2>
    <ol>
      <li>Open the chocolate's page at the shop, or on Trolley.co.uk to get several shops' prices at once.</li>
      <li>Click <b>Read price</b> on your bookmarks bar. This page opens with what it read.</li>
      <li>Check the chocolate, the price and the stock, then press <b>Save to the site</b>. For something the site doesn't have yet, pick <b>New product</b> or <b>New shop</b> in the lists and fill in the details.</li>
      <li>GitHub opens with the report filled in. Press <b>Create</b>. A minute or two later the site has it, and the report closes itself.</li>
    </ol>
    <p class="small muted">Only reports sent from the site owner's GitHub account are saved. Trolley's prices are its online prices and may not match the shop's.</p>`;
  document.getElementById('bookmarklet').addEventListener('click', (ev) => {
    ev.preventDefault();
    alert('Drag this button to your bookmarks bar, then use it on a shop page.');
  });
  document.getElementById('copy-code').addEventListener('click', async () => {
    const status = document.getElementById('copy-status');
    try {
      await navigator.clipboard.writeText(href);
      status.textContent = 'Copied.';
    } catch {
      status.textContent = "Couldn't copy. Long-press the Read price button and copy its link instead.";
    }
  });
}

// ---------------------------------------------------------------------------
// What it read
// ---------------------------------------------------------------------------
const STOP = new Set(['the', 'and', 'with', 'for', 'vegan', 'free', 'from', 'pack', 'box', 'plant', 'based', 'dairy', 'compare', 'prices', 'where', 'buy', 'trolley', 'tesco', 'asda', 'boots', 'lakeland', 'groceries']);
const words = (s) => new Set(String(s || '').toLowerCase().replace(/&/g, ' ').replace(/\d+\s*(?:g|kg|ml)\b/g, ' ').split(/[^a-z0-9']+/).map((w) => w.replace(/'s?$/, '')).filter((w) => w.length > 2 && !STOP.has(w)));

function guessChocolate(chocs, title) {
  const mine = words(title);
  let best = null;
  let bestScore = 1;
  for (const c of chocs) {
    const brand = words(c.brand);
    let score = 0;
    for (const w of words(`${c.name} ${c.brand}`)) if (mine.has(w)) score += brand.has(w) ? 2 : 1;
    if (score > bestScore) { bestScore = score; best = c; }
  }
  return best;
}

function currentPrice(data, c, shop, size = '') {
  const links = c ? c.shops.filter((s) => s.shop === shop && (!size || !packOf(c, s) || samePack(packOf(c, s), size))) : [];
  if (!links.length) return `No link${size ? ` for the ${size} pack` : ''} at this shop yet: one will be added.`;
  const bits = links.map((s) => {
    const rec = data.stock?.[s.key];
    const p = rec?.price;
    const typed = s.price != null && s.price_seen ? { amount: s.price, at: s.price_seen } : null;
    const now = typed && (!p || p.at <= `${typed.at}T12:00:00.000Z`) ? typed : p;
    return now ? `£${money(now.amount)} (${String(now.at).slice(0, 10)})` : 'no price yet';
  });
  return `On the site now: ${bits.join(', ')}`;
}

function chocolateSelect(chocs, chosen) {
  return `<label class="report-field"><span>Chocolate</span>
      <select id="choc"><option value="">Choose…</option><option value="${NEW}">➕ New product…</option>${chocs.map((c) => `<option value="${esc(c.id)}" ${c.id === chosen?.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`;
}

// ---------------------------------------------------------------------------
// Which pack: a chocolate can come in several sizes, each with its own links
// ---------------------------------------------------------------------------

/** The pack a link sells: its own size, or the chocolate's only size. */
const packOf = (c, s) => s.size || (c.sizes.length === 1 ? c.sizes[0] : '');

/** The chocolate's sizes, and any size only its links name. */
function packsOf(c) {
  const out = [];
  for (const z of [...c.sizes, ...c.shops.map((s) => s.size)]) if (z && !out.some((x) => samePack(x, z))) out.push(z);
  return out;
}

const packFields = () => `<div id="pack-wrap" class="report-form" hidden>
      <label class="report-field"><span>Pack size</span><select id="pack"></select></label>
      <div class="report-row" id="pack-new" hidden>
        <label class="report-field"><span>The new size</span><input id="pack-size" placeholder="e.g. 400g tub"></label>
        <label class="report-field"><span>Pieces in it (optional)</span><input id="pack-pieces" inputmode="numeric"></label>
      </div>
      <p class="small muted" id="pack-note"></p>
    </div>`;

/** Fill the pack list for the chosen chocolate, picking the pack the page is for when it can tell. */
function wirePacks(chocs, guess, onChange) {
  const sel = main.querySelector('#pack');
  const fill = () => {
    const c = chocs.find((x) => x.id === val('#choc'));
    main.querySelector('#pack-wrap').hidden = !c;
    if (!c) return onChange();
    const packs = packsOf(c);
    const page = guess(c);
    const match = page && packs.find((z) => samePack(z, page));
    sel.innerHTML = (packs.length > 1 ? '<option value="">Choose…</option>' : packs.length ? '' : '<option value="">No size recorded</option>')
      + packs.map((z) => `<option ${z === match ? 'selected' : ''}>${esc(z)}</option>`).join('')
      + `<option value="${NEW}">➕ Another size…</option>`;
    if (page && !match && packs.length) {
      sel.value = NEW;
      main.querySelector('#pack-size').value = page;
    }
    show();
  };
  const show = () => {
    const c = chocs.find((x) => x.id === val('#choc'));
    const fresh = sel.value === NEW;
    main.querySelector('#pack-new').hidden = !fresh;
    const packs = c ? packsOf(c) : [];
    main.querySelector('#pack-note').textContent = fresh
      ? `Added to the chocolate's packs, with its own link at the shop${packs.length === 1 ? `. Its links so far are marked as the ${packs[0]} pack` : ''}.`
      : packs.length > 1 ? 'Each size has its own link at a shop, so the price goes on the right one.' : '';
    onChange();
  };
  main.querySelector('#choc').addEventListener('change', fill);
  sel.addEventListener('change', show);
  main.querySelector('#pack-size').addEventListener('input', onChange);
  fill();
}

/** The pack size and pieces to report; blank for a new product, whose size is its own. */
function readPack(chocs) {
  const c = chocs.find((x) => x.id === val('#choc'));
  if (!c) return { size: '', pieces: '' };
  if (val('#pack') === NEW) {
    if (!val('#pack-size')) throw new Error('Type the new pack size, e.g. 400g tub.');
    return { size: val('#pack-size'), pieces: val('#pack-pieces') };
  }
  if (!val('#pack') && packsOf(c).length > 1) throw new Error('Choose the pack size.');
  return { size: val('#pack'), pieces: '' };
}
const packNow = () => (main.querySelector('#pack-wrap').hidden ? '' : val('#pack') === NEW ? val('#pack-size') : val('#pack'));

// ---------------------------------------------------------------------------
// A product the site doesn't have yet
// ---------------------------------------------------------------------------

/** What the page says about the product: name, brand, barcode and weight from its product data. */
function pageProduct(h, fallbackName) {
  const out = { name: '', brand: '', barcode: '', size: '' };
  for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let d;
    try { d = JSON.parse(m[1].replace(/<\\\/script/gi, '</script')); } catch { continue; }
    const stack = [d];
    while (stack.length) {
      const x = stack.pop();
      if (!x || typeof x !== 'object') continue;
      if (Array.isArray(x)) { stack.push(...x); continue; }
      if (x['@graph']) stack.push(x['@graph']);
      if (![].concat(x['@type'] || []).includes('Product')) continue;
      out.name ||= String(x.name || '');
      out.brand ||= String((typeof x.brand === 'string' ? x.brand : x.brand?.name) || '');
      out.barcode ||= String(x.gtin13 || x.gtin || x.gtin8 || x.gtin12 || x.gtin14 || '');
      const w = x.weight;
      out.size ||= typeof w === 'string' ? w : w?.value ? `${w.value}${{ GRM: 'g', KGM: 'kg' }[w.unitCode] || w.unitText || ''}` : '';
    }
  }
  const meta = (k) => unent((h.match(new RegExp(`<meta (?:property|name|itemprop)="${k}" content="([^"]*)"`)) || [])[1] || '');
  out.name = unent(out.name || meta('og:title') || fallbackName).replace(/\s*[|–-]\s*(?:Tesco|Asda|Sainsbury's|Ocado|Boots|Lakeland|Aldi|Lidl|Morrisons|Waitrose|Iceland)\b.*$/i, '').trim();
  out.brand = unent(out.brand || meta('brand') || meta('product:brand'));
  out.name = stripBrand(out.name, out.brand);
  if (!/^\d{8,14}$/.test(out.barcode)) out.barcode = '';
  // The site keeps the weight out of the name and under the size.
  const weight = out.name.match(/\(?\b(\d+(?:\.\d+)?)\s*(g|kg)\b\)?/i);
  if (weight) {
    out.size ||= `${weight[1]}${weight[2].toLowerCase()}`;
    out.name = out.name.replace(weight[0], ' ').replace(/\s+([,)])/g, '$1').replace(/[\s,–-]+$/, '').replace(/\s{2,}/g, ' ').trim();
  }
  return out;
}

function flavourRow(flavours, i) {
  return `<div class="nc-flavour">
      <div class="report-row">
        <label class="report-field"><span>Flavour ${i}</span><select class="fl-name"><option value="">Choose…</option><option value="${NEW}">➕ New flavour…</option>${flavours.map((f) => `<option>${esc(f.name)}</option>`).join('')}</select></label>
        <label class="report-field"><span>Also tastes of (optional)</span><select class="fl-also"><option value="">—</option>${flavours.map((f) => `<option>${esc(f.name)}</option>`).join('')}</select></label>
        <label class="report-field"><span>Its own name (optional)</span><input class="fl-detail" placeholder="e.g. Caramel Haze"></label>
        <label class="report-field"><span>How many</span><input class="fl-qty" inputmode="numeric"></label>
      </div>
      <div class="report-row fl-new" hidden>
        <label class="report-field"><span>New flavour</span><input class="fl-new-name" placeholder="e.g. Banana"></label>
        <label class="report-field"><span>Its icon (one emoji, optional)</span><input class="fl-new-icon" placeholder="e.g. 🍌"></label>
      </div>
      <fieldset class="report-field fl-texture"><legend>Texture (optional)</legend><span class="fl-texture-opts">${TEXTURES.map((t) => `<label class="check"><input type="checkbox" value="${t}"> ${t}</label>`).join('')}</span></fieldset>
      <label class="report-field"><span>Not vegan? Say why (leave blank if it is)</span><input class="fl-nv" placeholder="e.g. Contains milk"></label>
      <p class="small muted fl-nv-note" hidden>No need to choose a flavour: pieces that aren't vegan don't count in the site's flavour filter. Just type its name in “Its own name”.</p>
    </div>`;
}

/** A flavour row's flavour, and the new flavour it adds (null for one on the list, or one typed that's already there). */
function rowFlavour(r, flavours) {
  const v = r.querySelector('.fl-name').value;
  if (v !== NEW) return { flavour: v, fresh: null };
  if (r.querySelector('.fl-nv').value.trim()) throw new Error("A flavour that isn't vegan doesn't need a new flavour: leave Flavour empty and type its name in “Its own name”.");
  if (!r.querySelector('.fl-new-name').value.trim()) throw new Error("Type the new flavour's name, or choose one from the list.");
  const f = checkNewFlavour({ name: r.querySelector('.fl-new-name').value, icon: r.querySelector('.fl-new-icon').value });
  const known = flavours.find((x) => squash(x.name) === squash(f.name));
  return known ? { flavour: known.name, fresh: null } : { flavour: f.name, fresh: f };
}

function newProductFields(prefill, flavours) {
  return `<fieldset class="report-new" id="new-choc" hidden>
      <legend>New product</legend>
      <label class="report-field"><span>Name, without the brand or weight</span><input id="nc-name" value="${esc(prefill.name)}"></label>
      <p class="small" id="nc-clash" role="status"></p>
      <div class="report-row">
        <label class="report-field"><span>Brand</span><input id="nc-brand" value="${esc(prefill.brand)}"></label>
        <label class="report-field"><span>Size</span><input id="nc-size" value="${esc(prefill.size)}" placeholder="e.g. 135g box"></label>
        <label class="report-field"><span>Pieces per pack</span><input id="nc-pieces" inputmode="numeric"></label>
      </div>
      <div class="report-row">
        <label class="report-field"><span>Vegan?</span><select id="nc-vegan">
          <option value="certified">Labelled vegan</option>
          <option value="accidentally">Vegan ingredients, not labelled</option>
          <option value="check" selected>Not verified yet</option></select></label>
        <label class="report-field"><span>Contains alcohol</span><select id="nc-alcohol">
          <option value="no" selected>No</option><option value="some">Some flavours</option><option value="yes">Yes</option></select></label>
        <label class="report-field"><span>Barcode (optional)</span><input id="nc-barcode" inputmode="numeric" value="${esc(prefill.barcode)}"></label>
      </div>
      <div id="nc-flavours">${flavourRow(flavours, 1)}</div>
      <p><button type="button" class="btn ghost" id="nc-add-flavour">Add another flavour</button></p>
      <label class="report-field"><span>Notes (optional)</span><textarea id="nc-notes" rows="3"></textarea></label>
      <p class="small muted">Saved as a new chocolate with this shop's link. Add a picture, allergens and anything else in the editor afterwards.</p>
    </fieldset>`;
}

function wireNewProduct(chocs, flavours) {
  const box = main.querySelector('#new-choc');
  const toggle = () => { box.hidden = main.querySelector('#choc').value !== NEW; };
  main.querySelector('#choc').addEventListener('change', toggle);
  toggle();
  main.querySelector('#nc-add-flavour').addEventListener('click', () => {
    const list = main.querySelector('#nc-flavours');
    if (list.children.length >= 12) return;
    list.insertAdjacentHTML('beforeend', flavourRow(flavours, list.children.length + 1));
    list.lastElementChild.querySelector('select').focus();
  });
  // A flavour that isn't vegan picks from the list: no new flavour for it.
  main.querySelector('#nc-flavours').addEventListener('input', (ev) => {
    if (!ev.target.matches('.fl-nv')) return;
    const row = ev.target.closest('.nc-flavour');
    const nv = !!ev.target.value.trim();
    const sel = row.querySelector('.fl-name');
    sel.querySelector(`option[value="${NEW}"]`).disabled = nv;
    if (nv && sel.value === NEW) { sel.value = ''; row.querySelector('.fl-new').hidden = true; }
    row.querySelector('.fl-nv-note').hidden = !nv;
  });
  main.querySelector('#nc-flavours').addEventListener('change', (ev) => {
    if (!ev.target.matches('.fl-name')) return;
    const fresh = ev.target.closest('.nc-flavour').querySelector('.fl-new');
    fresh.hidden = ev.target.value !== NEW;
    if (!fresh.hidden) fresh.querySelector('input').focus();
  });
  const clash = () => {
    const name = stripBrand(val('#nc-name'), val('#nc-brand'));
    const same = name && chocs.find((c) => squash(c.name) === squash(fullName({ name, brand: val('#nc-brand') })) || c.id === slugify(fullName({ name, brand: val('#nc-brand') })));
    main.querySelector('#nc-clash').textContent = same ? `The site already has ${same.name}: choose it in the list instead.` : '';
  };
  main.querySelector('#nc-name').addEventListener('input', clash);
  main.querySelector('#nc-brand').addEventListener('input', clash);
  clash();
}

/** The new product as typed, checked, and any new flavours it adds; no product when an existing chocolate is chosen. */
function readNewProduct(chocs, flavours) {
  if (val('#choc') !== NEW) return { product: null, newFlavours: [] };
  const rows = [...main.querySelectorAll('.nc-flavour')].map((r) => ({
    ...rowFlavour(r, flavours), detail: r.querySelector('.fl-detail').value, qty: r.querySelector('.fl-qty').value, not_vegan: r.querySelector('.fl-nv').value, also: r.querySelector('.fl-also').value,
    texture: [...r.querySelectorAll('.fl-texture input:checked')].map((x) => x.value),
  }));
  const c = checkNewChocolate({
    name: val('#nc-name'), brand: val('#nc-brand'), size: val('#nc-size'), pieces: val('#nc-pieces'),
    vegan: val('#nc-vegan'), contains_alcohol: val('#nc-alcohol'), barcode: val('#nc-barcode'), notes: val('#nc-notes'),
    flavours: rows.map(({ flavour, detail, qty, not_vegan, also, texture }) => ({ flavour, detail, qty, not_vegan, also: also ? [also] : [], texture })),
  });
  const same = chocs.find((x) => x.id === c.id || squash(x.name) === squash(fullName(c)));
  if (same) throw new Error(`The site already has ${same.name}: choose it in the list instead.`);
  const newFlavours = [];
  for (const { fresh } of rows) if (fresh && !newFlavours.some((f) => squash(f.name) === squash(fresh.name))) newFlavours.push(fresh);
  return { product: c, newFlavours };
}

/** The chosen chocolate's id, or the new product's. */
const chocId = () => (val('#choc') === NEW ? slugify(fullName({ name: stripBrand(val('#nc-name'), val('#nc-brand')), brand: val('#nc-brand').replace(/ +/g, ' ') })) : val('#choc'));

// ---------------------------------------------------------------------------
// A shop the site doesn't have yet
// ---------------------------------------------------------------------------
function newShopFields(name, website) {
  return `<fieldset class="report-new" id="new-shop" hidden>
      <legend>New shop</legend>
      <div class="report-row">
        <label class="report-field"><span>Shop name</span><input id="ns-name" value="${esc(name)}"></label>
        <label class="report-field"><span>Website</span><input id="ns-website" value="${esc(website)}"></label>
      </div>
      <p class="small muted">Added to the shop list and to the editor's shop options. The website gives it its icon.</p>
    </fieldset>`;
}

/** A shop name for a site the list doesn't have: its own name if it says, else its address. */
function pageShopName(h, host) {
  const own = unent((h.match(/<meta (?:property|name)="og:site_name" content="([^"]*)"/) || [])[1] || '').trim();
  if (own && own.length <= 40) return own;
  const word = host.replace(/^(www|shop|groceries)\./, '').split('.')[0];
  return word.charAt(0).toUpperCase() + word.slice(1);
}

async function showReading(p) {
  main.innerHTML = `${head}<p>Reading…</p>`;
  const data = await (await fetch('data.json', { cache: 'no-cache' })).json();
  const chocs = [...data.chocolates].sort((a, b) => a.name.localeCompare(b.name));
  const shopNames = Object.keys(data.shops);
  let url;
  try { url = new URL(p.u); } catch { return showError("The bookmark didn't send a page address."); }
  const host = url.hostname.replace(/^www\./, '');
  const title = (p.h.match(/<title>([^<]*)<\/title>/) || [])[1]?.replace(/&lt;/g, '<').replace(/&amp;/g, '&') || '';
  const page = `<p class="small muted report-source">Read from <a href="${esc(p.u)}" target="_blank" rel="noopener">${esc(title || host)}</a> (${esc(host)})</p>`;
  const flavours = data.flavours || [];

  if (/(^|\.)trolley\.co\.uk$/.test(host)) {
    const rows = readTrolley(p.h);
    if (!rows.length) return showError('No shop prices found on this Trolley page. Use it on a product page, where "Where To Buy" lists the shops.', page);
    const name = title.replace(/\s*-\s*Compare Prices.*$/i, '');
    const chosen = guessChocolate(chocs, name);
    const product = pageProduct(p.h, name);
    main.innerHTML = `${head}${page}
      <form class="report-form" id="form">
        ${chocolateSelect(chocs, chosen)}
        ${packFields()}
        ${newProductFields(product, flavours)}
        <table class="report-table">
          <thead><tr><th scope="col">Save</th><th scope="col">Shop</th><th scope="col">Price (£)</th><th scope="col">Was (£)</th><th scope="col">Card price (£)</th></tr></thead>
          <tbody>${rows.map((r, i) => {
            const shop = shopNames.find((s) => squash(s) === squash(r.shop));
            return `<tr data-row="${i}" data-shop="${esc(shop || '')}" data-name="${esc(r.shop)}">
              <td><input type="checkbox" aria-label="Save ${esc(r.shop)}" ${shop ? 'checked' : ''}></td>
              <th scope="row">${esc(r.shop)}${shop ? `<br><span class="small muted now" data-now="${esc(shop)}"></span>` : '<br><span class="small muted">Not a shop on the site yet: tick to add it</span>'}</th>
              <td><input inputmode="decimal" class="price" aria-label="${esc(r.shop)} price" value="${money(r.price)}"></td>
              <td><input inputmode="decimal" class="was" aria-label="${esc(r.shop)} was price" value="${money(r.was)}"></td>
              <td><input inputmode="decimal" class="member" aria-label="${esc(r.shop)} card price" value="${money(r.member)}"></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
        <p class="small muted">Trolley's prices are the shops' online prices. Stock isn't saved from Trolley.</p>
        ${commonFields()}
      </form>`;
    const ticked = () => [...main.querySelectorAll('tr[data-row]')].filter((tr) => tr.querySelector('input[type=checkbox]').checked);
    const entries = () => {
      const pack = readPack(chocs);
      return ticked().map((tr) => ({
        id: chocId(), shop: tr.dataset.shop || tr.dataset.name, url: '', price: tr.querySelector('.price').value, was_price: tr.querySelector('.was').value,
        member_price: tr.querySelector('.member').value, offer_ends: '', stock: '', seen: val('#seen'), ...pack,
        barcode: val('#choc') === NEW ? '' : product.barcode,
      }));
    };
    // Trolley doesn't give the shops' websites; add one in the editor for the icon.
    const newShops = () => ticked().filter((tr) => !tr.dataset.shop).map((tr) => checkNewShop({ name: tr.dataset.name, website: '' }));
    const showNow = () => main.querySelectorAll('[data-now]').forEach((el) => { el.textContent = currentPrice(data, chocs.find((c) => c.id === val('#choc')), el.dataset.now, packNow()); });
    wirePacks(chocs, () => product.size, showNow);
    wireNewProduct(chocs, flavours);
    return wireSave(chocs, flavours, entries, newShops, p.u);
  }

  // A shop's own product page.
  const stock = detectStock(p.h);
  const price = detectPrice(p.h);
  const link = cleanLink(p.u);
  const byUrl = chocs.flatMap((c) => c.shops.filter((s) => sameUrl(s.url, link)).map((s) => ({ c, s })));
  const shop = byUrl[0]?.s.shop || shopNames.find((s) => data.shops[s].domain && (host === data.shops[s].domain || host.endsWith(`.${data.shops[s].domain}`))) || '';
  const chosen = byUrl[0]?.c || guessChocolate(chocs, title);
  const product = pageProduct(p.h, title);
  // The pack: the one this address is saved for, else the weight on the page.
  const pagePack = (c) => byUrl.filter((x) => x.c === c).map((x) => packOf(c, x.s)).find(Boolean) || product.size;
  const stockNow = { in_stock: 'in', out_of_stock: 'out' }[stock.status] || '';
  const how = { 'structured data': "the page's product data", 'meta tags': "the page's tags", 'page data': "the page's data", 'page text': "the page's wording" };
  main.innerHTML = `${head}${page}
    ${stock.status === 'blocked' ? '<p class="report-warn">This looks like a bot check rather than the product. Pass the check in the shop\'s tab, then press Read price again.</p>' : ''}
    <form class="report-form" id="form">
      ${chocolateSelect(chocs, chosen)}
      ${packFields()}
      ${newProductFields(product, flavours)}
      <label class="report-field"><span>Shop</span>
        <select id="shop"><option value="">Choose…</option><option value="${NEW}" ${shop ? '' : 'selected'}>➕ New shop…</option>${shopNames.map((s) => `<option ${s === shop ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
      ${newShopFields(pageShopName(p.h, host), url.origin)}
      <p class="small muted" id="now"></p>
      <div class="report-row">
        <label class="report-field"><span>Price (£)</span><input id="price" inputmode="decimal" value="${money(price?.amount)}"></label>
        <label class="report-field"><span>Was (£)</span><input id="was" inputmode="decimal" value="${money(price?.was)}"></label>
        <label class="report-field"><span>Card price (£)</span><input id="member" inputmode="decimal" value="${money(price?.member)}"></label>
        <label class="report-field"><span>Offer ends</span><input id="ends" type="date"></label>
      </div>
      <p class="small muted">${price ? `Price read from ${esc(how[price.method] || price.method)}.` : 'No price found on the page: type it in, or leave it blank to save only the stock.'} Check a card price (Clubcard, Nectar) against the page: not every shop puts it in its data.</p>
      <fieldset class="report-field"><legend>Stock</legend>
        <label class="check"><input type="radio" name="stock" value="in" ${stockNow === 'in' ? 'checked' : ''}> In stock</label>
        <label class="check"><input type="radio" name="stock" value="out" ${stockNow === 'out' ? 'checked' : ''}> Out of stock</label>
        <label class="check"><input type="radio" name="stock" value="" ${stockNow ? '' : 'checked'}> Don't save stock</label>
      </fieldset>
      <p class="small muted">${stockNow ? `Stock read from ${esc(how[stock.method] || stock.method)}${stock.detail ? ` (${esc(stock.detail)})` : ''}.` : "The page didn't say whether it's in stock."}</p>
      ${commonFields()}
    </form>`;
  const newShop = () => {
    if (val('#shop') !== NEW) return null;
    const s = checkNewShop({ name: val('#ns-name'), website: val('#ns-website') });
    const same = shopNames.find((x) => squash(x) === squash(s.name));
    if (same) throw new Error(`${same} is already a shop on the site: choose it in the list instead.`);
    return s;
  };
  const shopName = () => (val('#shop') === NEW ? val('#ns-name') : val('#shop'));
  const showNow = () => {
    main.querySelector('#new-shop').hidden = val('#shop') !== NEW;
    main.querySelector('#now').textContent = val('#shop') === NEW ? 'A new shop: its link will be added.' : currentPrice(data, chocs.find((c) => c.id === val('#choc')), val('#shop'), packNow());
  };
  main.querySelector('#shop').addEventListener('change', showNow);
  wirePacks(chocs, pagePack, showNow);
  wireNewProduct(chocs, flavours);
  const entries = () => [{
    id: chocId(), shop: shopName(), url: link, price: val('#price'), was_price: val('#was'), member_price: val('#member'),
    offer_ends: val('#ends'), stock: main.querySelector('input[name=stock]:checked')?.value || '', seen: val('#seen'), ...readPack(chocs),
    // The page's barcode: added to the pack when the site doesn't have it yet.
    barcode: val('#choc') === NEW ? '' : product.barcode,
  }];
  return wireSave(chocs, flavours, entries, () => [newShop()].filter(Boolean), p.u);
}

const val = (s) => (main.querySelector(s)?.value || '').trim().replace(/^£/, '');

function commonFields() {
  return `<label class="report-field"><span>Date you saw it</span><input id="seen" type="date" value="${today()}" max="${today()}"></label>
    <div class="report-actions">
      <button type="submit" class="btn">Save to the site</button>
      <button type="button" class="btn ghost" id="copy">Copy for the editor</button>
      <a class="btn ghost" href="report.html#setup" id="again">Set up the bookmark</a>
    </div>
    <p class="small" id="status" role="status"></p>`;
}

const VEGAN_SAYS = { certified: 'labelled vegan', accidentally: 'vegan ingredients, not labelled', check: 'vegan not verified yet' };
const ALCOHOL_SAYS = { no: 'no alcohol', some: 'alcohol in some flavours', yes: 'contains alcohol' };
const describeProduct = (n) => [
  n.brand, n.size, n.pieces && `${n.pieces} pieces`, VEGAN_SAYS[n.vegan], ALCOHOL_SAYS[n.contains_alcohol], n.barcode && `barcode ${n.barcode}`,
  n.flavours.length && `flavours: ${n.flavours.map((f) => `${[f.flavour, ...(f.also || [])].filter(Boolean).join(' + ')}${f.texture?.length ? ` [${f.texture.join(', ').toLowerCase()}]` : ''}${f.detail ? ` (${f.detail})` : ''}${f.qty ? ` ×${f.qty}` : ''}`).join(', ')}`,
].filter(Boolean).join(', ');

function wireSave(chocs, flavours, entries, newShops, from) {
  const status = main.querySelector('#status');
  const checked = () => {
    if (!val('#choc')) throw new Error('Choose the chocolate, or New product.');
    const { product, newFlavours } = readNewProduct(chocs, flavours);
    const c = product || chocs.find((x) => x.id === val('#choc'));
    const list = entries();
    if (!list.length) throw new Error('Tick at least one shop to save.');
    const shops = newShops();
    return { c, product, newFlavours, shops, list: list.map((e) => { if (!e.shop) throw new Error('Choose the shop.'); return checkEntry(e, { today: today() }); }) };
  };
  main.querySelector('#form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    try {
      const { c, product, newFlavours, shops, list } = checked();
      const row = (e) => `| ${e.shop} | ${e.price ? `£${e.price}` : ''} | ${e.was_price ? `£${e.was_price}` : ''} | ${e.member_price ? `£${e.member_price}` : ''} | ${{ in: 'In stock', out: 'Out of stock' }[e.stock] || ''} |`;
      const report = { v: 1, entries: list };
      if (shops.length) report.new_shops = shops;
      if (product) report.new_chocolates = [product];
      if (newFlavours.length) report.new_flavours = newFlavours;
      const body = [
        `**${c.name}**${list[0].size ? ` (${list[0].size}${list[0].pieces ? `, ${list[0].pieces} pieces` : ''})` : ''}, seen on ${list[0].seen}`,
        `From: ${from}`,
        ...(product ? ['', `New product: **${product.name}**${describeProduct(product) ? ` (${describeProduct(product)})` : ''}`] : []),
        ...newFlavours.map((f) => `New flavour: **${f.name}**${f.icon ? ` ${f.icon}` : ''}`),
        ...shops.map((s) => `New shop: **${s.name}**${s.website ? ` (${s.website})` : ''}`),
        '',
        '| Shop | Price | Was | Card price | Stock |',
        '| --- | --- | --- | --- | --- |',
        ...list.map(row),
        '',
        'Press **Create** to save this to the site. It closes itself once saved.',
        '',
        '```json',
        JSON.stringify(report),
        '```',
      ].join('\n');
      const title = `Price report: ${c.name} at ${[...new Set(list.map((e) => e.shop))].join(', ')}`;
      window.open(`https://github.com/${REPO}/issues/new?${new URLSearchParams({ title, body })}`, '_blank', 'noopener');
      status.textContent = 'GitHub opens in a new tab: press Create there.';
    } catch (err) {
      status.textContent = err.message;
    }
  });
  main.querySelector('#copy').addEventListener('click', async () => {
    try {
      const { c, product, newFlavours, shops, list } = checked();
      const text = [
        ...newFlavours.map((f) => `New flavour (add it under Flavours, and to the flavour options in .pages.yml): ${f.name}${f.icon ? ` ${f.icon}` : ''}`),
        ...shops.map((s) => `New shop (add it under Shops, and to the shop options in .pages.yml): ${s.name}${s.website ? `, ${s.website}` : ''}`),
        product ? `New chocolate: ${product.name}\n${describeProduct(product)}${product.notes ? `\nNotes: ${product.notes}` : ''}` : c.name,
        ...list.map((e) => [
        `Shop: ${e.shop}`,
        e.size && `Pack size at this shop: ${e.size}`, e.pieces && `Pieces in this pack: ${e.pieces}`,
        e.price && `Price you saw: ${e.price}`, e.was_price && `Was price: ${e.was_price}`, e.member_price && `Loyalty card price: ${e.member_price}`,
        e.offer_ends && `Offer ends: ${e.offer_ends}`, e.price && `Date you saw the price: ${e.seen}`,
        e.stock && `Stock you saw: ${e.stock}`, e.stock && `Date you saw the stock: ${e.seen}`,
      ].filter(Boolean).join('\n'))].join('\n\n');
      await navigator.clipboard.writeText(text);
      status.textContent = 'Copied. Paste it beside the chocolate in the editor and fill in its fields.';
    } catch (err) {
      status.textContent = err.message || "Couldn't copy.";
    }
  });
}

function showError(msg, extra = '') {
  main.innerHTML = `${head}${extra}<p class="report-warn">${esc(msg)}</p><p><a class="btn ghost" href="report.html#setup">Set up the bookmark</a></p>`;
}

// A new reading sent to a tab that already shows this page.
addEventListener('hashchange', () => { if (/^#(r=|setup$)/.test(location.hash)) location.reload(); });
const payload = readPayload();
(payload ? showReading(payload) : showSetup()).catch((err) => showError(`Something went wrong: ${err.message}`));
