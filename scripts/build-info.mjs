// Writes dist/build-info.json after `tsc`, so the server reports a version that identifies the
// build (docs/releases.md > "Build version"). Run by `npm run build`; no dependencies.
//
//   release build (HEAD is tag v<package version>, no local changes)  -> 0.2.0
//   commits after that tag                                            -> 0.2.0+3.g1a2b3c4
//   no tag v<package version> yet (e.g. the release branch)           -> 0.2.0+g1a2b3c4
//   uncommitted changes to tracked files                              -> ….dirty
//   no git (e.g. built from a source archive)                         -> 0.2.0
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Pure: package version + git state -> reported version (semver build metadata after "+").
export function buildVersion({ version, git }) {
  if (!git) return version;
  const { sha, tagged, ahead, dirty } = git;
  if (tagged && ahead === 0 && !dirty) return version;
  const meta = [];
  if (tagged && ahead > 0) meta.push(String(ahead));
  meta.push(`g${sha.slice(0, 7)}`);
  if (dirty) meta.push('dirty');
  return `${version}+${meta.join('.')}`;
}

function gitState(cwd, version) {
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  let sha;
  try {
    sha = git('rev-parse', 'HEAD');
  } catch {
    return null; // no git, or not a repository
  }
  const tag = `refs/tags/v${version}`;
  let tagged = true;
  try {
    git('rev-parse', '--verify', '--quiet', `${tag}^{commit}`);
  } catch {
    tagged = false;
  }
  const ahead = tagged ? Number(git('rev-list', '--count', `${tag}..HEAD`)) : null;
  const dirty = git('status', '--porcelain', '--untracked-files=no') !== '';
  return { sha, tagged, ahead, dirty };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const git = gitState(root, version);
  const info = { version: buildVersion({ version, git }), commit: git?.sha ?? null };
  mkdirSync(new URL('../dist/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../dist/build-info.json', import.meta.url), JSON.stringify(info, null, 2) + '\n');
  console.error(`build-info: ${info.version}`);
}
