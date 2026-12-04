// The price reader: the page the reader bookmarklet opens. It reads the price
// and stock from the shop page you were looking at, with the same code as the
// stock checker (stock.mjs), lets you check them, and sends them to GitHub as
// an issue, which .github/workflows/report.yml saves into the chocolate's file.
import { detectStock, detectPrice, readTrolley } from './stock.mjs';
import { checkEntry, sameUrl } from './report.mjs';

const REPO = 'mariawarnes/vegan-chocolate-tub';
const main = document.getElementById('report');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());
const money = (n) => (n == null || n === '' ? '' : Number(n).toFixed(2));
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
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
      <li>Check the chocolate, the price and the stock, then press <b>Save to the site</b>.</li>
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

function currentPrice(data, c, shop) {
  const links = c ? c.shops.filter((s) => s.shop === shop) : [];
  if (!links.length) return 'No link at this shop yet: one will be added.';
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
      <select id="choc"><option value="">Choose…</option>${chocs.map((c) => `<option value="${esc(c.id)}" ${c.id === chosen?.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`;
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

  if (/(^|\.)trolley\.co\.uk$/.test(host)) {
    const rows = readTrolley(p.h);
    if (!rows.length) return showError('No shop prices found on this Trolley page. Use it on a product page, where "Where To Buy" lists the shops.', page);
    const name = title.replace(/\s*-\s*Compare Prices.*$/i, '');
    const chosen = guessChocolate(chocs, name);
    main.innerHTML = `${head}${page}
      <form class="report-form" id="form">
        ${chocolateSelect(chocs, chosen)}
        <table class="report-table">
          <thead><tr><th scope="col">Save</th><th scope="col">Shop</th><th scope="col">Price (£)</th><th scope="col">Was (£)</th><th scope="col">Card price (£)</th></tr></thead>
          <tbody>${rows.map((r, i) => {
            const shop = shopNames.find((s) => squash(s) === squash(r.shop));
            return `<tr data-row="${i}" data-shop="${esc(shop || '')}">
              <td><input type="checkbox" aria-label="Save ${esc(r.shop)}" ${shop ? 'checked' : 'disabled'}></td>
              <th scope="row">${esc(r.shop)}${shop ? `<br><span class="small muted now" data-now="${esc(shop)}"></span>` : '<br><span class="small muted">Not a shop on the site</span>'}</th>
              <td><input inputmode="decimal" class="price" aria-label="${esc(r.shop)} price" value="${money(r.price)}"></td>
              <td><input inputmode="decimal" class="was" aria-label="${esc(r.shop)} was price" value="${money(r.was)}"></td>
              <td><input inputmode="decimal" class="member" aria-label="${esc(r.shop)} card price" value="${money(r.member)}"></td>
            </tr>`;
          }).join('')}</tbody>
        </table>
        <p class="small muted">Trolley's prices are the shops' online prices. Stock isn't saved from Trolley.</p>
        ${commonFields()}
      </form>`;
    const entries = () => [...main.querySelectorAll('tr[data-row]')].filter((tr) => tr.querySelector('input[type=checkbox]').checked).map((tr) => ({
      id: val('#choc'), shop: tr.dataset.shop, url: '', price: tr.querySelector('.price').value, was_price: tr.querySelector('.was').value,
      member_price: tr.querySelector('.member').value, offer_ends: '', stock: '', seen: val('#seen'),
    }));
    const showNow = () => main.querySelectorAll('[data-now]').forEach((el) => { el.textContent = currentPrice(data, chocs.find((c) => c.id === val('#choc')), el.dataset.now); });
    main.querySelector('#choc').addEventListener('change', showNow);
    showNow();
    return wireSave(entries, () => chocs.find((c) => c.id === val('#choc')), p.u);
  }

  // A shop's own product page.
  const stock = detectStock(p.h);
  const price = detectPrice(p.h);
  const link = cleanLink(p.u);
  const byUrl = chocs.flatMap((c) => c.shops.filter((s) => sameUrl(s.url, link)).map((s) => ({ c, s })));
  const shop = byUrl[0]?.s.shop || shopNames.find((s) => data.shops[s].domain && (host === data.shops[s].domain || host.endsWith(`.${data.shops[s].domain}`))) || '';
  const chosen = byUrl[0]?.c || guessChocolate(chocs, title);
  const stockNow = { in_stock: 'in', out_of_stock: 'out' }[stock.status] || '';
  const how = { 'structured data': "the page's product data", 'meta tags': "the page's tags", 'page data': "the page's data", 'page text': "the page's wording" };
  main.innerHTML = `${head}${page}
    ${stock.status === 'blocked' ? '<p class="report-warn">This looks like a bot check rather than the product. Pass the check in the shop\'s tab, then press Read price again.</p>' : ''}
    <form class="report-form" id="form">
      ${chocolateSelect(chocs, chosen)}
      <label class="report-field"><span>Shop</span>
        <select id="shop"><option value="">Choose…</option>${shopNames.map((s) => `<option ${s === shop ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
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
  const showNow = () => { main.querySelector('#now').textContent = currentPrice(data, chocs.find((c) => c.id === val('#choc')), val('#shop')); };
  main.querySelector('#choc').addEventListener('change', showNow);
  main.querySelector('#shop').addEventListener('change', showNow);
  showNow();
  const entries = () => [{
    id: val('#choc'), shop: val('#shop'), url: link, price: val('#price'), was_price: val('#was'), member_price: val('#member'),
    offer_ends: val('#ends'), stock: main.querySelector('input[name=stock]:checked')?.value || '', seen: val('#seen'),
  }];
  return wireSave(entries, () => chocs.find((c) => c.id === val('#choc')), p.u);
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

function wireSave(entries, choc, from) {
  const status = main.querySelector('#status');
  const checked = () => {
    const c = choc();
    if (!c) throw new Error('Choose the chocolate.');
    const list = entries();
    if (!list.length) throw new Error('Tick at least one shop to save.');
    return { c, list: list.map((e) => { if (!e.shop) throw new Error('Choose the shop.'); return checkEntry(e, { today: today() }); }) };
  };
  main.querySelector('#form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    try {
      const { c, list } = checked();
      const row = (e) => `| ${e.shop} | ${e.price ? `£${e.price}` : ''} | ${e.was_price ? `£${e.was_price}` : ''} | ${e.member_price ? `£${e.member_price}` : ''} | ${{ in: 'In stock', out: 'Out of stock' }[e.stock] || ''} |`;
      const body = [
        `**${c.name}**, seen on ${list[0].seen}`,
        `From: ${from}`,
        '',
        '| Shop | Price | Was | Card price | Stock |',
        '| --- | --- | --- | --- | --- |',
        ...list.map(row),
        '',
        'Press **Create** to save this to the site. It closes itself once saved.',
        '',
        '```json',
        JSON.stringify({ v: 1, entries: list }),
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
      const { c, list } = checked();
      const text = [c.name, ...list.map((e) => [
        `Shop: ${e.shop}`,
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
