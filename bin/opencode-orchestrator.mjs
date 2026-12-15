#!/usr/bin/env node
import {
  access,
  chmod,
  lstat,
  link,
  mkdir,
  readFile,
  realpath,
  stat,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { constants as fsConstants } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseGitHubRepository, slugifyProjectId } from '../scripts/project-source.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROJECTS_DIR = path.join(ROOT, 'projects');
const CONFIG_CANDIDATES = [
  'opencode.json',
  'opencode.jsonc',
  '.opencode/opencode.json',
  '.opencode/opencode.jsonc',
];

function usage() {
  console.log(`OpenCode Orchestrator CLI

Usage:
  opencode-orchestrator project init --local <path> [--id <id>] [--name <name>]
  opencode-orchestrator project init --github <owner/repo|url> [--destination <path>] [--branch <branch>] [--id <id>] [--name <name>]
  opencode-orchestrator project register <project-id>

Options:
  --local <path>          Register an existing local directory (no copy or move)
  --github <repository>   Clone a GitHub repository before registering it
  --destination <path>    Clone destination; defaults to <first-allowed-root>/<repo-name>
  --branch <branch>       Branch to clone (GitHub mode only)
  --id <id>               Explicit project ID
  --name <name>           Explicit project display name
  --no-register-mcp       Create project config but do not add project MCP
  -h, --help              Show this help

Examples:
  opencode-orchestrator project init --github Adiuse/sub2api-plus
  opencode-orchestrator project init --github Adiuse/sub2api-plus --branch develop
  opencode-orchestrator project init --local ~/Projects/Sub2API+
`);
}

function fail(message, code = 1) {
  console.error(`Error: ${message}`);
  process.exitCode = code;
}

