// Builds the static site into _site/: copies site/ and writes data.json from
// the chocolate files plus the latest stock-check results.
//
//   npm run build      build once
//   npm run preview    build, then serve on http://localhost:8080
import { cp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { ROOT, loadChocolates, loadAvailability } from './lib.mjs';

const OUT = path.join(ROOT, '_site');

async function build() {
  const chocolates = await loadChocolates();
  const { links, generated_at } = await loadAvailability();

  // Only publish what the page needs for each link.
  const stock = {};
  for (const c of chocolates) {
    for (const s of c.shops) {
      const r = s.url && links[s.url];
      if (!r) continue;
      stock[s.url] = {
        status: r.status,
        detail: r.detail,
        checked_at: r.checked_at,
        last_known: r.last_known || null,
        last_in_stock_at: r.last_in_stock_at || null,
        changed_at: r.changed_at || null,
      };
    }
  }

  await rm(OUT, { recursive: true, force: true });
  await mkdir(OUT, { recursive: true });
  await cp(path.join(ROOT, 'site'), OUT, { recursive: true });
  await writeFile(
    path.join(OUT, 'data.json'),
    JSON.stringify({ built_at: new Date().toISOString(), stock_checked_at: generated_at || null, chocolates, stock }, null, 1),
  );
  console.log(`Built ${chocolates.length} chocolates into _site/ (${Object.keys(stock).length} links with stock data).`);
}

await build();

if (process.argv.includes('--serve')) {
  const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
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
