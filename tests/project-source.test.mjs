import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGitHubRepository, slugifyProjectId } from '../scripts/project-source.mjs';

test('parseGitHubRepository accepts OWNER/REPO', () => {
  assert.deepEqual(parseGitHubRepository('Adiuse/sub2api-plus'), {
    owner: 'Adiuse',
    repo: 'sub2api-plus',
    fullName: 'Adiuse/sub2api-plus',
    cloneUrl: 'https://github.com/Adiuse/sub2api-plus.git',
  });
});

test('parseGitHubRepository accepts HTTPS URL with .git', () => {
  assert.equal(parseGitHubRepository('https://github.com/Adiuse/sub2api-plus.git').fullName, 'Adiuse/sub2api-plus');
});

test('parseGitHubRepository accepts SSH URL and preserves SSH transport', () => {
  const parsed = parseGitHubRepository('git@github.com:Adiuse/sub2api-plus.git');
  assert.equal(parsed.fullName, 'Adiuse/sub2api-plus');
  assert.equal(parsed.cloneUrl, 'git@github.com:Adiuse/sub2api-plus.git');
});

test('parseGitHubRepository rejects non-repository paths and non-GitHub hosts', () => {
  assert.throws(() => parseGitHubRepository('https://github.com/Adiuse/sub2api-plus/tree/main'));
  assert.throws(() => parseGitHubRepository('https://example.com/Adiuse/sub2api-plus.git'));
  assert.throws(() => parseGitHubRepository('../repo'));
});

test('slugifyProjectId creates a safe bounded project id', () => {
  assert.equal(slugifyProjectId('Sub2API+'), 'sub2api');
  assert.equal(slugifyProjectId('My Project / API'), 'my-project-api');
  assert.equal(slugifyProjectId('A'), 'a-project');
  assert.match(slugifyProjectId('X'.repeat(100)), /^[a-z0-9][a-z0-9_-]{1,62}$/);
});