function parseOptions(args, allowedValueOptions) {
  const result = { flags: new Set(), values: new Map() };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help') {
      result.flags.add('help');
      continue;
    }
    if (arg === '--no-register-mcp') {
      result.flags.add('no-register-mcp');
      continue;
    }
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument: ${arg}`);
    if (!allowedValueOptions.has(arg)) throw new Error(`Unknown option: ${arg}`);
    if (result.values.has(arg)) throw new Error(`Option supplied more than once: ${arg}`);
    const value = args[i + 1];
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    result.values.set(arg, value);
    i += 1;
  }
  return result;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...(options.env ?? {}) },
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : 'pipe',
  });
  if (result.error) return { status: 127, stdout: '', stderr: result.error.message };
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
  };
}

function requireSuccess(result, description) {
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    throw new Error(`${description}${detail ? `: ${detail}` : ''}`);
  }
}

async function findOpenCodeCli() {
  const candidates = [
    process.env.OPENCODE_CLI,
    '/usr/local/bin/opencode',
    path.join(homedir(), '.opencode/bin/opencode'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await access(candidate, fsConstants.X_OK);
      return candidate;
    } catch {
      // Continue to PATH lookup.
    }
  }
  const pathLookup = run('sh', ['-c', 'command -v opencode']);
  if (pathLookup.status === 0 && pathLookup.stdout.trim()) return pathLookup.stdout.trim();
  throw new Error('OpenCode CLI not found. Ensure opencode is available in PATH or /usr/local/bin/opencode.');
}

async function loadAccount() {
  const accountPath = path.join(ROOT, 'account.json');
  const account = JSON.parse(await readFile(accountPath, 'utf8'));
  if (account.schemaVersion !== 1 || typeof account.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,62}$/.test(account.id) || !Array.isArray(account.allowedRoots) || account.allowedRoots.length === 0) {
    throw new Error('account.json is invalid: expected schemaVersion=1, a safe account ID and at least one allowedRoot.');
  }
  const allowedRoots = await Promise.all(account.allowedRoots.map(async (root, index) => {
    if (typeof root !== 'string' || !path.isAbsolute(root)) throw new Error(`account.json allowedRoots[${index}] must be an absolute path.`);
    return realpath(root);
  }));
  return { ...account, allowedRootsReal: allowedRoots };
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

function pathsOverlap(a, b) {
  return isInside(a, b) || isInside(b, a);
}

async function validateProjectDirectory(directoryInput, account) {
  const directory = await realpath(directoryInput);
  // An explicitly configured allowedRoot may itself be the project root.
  // Worker directories remain strict descendants at runtime.
  if (!account.allowedRootsReal.some((root) => isInside(root, directory))) {
    throw new Error(`Project directory must be inside or equal to account.json allowedRoots: ${directory}`);
  }
  const bridgeReal = await realpath(ROOT);
  if (pathsOverlap(bridgeReal, directory)) throw new Error('Project directory must not overlap the Bridge installation directory.');
  const info = await stat(directory);
  if (!info.isDirectory()) throw new Error('Project path is not a directory.');
  return directory;
}

function gitValue(directory, args) {
  const result = run('git', ['-C', directory, ...args]);
  return result.status === 0 ? result.stdout.trim() : null;
}

function sanitizeRemoteUrl(value) {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    parsed.username = '';
    parsed.password = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    // SSH-style remotes (git@github.com:owner/repo.git) contain no URL userinfo.
    return value;
  }
}

function getLocalGitMetadata(directory) {
  const isRepo = gitValue(directory, ['rev-parse', '--is-inside-work-tree']) === 'true';
  if (!isRepo) return { source: { type: 'local' }, isGitRepository: false };
  const remoteUrl = sanitizeRemoteUrl(gitValue(directory, ['remote', 'get-url', 'origin']) ?? undefined);
  const branch = gitValue(directory, ['branch', '--show-current']) || undefined;
  let repository;
  if (remoteUrl) {
    try { repository = parseGitHubRepository(remoteUrl).fullName; } catch { /* non-GitHub origin */ }
  }
  return {
    source: {
      type: 'local',
      ...(repository ? { repository } : {}),
      ...(remoteUrl ? { remoteUrl } : {}),
      ...(branch ? { branch } : {}),
    },
    isGitRepository: true,
  };
}

async function prepareGitHubDestination(destinationInput, defaultRoot, repoName, account) {
  const destination = path.resolve(destinationInput || path.join(defaultRoot, repoName));
  const parentInput = path.dirname(destination);
  const lexicalParent = path.resolve(parentInput);
  if (!account.allowedRootsReal.some((root) => isInside(root, lexicalParent))) {
    throw new Error(`GitHub clone destination must be inside an account allowedRoot: ${destination}`);
  }
  let parent;
  try {
    parent = await realpath(parentInput);
  } catch {
    throw new Error(`GitHub clone parent directory must already exist: ${parentInput}`);
  }
  if (!account.allowedRootsReal.some((root) => isInside(root, parent))) {
    throw new Error(`GitHub clone destination resolves outside account allowedRoots: ${destination}`);
  }
  const finalPath = path.join(parent, path.basename(destination));
  try {
    await lstat(finalPath);
    throw new Error(`Destination already exists; refusing to overwrite: ${finalPath}. Use --destination to choose another directory.`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const bridgeReal = await realpath(ROOT);
  if (pathsOverlap(bridgeReal, finalPath)) throw new Error('GitHub destination must not overlap the Bridge installation directory.');
  return finalPath;
}

async function cloneGitHub(repositoryInput, destination, branch) {
  const repository = parseGitHubRepository(repositoryInput);
  const ghAuth = run('gh', ['auth', 'status', '--hostname', 'github.com']);
  let cloneResult;
  if (ghAuth.status === 0) {
    const args = ['repo', 'clone', repositoryInput.includes('github.com') ? repositoryInput : repository.fullName, destination];
    if (branch) args.push('--', '--branch', branch);
    console.log(`Cloning ${repository.fullName} with authenticated GitHub CLI...`);
    cloneResult = run('gh', args, { inherit: true });
    if (cloneResult.status !== 0) {
      throw new Error(`GitHub CLI clone failed for ${repository.fullName}. Check repository access and gh authentication.`);
    }
  } else {
    const args = ['clone'];
    if (branch) args.push('--branch', branch);
    args.push('--', repository.cloneUrl, destination);
    console.log(`Cloning ${repository.fullName} with Git...`);
    cloneResult = run('git', args, { inherit: true });
    if (cloneResult.status !== 0) {
      throw new Error(`Git clone failed for ${repository.fullName}. For private repositories, run 'gh auth login' or configure SSH/Git credentials.`);
    }
  }
  const directory = await realpath(destination);
  const remoteUrl = sanitizeRemoteUrl(gitValue(directory, ['remote', 'get-url', 'origin'])) ?? repository.cloneUrl;
  const currentBranch = gitValue(directory, ['branch', '--show-current']) || branch || undefined;
  return {
    directory,
    source: {
      type: 'github',
      repository: repository.fullName,
      remoteUrl,
      ...(currentBranch ? { branch: currentBranch } : {}),
    },
  };
}

function gitTracked(directory, relativePath) {
  const result = run('git', ['-C', directory, 'ls-files', '--error-unmatch', '--', relativePath]);
  return result.status === 0;
}

async function ensureMcpConfigIsLocalOnly(directory) {
  const isRepo = gitValue(directory, ['rev-parse', '--is-inside-work-tree']) === 'true';
  if (!isRepo) return;
  for (const candidate of CONFIG_CANDIDATES) {
    if (gitTracked(directory, candidate)) {
      throw new Error(`Cannot safely register project MCP automatically: ${candidate} is tracked by Git. This command refuses to modify tracked OpenCode configuration. Keep it unchanged and configure the local MCP separately, or make the config local-only first.`);
    }
  }
}

async function addMcpToProject(projectId, directory) {
  await ensureMcpConfigIsLocalOnly(directory);
  const cli = await findOpenCodeCli();
  const name = `orchestrator-${projectId}`;
  for (const candidate of CONFIG_CANDIDATES) {
    try {
      const existingText = await readFile(path.join(directory, candidate), 'utf8');
      if (existingText.includes(name)) {
        console.log(`Project MCP already present in ${candidate}: ${name}`);
        return;
      }
    } catch {
      // Continue through the project-local config locations.
    }
  }

  const before = new Map();
  for (const candidate of CONFIG_CANDIDATES) {
    try {
      const info = await stat(path.join(directory, candidate));
      before.set(candidate, `${info.mtimeMs}:${info.size}`);
    } catch {
      // File did not exist before registration.
    }
  }

  const result = run(cli, ['mcp', 'add', name, '--', '/bin/bash', path.join(ROOT, 'scripts/run-bridge.sh'), projectId], {
    cwd: directory,
    inherit: true,
  });
  if (result.status !== 0) throw new Error(`OpenCode failed to register the project MCP '${name}'. Retry with 'opencode-orchestrator project register ${projectId}'.`);

  const changed = [];
  for (const candidate of CONFIG_CANDIDATES) {
    try {
      const info = await stat(path.join(directory, candidate));
      const signature = `${info.mtimeMs}:${info.size}`;
      if (before.get(candidate) !== signature) changed.push(candidate);
    } catch {
      // No file created at this candidate.
    }
  }
  const localOnlyConfigs = new Set(changed);
  for (const candidate of CONFIG_CANDIDATES) {
    try {
      const text = await readFile(path.join(directory, candidate), 'utf8');
      if (text.includes(name)) localOnlyConfigs.add(candidate);
    } catch {
      // Candidate does not exist.
    }
  }
  if (localOnlyConfigs.size) await addGitInfoExcludes(directory, [...localOnlyConfigs]);
}

async function addGitInfoExcludes(directory, entries) {
  const gitPath = gitValue(directory, ['rev-parse', '--git-path', 'info/exclude']);
  if (!gitPath) return;
  const excludePath = path.isAbsolute(gitPath) ? gitPath : path.resolve(directory, gitPath);
  await mkdir(path.dirname(excludePath), { recursive: true, mode: 0o700 });
  let current = '';
  try { current = await readFile(excludePath, 'utf8'); } catch { /* Create below. */ }
  const additions = entries.filter((entry) => !current.split(/\r?\n/).includes(entry));
  if (!additions.length) return;
  const next = `${current}${current && !current.endsWith('\n') ? '\n' : ''}# OpenCode Orchestrator local project MCP configuration\n${additions.join('\n')}\n`;
  await writeFile(excludePath, next, { mode: 0o600 });
}

