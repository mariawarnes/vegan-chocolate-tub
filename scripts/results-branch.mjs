// Loads and saves the checker's results on the availability-data branch, so
// the main branch history stays readable. Works the same on Windows and Linux.
//
//   node scripts/results-branch.mjs load availability.json sightings.json
//   node scripts/results-branch.mjs save "Stock check" availability.json
//
// Two workflows save here (the stock check writes availability.json, the site
// build writes sightings.json), so a save starts from the branch's latest
// version and retries if the other one pushed in between.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ROOT } from './lib.mjs';

const BRANCH = 'availability-data';
const REMOTE_REF = `refs/remotes/origin/${BRANCH}`;
const DATA = path.join(ROOT, 'data');

const git = (args, opts = {}) => execFileSync('git', args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
const tryGit = (args, opts) => { try { return git(args, opts); } catch { return null; } };
const fetchBranch = () => tryGit(['fetch', '--depth=1', 'origin', `+${BRANCH}:${REMOTE_REF}`]) !== null;

function load(files) {
  mkdirSync(DATA, { recursive: true });
  if (!fetchBranch()) return console.log('No saved results yet; starting fresh.');
  for (const f of files) {
    const body = tryGit(['show', `${REMOTE_REF}:${f}`]);
    if (body) {
      writeFileSync(path.join(DATA, f), body);
      console.log(`Loaded ${f}.`);
    } else {
      rmSync(path.join(DATA, f), { force: true });
      console.log(`No saved ${f} yet.`);
    }
  }
}

function saveOnce(message, files) {
  const exists = fetchBranch();
  const dir = mkdtempSync(path.join(tmpdir(), 'results-'));
  try {
    if (exists) git(['worktree', 'add', '--detach', dir, REMOTE_REF]);
    else {
      git(['worktree', 'add', '--detach', dir]);
      git(['checkout', '-q', '--orphan', BRANCH], { cwd: dir });
      git(['rm', '-rfq', '.'], { cwd: dir });
    }
    for (const f of files) writeFileSync(path.join(dir, f), readFileSync(path.join(DATA, f)));
    git(['add', '-A'], { cwd: dir });
    if (tryGit(['diff', '--cached', '--quiet'], { cwd: dir }) !== null) return 'unchanged';
    const at = new Date().toISOString().slice(0, 16).replace('T', ' ');
    git(['-c', 'user.name=chocolate-stock-bot', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com',
      'commit', '-qm', `${message} ${at} UTC`], { cwd: dir });
    return tryGit(['push', 'origin', `HEAD:refs/heads/${BRANCH}`], { cwd: dir }) !== null;
  } finally {
    tryGit(['worktree', 'remove', '--force', dir]);
    rmSync(dir, { recursive: true, force: true });
  }
}

function save(message, files) {
  files = files.filter((f) => existsSync(path.join(DATA, f)));
  if (!files.length) return console.log('No results to save.');
  for (let attempt = 1; attempt <= 4; attempt++) {
    const result = saveOnce(message, files);
    if (result === 'unchanged') return console.log('Nothing changed.');
    if (result) return console.log(`Saved ${files.join(', ')}.`);
    console.log(`Push was rejected (attempt ${attempt}); trying again from the latest results.`);
  }
  throw new Error(`Could not save ${files.join(', ')} to ${BRANCH}.`);
}

const [command, ...args] = process.argv.slice(2);
if (command === 'load') load(args);
else if (command === 'save') save(args[0], args.slice(1));
else {
  console.error('Usage: results-branch.mjs load <file>... | save <message> <file>...');
  process.exit(2);
}
