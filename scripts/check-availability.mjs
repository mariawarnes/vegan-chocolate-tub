// Checks the shop links that are due for a check and updates
// data/availability.json. Run by GitHub Actions every few hours.
//
//   node scripts/check-availability.mjs          only links that are due
//   node scripts/check-availability.mjs --all    every link, right now
import { mkdir, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { loadChocolates, loadAvailability, AVAILABILITY_FILE } from './lib.mjs';
import { applyResult, interpretResponse, isDue, DEFINITIVE } from './stock.mjs';

const MAX_CHECKS_PER_RUN = 60;
const PARALLEL_SHOPS = 4;
// Shops throttle anyone who loads pages quickly, so pages from the same shop
// are spaced out, and a shop that asks us to slow down is left alone until the
// next run (its links stay due, and their last good results are kept).
const DELAY_BETWEEN_SAME_SHOP_MS = 10000;
const MAX_THROTTLED_RUNS = 3;
const TIMEOUT_MS = 25000;

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-GB,en;q=0.9',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function checkUrl(url) {
  try {
    const res = await fetch(url, { headers: HEADERS, redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = res.ok ? (await res.text()).slice(0, 4_000_000) : '';
    return interpretResponse({ status: res.status, finalUrl: res.url || url, requestedUrl: url, body });
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? 'timed out' : err.cause?.code || err.message;
    return { status: 'error', method: 'http', detail: `Could not load page (${reason})` };
  }
}

async function main() {
  const all = process.argv.includes('--all');
  const now = new Date();
  const chocolates = await loadChocolates();
  const state = await loadAvailability();

  // Every link that should be watched, and which chocolate(s) it belongs to.
  const watched = new Map();
  for (const c of chocolates) {
    for (const s of c.shops) {
      if (!s.url || !s.auto_check) continue;
      if (!watched.has(s.url)) watched.set(s.url, []);
      watched.get(s.url).push(`${c.name} @ ${s.shop}`);
    }
  }

  // Forget links that have been removed from the list.
  for (const url of Object.keys(state.links)) if (!watched.has(url)) delete state.links[url];

  const due = [...watched.keys()]
    .filter((url) => all || isDue(state.links[url], now))
    .sort((a, b) => (state.links[a]?.next_check_at || '').localeCompare(state.links[b]?.next_check_at || ''))
    .slice(0, MAX_CHECKS_PER_RUN);

  console.log(`${watched.size} links watched, ${due.length} due for a check.`);

  // One queue per shop website so we're polite to each one.
  const byHost = new Map();
  for (const url of due) {
    const host = new URL(url).host;
    if (!byHost.has(host)) byHost.set(host, []);
    byHost.get(host).push(url);
  }

  const rows = [];
  const queues = [...byHost.values()];
  async function worker() {
    while (queues.length) {
      const urls = queues.shift();
      for (const [i, url] of urls.entries()) {
        if (i) await sleep(DELAY_BETWEEN_SAME_SHOP_MS);
        const before = state.links[url]?.last_known?.status;
        const priceBefore = state.links[url]?.price?.amount;
        const result = await checkUrl(url);
        if (result.throttled) {
          // Leave the rest of this shop for the next run (3 hours later), but only
          // a few times: after that, wait for the next weekly or monthly slot like
          // any other blocked check, so a shop isn't visited all week.
          let retrying = 0;
          for (const u of urls.slice(i)) {
            const rec = { ...state.links[u], throttled_runs: (state.links[u]?.throttled_runs || 0) + 1 };
            if (rec.throttled_runs >= MAX_THROTTLED_RUNS) state.links[u] = applyResult(rec, result, new Date());
            else (state.links[u] = rec), retrying++;
          }
          console.log(`  ${new URL(url).host} asked us to slow down; ${retrying} of its links will be tried again next run.`);
          break;
        }
        state.links[url] = applyResult(state.links[url], result, new Date());
        const changed = DEFINITIVE.includes(result.status) && before && before !== result.status;
        const price = result.price?.amount;
        const priceChanged = price != null && priceBefore != null && price !== priceBefore;
        rows.push({ label: watched.get(url).join(', '), url, result, before, changed, price, priceBefore, priceChanged });
        console.log(
          `${changed || priceChanged ? '★' : ' '} ${result.status.padEnd(12)} ${(price != null ? `£${price.toFixed(2)}` : '').padEnd(8)} ${watched.get(url)[0]} — ${result.detail || result.method}`,
        );
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_SHOPS }, worker));

  // "Last checked" only moves when links were actually checked.
  if (rows.length) state.generated_at = now.toISOString();
  state.next_check_at = Object.values(state.links).map((r) => r.next_check_at).filter(Boolean).sort()[0] || null;
  await mkdir(path.dirname(AVAILABILITY_FILE), { recursive: true });
  await writeFile(AVAILABILITY_FILE, JSON.stringify(state, null, 2) + '\n');

  // A readable summary on the GitHub Actions run page.
  if (process.env.GITHUB_STEP_SUMMARY && rows.length) {
    const label = (s) => s.replace(/_/g, ' ');
    const lines = [
      '### Stock check',
      '',
      '| | Chocolate | Result | Price | How |',
      '|---|---|---|---|---|',
      ...rows.map(
        (r) =>
          `| ${r.changed || r.priceChanged ? '★' : ''} | [${r.label}](${r.url}) | ${r.changed ? `${label(r.before)} → ` : ''}**${label(r.result.status)}** | ${r.price == null ? '' : `${r.priceChanged ? `£${r.priceBefore.toFixed(2)} → ` : ''}**£${r.price.toFixed(2)}**`} | ${r.result.detail || r.result.method} |`,
      ),
    ];
    await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