async function writeProjectConfig(project) {
  await mkdir(PROJECTS_DIR, { recursive: true, mode: 0o700 });
  await chmod(PROJECTS_DIR, 0o700);
  const target = path.join(PROJECTS_DIR, `${project.id}.json`);
  try {
    await access(target);
    throw new Error(`Project configuration already exists: ${target}. Choose another --id or use project register.`);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const temporary = `${target}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(project, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  try {
    await link(temporary, target);
  } catch (error) {
    if (error?.code === 'EEXIST') throw new Error(`Project configuration was created concurrently: ${target}`);
    throw error;
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
  await chmod(target, 0o600);
  return target;
}

async function ensureTaskRegistry(accountId, projectId) {
  const directory = path.join(homedir(), '.local/state/opencode-orchestrator', accountId, projectId);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const file = path.join(directory, 'tasks.json');
  try {
    await writeFile(file, '[]\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  await chmod(file, 0o600);
  return file;
}

async function initProject(args) {
  const parsed = parseOptions(args, new Set(['--local', '--github', '--destination', '--branch', '--id', '--name']));
  if (parsed.flags.has('help')) { usage(); return; }
  const localInput = parsed.values.get('--local');
  const githubInput = parsed.values.get('--github');
  if (Boolean(localInput) === Boolean(githubInput)) throw new Error('Specify exactly one source: --local <path> or --github <owner/repo|url>.');
  if (parsed.values.has('--branch') && !githubInput) throw new Error('--branch is valid only with --github.');
  if (parsed.values.has('--destination') && !githubInput) throw new Error('--destination is valid only with --github.');

  const account = await loadAccount();
  let directory;
  let source;
  let suggestedName;

  if (localInput) {
    directory = await validateProjectDirectory(path.resolve(localInput), account);
    const metadata = getLocalGitMetadata(directory);
    source = metadata.source;
    suggestedName = path.basename(directory);
    if (!metadata.isGitRepository) {
      console.log('Notice: local directory is not a Git repository. Project registration is supported; Git worktree provisioning will require Git initialization or a clone.');
    }
  } else {
    const repository = parseGitHubRepository(githubInput);
    const defaultRoot = account.allowedRootsReal[0];
    const destination = await prepareGitHubDestination(parsed.values.get('--destination'), defaultRoot, repository.repo, account);
    const cloned = await cloneGitHub(githubInput, destination, parsed.values.get('--branch'));
    directory = await validateProjectDirectory(cloned.directory, account);
    source = cloned.source;
    suggestedName = repository.repo;
  }

  const name = (parsed.values.get('--name') ?? suggestedName).trim();
  const id = parsed.values.get('--id') ?? slugifyProjectId(name);
  if (!/^[a-z0-9][a-z0-9_-]{1,62}$/.test(id)) throw new Error('Project ID must match ^[a-z0-9][a-z0-9_-]{1,62}$.');
  if (!name || name.length > 120) throw new Error('Project name must contain 1–120 characters.');

  const project = {
    schemaVersion: 1,
    id,
    name,
    directory,
    source,
    managerSessionId: null,
    workers: [],
  };
  const projectFile = await writeProjectConfig(project);
  const taskFile = await ensureTaskRegistry(account.id, id);

  console.log(`Project configuration created: ${projectFile}`);
  console.log(`Task registry prepared: ${taskFile}`);
  console.log(`Account: ${account.id}`);
  console.log(`Project: ${id}`);
  console.log(`Source: ${source.type}${source.repository ? ` (${source.repository})` : ''}`);
  console.log(`Directory: ${directory}`);

  if (!parsed.flags.has('no-register-mcp')) {
    try {
      await addMcpToProject(id, directory);
      console.log(`MCP registered for this project: orchestrator-${id}`);
    } catch (error) {
      console.error(`Project was created, but MCP registration did not complete: ${error instanceof Error ? error.message : String(error)}`);
      console.error(`Retry after resolving the issue: opencode-orchestrator project register ${id}`);
      process.exitCode = 1;
      return;
    }
  } else {
    console.log('MCP registration skipped by --no-register-mcp.');
  }

  console.log('Project initialization completed. Manager Session binding and Worker setup are the next steps.');
}

async function registerProject(args) {
  const projectId = args[0];
  if (!projectId || !/^[a-z0-9][a-z0-9_-]{1,62}$/.test(projectId) || args.length !== 1) {
    throw new Error('Usage: opencode-orchestrator project register <project-id>');
  }
  const account = await loadAccount();
  const projectFile = path.join(PROJECTS_DIR, `${projectId}.json`);
  const project = JSON.parse(await readFile(projectFile, 'utf8'));
  if (project.id !== projectId) throw new Error('Project ID does not match the project configuration filename.');
  const directory = await validateProjectDirectory(project.directory, account);
  await addMcpToProject(projectId, directory);
  console.log(`Project MCP registered: orchestrator-${projectId}`);
  console.log(`Project directory: ${directory}`);
}

async function main() {
  const [scope, action, ...args] = process.argv.slice(2);
  if (!scope || scope === '--help' || scope === '-h' || action === '--help' || action === '-h') { usage(); return; }
  if (scope !== 'project') throw new Error(`Unknown command group: ${scope}`);
  if (action === 'init') return initProject(args);
  if (action === 'register') return registerProject(args);
  throw new Error(`Unknown project command: ${action ?? '(missing)'}`);
}

main().catch((error) => fail(error instanceof Error ? error.message : String(error), 1));
