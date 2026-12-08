// Whether any shop link is due for a stock check, so the "Check stock"
// workflow only wakes the computer at home when there's something to do.
// Prints how many are due, and sets due=true/false for the workflow.
//   node scripts/stock-due.mjs
import { appendFileSync } from 'node:fs';
import { loadChocolates, loadAvailability } from './lib.mjs';
import { isDue } from './stock.mjs';

const now = new Date();
const state = await loadAvailability();
const urls = new Set((await loadChocolates()).flatMap((c) => c.shops.filter((s) => s.url && s.auto_check).map((s) => s.url)));
const due = [...urls].filter((u) => isDue(state.links[u], now));
const next = [...urls].map((u) => state.links[u]?.next_check_at).filter(Boolean).sort()[0];
console.log(`${due.length} of ${urls.size} links due now.${due.length ? '' : ` Next check: ${next || 'none planned'}.`}`);
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `due=${due.length > 0}\n`);
