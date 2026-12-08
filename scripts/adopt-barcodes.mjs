// Barcodes the stock checker read from shop pages, added to the chocolate
// files: each on the pack its link sells, when the file doesn't have it yet.
// A link on a chocolate with several packs and no size of its own is skipped,
// since it isn't known which pack the page is for.
//   node scripts/adopt-barcodes.mjs   (prints what it added)
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadChocolates, loadAvailability, CONTENT_DIR } from './lib.mjs';
import { addLinkBarcode } from './report.mjs';

const state = await loadAvailability();
for (const c of await loadChocolates()) {
  const file = path.join(CONTENT_DIR, `${c.id}.yml`);
  let text = null;
  for (const s of c.shops) {
    const code = s.url && state.links[s.url]?.barcode;
    if (!code || c.barcodes.includes(code)) continue;
    text ??= await readFile(file, 'utf8');
    const r = addLinkBarcode(text, s.url, code);
    if (!r) continue;
    text = r.text;
    console.log(`${c.id}: ${r.change}, from ${s.shop}'s page`);
  }
  if (text != null) await writeFile(file, text);
}
