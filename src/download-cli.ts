import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as cache from '@actions/cache';
import * as core from '@actions/core';
import * as exec from '@actions/exec';

/** Upstream CLI repository; the cliRepo input can point at a fork that publishes the same release assets. */
export const DEFAULT_CLI_REPO = 'game-ci/cli';

const CLI_REPO_PATTERN = /^[\w-][\w.-]*\/[\w-][\w.-]*$/;

/** Rejects anything that isn't a plain owner/name, since the value goes into download URLs. */
export function validateCliRepo(repo: string): string {
  if (!CLI_REPO_PATTERN.test(repo)) {
    throw new Error(`Invalid cliRepo "${repo}": expected a GitHub repository in owner/name form.`);
  }

  return repo;
}

/** The binary's name once extracted - matches release-cli.yml's per-platform `binary` matrix value. */
export function binaryNameFor(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'game-ci.exe' : 'game-ci';
}

/**
 * Resolves the "latest" alias to the actual release tag it currently
 * points to, via a small GitHub API call - not the release-asset
 * redirect, which never reveals the concrete tag it landed on. This is
 * what makes caching "latest" possible at all: caching under the literal
 * string "latest" would silently pin every job to whatever version
 * happened to be current on the first cache write, but caching under the
 * *resolved* tag self-invalidates the moment a new release ships (a new
 * tag is a cache miss by construction), while still hitting cache on
 * every run in between. It's also what pins install.sh (below) to a
 * specific, immutable version rather than "latest" - install.sh doesn't
 * know how to resolve "latest" itself, by design, since which tag it's
 * fetched at IS the version it installs.
 */
export async function resolveLatestTag(
  fetchFn: typeof fetch = fetch,
  githubToken?: string,
  repo: string = DEFAULT_CLI_REPO,
): Promise<string> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json' };
  // Actions runners share IPs across many concurrent jobs from unrelated
  // repos/orgs, so the unauthenticated rate limit (60 req/hour per IP) gets
  // exhausted by traffic this job never generated - hit live via
  // game-ci/unity-test-runner#328's consumer, whose six-version matrix failed
  // simultaneously with "GitHub API returned 403".
  //
  // process.env.GITHUB_TOKEN/GH_TOKEN alone does not fix this: GitHub Actions
  // does not inject GITHUB_TOKEN into a JS action's process environment
  // automatically - a calling workflow has to set it explicitly via env:,
  // which essentially no consumer had reason to do before this action started
  // making its own API calls. So the env-var-only version of this check was
  // unauthenticated for effectively every consumer, not just ones under
  // unusual load.
  //
  // The githubToken *input* (added alongside this) defaults to `${{
  // github.token }}`, which GitHub Actions populates on every run with no
  // consumer action needed - so it is the primary path, ahead of the env
  // vars, which stay as a fallback for the CLI/install.sh path that has no
  // Action input to read from.
  const token = githubToken || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetchFn(
    `https://api.github.com/repos/${validateCliRepo(repo)}/releases/latest`,
    {
      headers,
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to resolve the latest game-ci CLI release: GitHub API returned ${response.status}.`,
    );
  }

  const body = (await response.json()) as { tag_name?: string };
  if (!body.tag_name) {
    throw new Error('Failed to resolve the latest game-ci CLI release: response had no tag_name.');
  }

  return body.tag_name;
}

/** Binaries from a fork use their own cache entries so they can never be mixed up with upstream's. */
function repoCacheSegment(repo: string): string {
  return repo === DEFAULT_CLI_REPO ? '' : `${repo.replace(/\//g, '-')}-`;
}

function cacheDirFor(version: string, repo: string): string {
  return path.join(os.tmpdir(), 'game-ci-cli-cache', `${repoCacheSegment(repo)}${version}`);
}

/**
 * Includes platform+arch, not just version: darwin-x64 and darwin-arm64
 * (or any two architectures on the same OS) both extract to a binary
 * named plain "game-ci", so a key built from version+binaryName alone
 * (this cache's previous scheme) can't tell them apart and would let one
 * architecture's binary get restored onto the other's runner.
 */
function cacheKeyFor(version: string, repo: string): string {
  return `game-ci-cli-${repoCacheSegment(repo)}${version}-${process.platform}-${process.arch}`;
}

async function restoreFromCache(version: string, repo: string): Promise<string | null> {
  if (!cache.isFeatureAvailable()) return null;

  const cacheDir = cacheDirFor(version, repo);
  try {
    const hitKey = await cache.restoreCache([cacheDir], cacheKeyFor(version, repo));
    if (!hitKey) return null;

    const binaryPath = path.join(cacheDir, binaryNameFor(process.platform));
    // Cache restore doesn't guarantee the executable bit survives.
    if (process.platform !== 'win32') await fs.chmod(binaryPath, 0o755);

    core.info(`Restored game-ci CLI ${version} from cache`);
    return binaryPath;
  } catch (error: any) {
    core.warning(`Failed to restore game-ci CLI from cache: ${error.message}`);
    return null;
  }
}

async function saveToCache(version: string, repo: string): Promise<void> {
  if (!cache.isFeatureAvailable()) return;

  try {
    await cache.saveCache([cacheDirFor(version, repo)], cacheKeyFor(version, repo));
  } catch (error: any) {
    // A cache miss on save (e.g. another concurrent job already saved this
    // key) isn't fatal - the install itself already succeeded.
    core.warning(`Failed to save game-ci CLI to cache: ${error.message}`);
  }
}

/**
 * Downloads (or reuses a cached copy of) the game-ci CLI release archive
 * matching the current runner, extracts it, and returns the path to the
 * binary inside.
 *
 * The actual install mechanics - platform/arch detection, archive format,
 * download, extraction - live in exactly one place: game-ci/cli's own
 * scripts/install.sh, fetched and run at the resolved version's tag. That
 * script is what every engine wrapper (this one today, others later)
 * delegates to, so a bugfix or a new supported platform ships once, there,
 * and every wrapper picks it up on its next run with no code change of its
 * own - see game-ci/cli#187. GitHub Actions caching stays here, in the
 * wrapper: it's an Actions-only service with no shell-callable API, so
 * install.sh has no way to drive it itself.
 *
 * Every version - including "latest" - is cached via @actions/cache
 * (GitHub's cache service), so repeat jobs on ephemeral, GitHub-hosted
 * runners skip the archive download entirely. "latest" is resolved to its
 * concrete tag first (see resolveLatestTag) and cached under *that*, not
 * under the literal string "latest" - a real new release is a fresh tag,
 * so it's a cache miss by construction, never a stale hit.
 *
 * @param version A release tag (e.g. "v0.1.0"), or "latest".
 * @param repo The GitHub repository (owner/name) whose releases and install.sh to use.
 */
export async function downloadCli(
  version: string,
  githubToken?: string,
  repo: string = DEFAULT_CLI_REPO,
): Promise<string> {
  validateCliRepo(repo);
  const resolvedVersion =
    version === 'latest' ? await resolveLatestTag(fetch, githubToken, repo) : version;

  const cached = await restoreFromCache(resolvedVersion, repo);
  if (cached) return cached;

  const destDir = cacheDirFor(resolvedVersion, repo);
  await fs.mkdir(destDir, { recursive: true });

  const installScriptUrl = `https://raw.githubusercontent.com/${repo}/${resolvedVersion}/scripts/install.sh`;
  core.info(`Installing game-ci CLI ${resolvedVersion} from ${repo} via ${installScriptUrl}`);

  // Fetched and written to a file, then run as `bash <path> <args...>`,
  // rather than piped straight into a `bash -c '... "$0" ...'` wrapper: a
  // curl-into-bash one-liner needs resolvedVersion/destDir interpolated
  // into the -c script text (even safely, as quoted positional params),
  // which is exactly the shape CodeQL's uncontrolled-command-line query
  // flags. Passing a real file path plus a plain string[] of args - the
  // same pattern this file's own callers already use for the CLI binary
  // itself - has no such shell-text construction step to flag at all.
  const scriptResponse = await fetch(installScriptUrl);
  if (!scriptResponse.ok) {
    throw new Error(
      `Failed to fetch install.sh for game-ci CLI ${resolvedVersion}: ` +
        `GitHub returned ${scriptResponse.status} for ${installScriptUrl}.`,
    );
  }
  const scriptPath = path.join(
    os.tmpdir(),
    `game-ci-install-${resolvedVersion.replace(/[^\w.-]/g, '_')}.sh`,
  );
  await fs.writeFile(scriptPath, await scriptResponse.text(), { mode: 0o755 });

  let stdout = '';
  await exec.exec('bash', [scriptPath, resolvedVersion, destDir], {
    listeners: {
      stdout: (data: Buffer) => {
        stdout += data.toString();
      },
    },
  });

  // install.sh writes progress to stderr and only the final binary path to
  // stdout, but take the last non-empty line regardless - defensive against
  // any stray stdout noise from a future version of the script. Walked
  // backwards by index rather than toReversed()/reverse() - toReversed()
  // isn't available on this project's target Node version, and reverse()
  // mutates in place, which unicorn/no-array-reverse flags even when the
  // array being mutated is a fresh one from map().
  const lines = stdout.split('\n').map((line) => line.trim());
  let binaryPath: string | undefined;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i]) {
      binaryPath = lines[i];
      break;
    }
  }

  if (!binaryPath) {
    throw new Error(
      `Failed to install the game-ci CLI ${resolvedVersion}: install.sh produced no output.`,
    );
  }

  await saveToCache(resolvedVersion, repo);

  return binaryPath;
}

