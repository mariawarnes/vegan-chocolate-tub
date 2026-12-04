/* The reader bookmarklet. report.html turns this file into the bookmark's
   address, with the site's own address in place of __ORIGIN__.
   On a product page you are looking at, it gathers what the stock checker
   reads (structured data, meta tags, price and stock fields in the page's
   data, the visible text, and Trolley's price table) and opens the reader
   page with it. It sends nothing anywhere else, and changes nothing on the
   page. Use block comments only: some browsers put a bookmark on one line. */
(() => {
  const ORIGIN = '__ORIGIN__';
  const all = (s) => [...document.querySelectorAll(s)];
  const attr = (v) => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const text = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;');
  let h = `<title>${text(document.title)}</title>`;
  for (const e of all('script[type="application/ld+json"]')) h += `<script type="application/ld+json">${e.textContent.replace(/<\/script/gi, '<\\/script')}</script>`;
  for (const e of all('meta[property],meta[name],[itemprop]')) {
    const v = e.getAttribute('content') ?? e.getAttribute('href') ?? e.getAttribute('value') ?? (e.children.length ? null : e.textContent.trim());
    if (v == null || v.length > 300) continue;
    const key = e.hasAttribute('itemprop') ? 'itemprop' : e.hasAttribute('property') ? 'property' : 'name';
    h += `<meta ${key}="${attr(e.getAttribute(key))}" content="${attr(v)}">`;
  }
  const field = /"(?:addToTrolley"\s*:\s*false\s*,\s*"messages"\s*:\s*\{\s*"reason"\s*:\s*"[^"]{0,200}"|[A-Za-z_]*(?:[Pp]rice|[Ss]tock|[Aa]vailab|[Pp]urchas)[A-Za-z_]*"\s*:\s*(?:\{\s*"[A-Za-z_]+"\s*:\s*)?(?:"[^"]{0,80}"|-?[\d.]+|true|false))|schema\.org\\?\/[A-Za-z]+/g;
  const found = [];
  for (const e of all('script:not([src]):not([type="application/ld+json"])')) {
    for (const m of e.textContent.matchAll(field)) {
      found.push(m[0]);
      if (found.length >= 400) break;
    }
    if (found.length >= 400) break;
  }
  if (found.length) h += `<script type="application/json">${found.join(',\n').replace(/<\/script/gi, '<\\/script')}</script>`;
  for (const e of all('.comparison-table')) h += e.outerHTML;
  h += `<body>${text((document.body?.innerText || '').slice(0, 15000))}</body>`;
  const w = window.open(`${ORIGIN}/report.html#r=${encodeURIComponent(JSON.stringify({ u: location.href, h }))}`, '_blank');
  if (!w) alert('Allow pop-ups for this site to use the Vegan Selection Box reader.');
})();
