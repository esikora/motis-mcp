// Link check for the Markdown files tracked in git (README-DEV.md > "Continuous integration").
//
//   node scripts/check-links.mjs   - checks every external link once (network; run by
//                                    .github/workflows/links.yml weekly and on demand)
//
// Relative links and #anchors to headings are checked offline by test/unit/links.test.js (part
// of `npm test`), with the same extraction rules exported below. No dependencies beyond Node.js and git.
//
// Result per external link:
//   ok      2xx/3xx (redirects are followed)
//   broken  404/410, unknown host, refused connection - fails the run
//   warn    anything else (401/403/429/5xx, timeouts): sites that block automated requests or
//           are briefly down; reported, but does not fail the run
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// API endpoints and placeholders, not web pages: calling them here would be pointless (they
// need parameters or credentials) or, for the Transitous API, an avoidable live call.
const SKIP_HOSTS = new Set(['api.transitous.org', 'apis.deutschebahn.com', 'localhost', '127.0.0.1']);

// Links to this repository return 404 while it is private; they count as warnings then.
const OWN_REPO = 'https://github.com/esikora/motis-mcp';

const USER_AGENT = 'motis-mcp-link-check (+https://github.com/esikora/motis-mcp)';
const TIMEOUT_MS = 15_000;

/** Tracked Markdown files, relative to the repository root. */
export function markdownFiles(cwd) {
  return execFileSync('git', ['ls-files', '*.md'], { cwd, encoding: 'utf8' }).split('\n').filter(Boolean);
}

const withoutCode = (markdown) => markdown.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');

/**
 * Links in a Markdown text: `[text](target)` targets and bare `https://…` URLs. Code spans and
 * fenced code blocks are skipped (they hold examples such as config snippets, not links).
 * Returns { external: [url], relative: [path without #anchor], anchors: [{ path, anchor }] }
 * (`path` is '' for an anchor in the same file).
 */
export function extractLinks(markdown) {
  const text = withoutCode(markdown);
  const external = new Set();
  const relative = new Set();
  const anchors = [];
  for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const target = m[1];
    if (/^https?:\/\//i.test(target)) external.add(trimUrl(target));
    else if (!/^mailto:/i.test(target)) {
      const [path, anchor] = target.split('#');
      if (path) relative.add(path);
      if (anchor !== undefined) anchors.push({ path, anchor });
    }
  }
  for (const m of text.matchAll(/https?:\/\/[^\s)>\]"'<]+/g)) external.add(trimUrl(m[0]));
  return { external: [...external], relative: [...relative], anchors };
}

/**
 * GitHub's anchor for a heading: lower case, punctuation removed (letters, digits, spaces,
 * hyphens and underscores stay), spaces to hyphens. "Data source & usage policy" ->
 * "data-source--usage-policy".
 */
export function githubSlug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

/** All heading anchors of a Markdown text, with GitHub's -1, -2 … suffixes for repeats. */
export function headingAnchors(markdown) {
  const seen = new Map();
  const anchors = new Set();
  for (const m of withoutCode(markdown).matchAll(/^#{1,6}\s+(.+?)\s*#*\s*$/gm)) {
    const slug = githubSlug(m[1]);
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    anchors.add(n === 0 ? slug : `${slug}-${n}`);
  }
  return anchors;
}

const trimUrl = (u) => u.replace(/[.,;:!?*]+$/, '');

/** Whether an external URL is checked at all. */
export function shouldCheck(url) {
  try {
    return !SKIP_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** ok | broken | warn for an HTTP status (null: no response) and a network error code. */
export function classify(url, status, errorCode) {
  if (status !== null && status >= 200 && status < 400) return 'ok';
  const gone = status === 404 || status === 410 || ['ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN'].includes(errorCode);
  if (gone && url.startsWith(OWN_REPO) && status === 404) return 'warn';
  return gone && errorCode !== 'EAI_AGAIN' ? 'broken' : 'warn';
}

async function request(url, method) {
  try {
    const res = await fetch(url, {
      method,
      redirect: 'follow',
      headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,*/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    await res.body?.cancel();
    return { status: res.status };
  } catch (err) {
    return { status: null, errorCode: err?.cause?.code ?? err?.name ?? 'ERROR' };
  }
}

async function check(url) {
  // HEAD first; some servers reject or mishandle it, so retry those with GET.
  let r = await request(url, 'HEAD');
  if (r.status === null || [400, 403, 404, 405, 501].includes(r.status)) r = await request(url, 'GET');
  return { ...r, result: classify(url, r.status, r.errorCode) };
}

async function main() {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const where = new Map();
  for (const file of markdownFiles(root)) {
    for (const url of extractLinks(readFileSync(root + file, 'utf8')).external) {
      if (!shouldCheck(url)) continue;
      if (!where.has(url)) where.set(url, new Set());
      where.get(url).add(file);
    }
  }
  const counts = { ok: 0, warn: 0, broken: 0 };
  for (const url of [...where.keys()].sort()) {
    const { status, errorCode, result } = await check(url); // one at a time: polite to the sites
    counts[result]++;
    if (result !== 'ok') {
      console.log(`${result.toUpperCase()} ${status ?? errorCode} ${url}  (${[...where.get(url)].join(', ')})`);
    }
  }
  console.log(`${where.size} external links: ${counts.ok} ok, ${counts.warn} warnings, ${counts.broken} broken`);
  if (counts.broken > 0) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main();
