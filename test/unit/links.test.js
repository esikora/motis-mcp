// Links in the tracked Markdown files (scripts/check-links.mjs). Offline: relative links must
// point to existing files; external links are checked by the weekly link-check workflow.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classify,
  extractLinks,
  githubSlug,
  headingAnchors,
  markdownFiles,
  shouldCheck,
} from '../../scripts/check-links.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('every relative link in the Markdown files points to an existing file', () => {
  const broken = [];
  for (const file of markdownFiles(root)) {
    for (const target of extractLinks(readFileSync(join(root, file), 'utf8')).relative) {
      if (!existsSync(join(root, dirname(file), decodeURI(target)))) broken.push(`${file} -> ${target}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('every #anchor link in the Markdown files matches a heading of its target file', () => {
  const broken = [];
  for (const file of markdownFiles(root)) {
    for (const { path, anchor } of extractLinks(readFileSync(join(root, file), 'utf8')).anchors) {
      const target = path ? join(dirname(file), decodeURI(path)) : file;
      if (!target.endsWith('.md') || !existsSync(join(root, target))) continue; // files: other test
      if (!headingAnchors(readFileSync(join(root, target), 'utf8')).has(anchor)) {
        broken.push(`${file} -> ${path}#${anchor}`);
      }
    }
  }
  assert.deepEqual(broken, []);
});

test('heading anchors follow GitHub: punctuation dropped, spaces to hyphens, repeats numbered', () => {
  assert.equal(githubSlug('Data source & usage policy'), 'data-source--usage-policy');
  assert.equal(githubSlug('Example: Claude Desktop'), 'example-claude-desktop');
  assert.equal(githubSlug("Combining with DB's official station boards"), 'combining-with-dbs-official-station-boards');
  assert.equal(githubSlug('Re-check on 2026-11-13/14: still blocked'), 're-check-on-2026-11-1314-still-blocked');
  assert.equal(githubSlug('Größe ändern'), 'größe-ändern');
  assert.deepEqual([...headingAnchors('# A\n## Tips\n```\n# not a heading\n```\n### Tips\n')], ['a', 'tips', 'tips-1']);
});

test('link extraction: Markdown targets and bare URLs, not code; anchors cut from relative links', () => {
  const md = [
    'See [the docs](docs/testing.md#golden) and [policy](https://transitous.org/api/).',
    'Bare: https://example.org/page, and <https://example.org/other>.',
    'In code: `https://not.a.link/x` and',
    '```json',
    '{ "url": "https://also.not/a-link" }',
    '```',
    'An [anchor](#section) and [mail](mailto:x@example.org).',
  ].join('\n');
  const { external, relative } = extractLinks(md);
  assert.deepEqual(external.sort(), ['https://example.org/other', 'https://example.org/page', 'https://transitous.org/api/']);
  assert.deepEqual(relative, ['docs/testing.md']);
});

test('link check: API endpoints and placeholders are skipped', () => {
  assert.equal(shouldCheck('https://transitous.org/api/'), true);
  assert.equal(shouldCheck('https://api.transitous.org'), false);
  assert.equal(shouldCheck('https://apis.deutschebahn.com/db-api-marketplace/apis/timetables/v1'), false);
  assert.equal(shouldCheck('http://localhost'), false);
});

test('link check: only dead links fail; blocked or flaky sites are warnings', () => {
  assert.equal(classify('https://example.org', 200), 'ok');
  assert.equal(classify('https://example.org', 301), 'ok');
  assert.equal(classify('https://example.org', 404), 'broken');
  assert.equal(classify('https://example.org', 410), 'broken');
  assert.equal(classify('https://example.org', null, 'ENOTFOUND'), 'broken');
  assert.equal(classify('https://example.org', 403), 'warn');
  assert.equal(classify('https://example.org', 429), 'warn');
  assert.equal(classify('https://example.org', 503), 'warn');
  assert.equal(classify('https://example.org', null, 'TimeoutError'), 'warn');
  assert.equal(classify('https://example.org', null, 'EAI_AGAIN'), 'warn', 'temporary DNS failure');
  assert.equal(classify('https://github.com/esikora/motis-mcp', 404), 'warn', 'own repo while private');
});
