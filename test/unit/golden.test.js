// Golden tests: every tool's complete output (JSON and hints) for recorded raw MOTIS
// responses (test/fixtures/motis/), served by a local fake backend - no external network.
//
// The golden files are in test/fixtures/golden/. If an output changes on purpose, regenerate
// them with `npm run build && node scripts/record-golden.mjs` and review the diff.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpTestClient } from '../helpers/mcp-client.js';
import { GOLDEN_CALLS, goldenHints, recordedRoute, startFixtureBackend } from '../helpers/fixture-backend.js';

let backend;
let client;

before(async () => {
  backend = await startFixtureBackend(recordedRoute);
  client = new McpTestClient({ MOTIS_BASE_URL: backend.url });
  await client.initialize();
});

after(async () => {
  await client.close();
  await backend.close();
});

for (const [name, [tool, args]] of Object.entries(GOLDEN_CALLS)) {
  test(`golden: ${name}`, async () => {
    const golden = JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/golden/${name}.json`, import.meta.url)), 'utf8'));
    const res = await client.callTool(tool, args, { timeoutMs: 30000 });
    const [json, hints] = res.result.content;
    assert.equal(res.result.isError, undefined, json.text);
    assert.deepEqual(JSON.parse(json.text), golden.result);
    assert.equal(goldenHints(hints?.text), golden.hints);
  });
}
