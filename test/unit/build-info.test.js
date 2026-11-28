// The build version (scripts/build-info.mjs, docs/releases.md > "Build version").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildVersion } from '../../scripts/build-info.mjs';
import { McpTestClient } from '../helpers/mcp-client.js';

const sha = '1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b';
const v = (git) => buildVersion({ version: '0.2.0', git });

test('release build reports exactly the package version', () => {
  assert.equal(v({ sha, tagged: true, ahead: 0, dirty: false }), '0.2.0');
});

test('builds after the tag carry commit count and short sha', () => {
  assert.equal(v({ sha, tagged: true, ahead: 3, dirty: false }), '0.2.0+3.g1a2b3c4');
  assert.equal(v({ sha, tagged: true, ahead: 0, dirty: true }), '0.2.0+g1a2b3c4.dirty');
});

test('untagged and dirty builds are marked', () => {
  assert.equal(v({ sha, tagged: false, ahead: null, dirty: false }), '0.2.0+g1a2b3c4');
  assert.equal(v({ sha, tagged: false, ahead: null, dirty: true }), '0.2.0+g1a2b3c4.dirty');
});

test('without git the package version is reported', () => {
  assert.equal(v(null), '0.2.0');
});

test('server reports the version from dist/build-info.json', async () => {
  const { version } = JSON.parse(readFileSync(new URL('../../dist/build-info.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  assert.ok(version === pkg.version || version.startsWith(`${pkg.version}+`), version);
  const client = new McpTestClient();
  try {
    const res = await client.initialize();
    assert.equal(res.result.serverInfo.version, version);
  } finally {
    await client.close();
  }
});
