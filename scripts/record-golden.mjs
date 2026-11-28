// Regenerates test/fixtures/golden/*.json: the tool outputs (JSON block and hints) of the
// current implementation for the recorded MOTIS responses in test/fixtures/motis/. Offline:
// the server runs against a local fake backend. Run `npm run build` first.
//
// Usage: node scripts/record-golden.mjs        - write the golden files
//        node scripts/record-golden.mjs --diff - only report which outputs differ
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { McpTestClient } from '../test/helpers/mcp-client.js';
import { GOLDEN_CALLS, goldenHints, recordedRoute, startFixtureBackend } from '../test/helpers/fixture-backend.js';

const dir = fileURLToPath(new URL('../test/fixtures/golden/', import.meta.url));
const diffOnly = process.argv.includes('--diff');
mkdirSync(dir, { recursive: true });

const backend = await startFixtureBackend(recordedRoute);
const client = new McpTestClient({ MOTIS_BASE_URL: backend.url });
let differences = 0;
try {
  await client.initialize();
  for (const [name, [tool, args]] of Object.entries(GOLDEN_CALLS)) {
    const res = await client.callTool(tool, args, { timeoutMs: 30000 });
    const [json, hints] = res.result.content;
    const output = { tool, args, result: JSON.parse(json.text), hints: goldenHints(hints?.text) };
    const file = `${dir}${name}.json`;
    const text = JSON.stringify(output, null, 1) + '\n';
    if (diffOnly) {
      const same = existsSync(file) && readFileSync(file, 'utf8') === text;
      if (!same) differences++;
      console.log(`${same ? 'same     ' : 'DIFFERENT'} ${name}`);
    } else {
      writeFileSync(file, text);
      console.log(`wrote ${name}.json`);
    }
  }
} finally {
  await client.close();
  await backend.close();
}
if (diffOnly && differences) process.exitCode = 1;
