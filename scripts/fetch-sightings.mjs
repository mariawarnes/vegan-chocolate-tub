// Collects #VeganSelectionBox posts from Bluesky and Mastodon into
// data/sightings.json (kept on the availability-data branch, like stock results).
//
//   node scripts/fetch-sightings.mjs
//
// Optional settings (GitHub: Settings → Secrets and variables → Actions):
//   BSKY_HANDLE, BSKY_APP_PASSWORD   only if Bluesky refuses search without a login
//   MASTODON_INSTANCES               comma-separated servers to read (default mastodon.social)
import { mkdir, readFile, writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';
import { ROOT } from './lib.mjs';
import { HASHTAG, fetchBluesky, fetchMastodon, mergePosts } from './social.mjs';

export const SIGHTINGS_FILE = path.join(ROOT, 'data', 'sightings.json');

let previous = { posts: [] };
try { previous = JSON.parse(await readFile(SIGHTINGS_FILE, 'utf8')); } catch { /* first run */ }

const instances = (process.env.MASTODON_INSTANCES || 'mastodon.social').split(',').map((s) => s.trim()).filter(Boolean);
const sources = {};
const fresh = [];
const jobs = [['Bluesky', () => fetchBluesky()], ...instances.map((i) => [`Mastodon (${i})`, () => fetchMastodon(i)])];
for (const [name, run] of jobs) {
  try {
    const posts = await run();
    fresh.push(...posts);
    sources[name] = { ok: true, posts: posts.length };
    console.log(`${name}: ${posts.length} posts`);
  } catch (e) {
    sources[name] = { ok: false, error: e.message };
    console.warn(`${name}: ${e.message}`);
  }
}

const posts = mergePosts(previous.posts, fresh);
const out = { checked_at: new Date().toISOString(), hashtag: HASHTAG, sources, posts };
await mkdir(path.dirname(SIGHTINGS_FILE), { recursive: true });
await writeFile(SIGHTINGS_FILE, JSON.stringify(out, null, 2) + '\n');
const added = posts.length - (previous.posts || []).filter((p) => posts.some((q) => q.id === p.id)).length;
console.log(`Kept ${posts.length} #${HASHTAG} posts (${added} new).`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [`## #${HASHTAG} posts`, '', ...Object.entries(sources).map(([n, s]) => `- ${n}: ${s.ok ? `${s.posts} posts` : `⚠ ${s.error}`}`), '', `${posts.length} kept, ${added} new.`, ''];
  await appendFile(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
}