const CLI_REF_PATTERN = /^\w[\w./-]*$/;

/** Rejects anything but a plain tag, branch or commit SHA, since the value goes into a download URL. */
export function validateCliRef(ref: string): string {
  if (!CLI_REF_PATTERN.test(ref) || ref.includes('..')) {
    throw new Error(`Invalid cliRef "${ref}": expected a git tag, branch or commit SHA.`);
  }

  return ref;
}

/** Where downloadCliBundle writes the bundle for a given repo and ref. */
export function bundlePathFor(repo: string, ref: string): string {
  const folder = `${repo}-${ref}`.replace(/[^\w.-]/g, '_');

  return path.join(os.tmpdir(), 'game-ci-cli-src', folder, 'index.js');
}

/**
 * Downloads the CLI's Node bundle (`dist/index.js`, committed in the CLI
 * repo) at a git tag or commit, for running with this action's own Node.
 * The bundle embeds the build script and platform scripts, so it needs no
 * release binaries: publishing a version is just pushing a tag. Not cached,
 * so a run always gets exactly what the ref points to.
 */
export async function downloadCliBundle(repo: string, ref: string): Promise<string> {
  validateCliRepo(repo);
  validateCliRef(ref);

  const url = `https://raw.githubusercontent.com/${repo}/${ref}/dist/index.js`;
  core.info(`Downloading game-ci CLI bundle from ${repo}@${ref} via ${url}`);

  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Failed to download the game-ci CLI bundle from ${repo}@${ref}: ` +
        `GitHub returned ${response.status} for ${url}. Check that the ref exists and the repository is public.`,
    );
  }

  const bundlePath = bundlePathFor(repo, ref);
  await fs.mkdir(path.dirname(bundlePath), { recursive: true });
  await fs.writeFile(bundlePath, await response.text());

  return bundlePath;
}
