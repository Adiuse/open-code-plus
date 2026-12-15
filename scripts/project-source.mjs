export function parseGitHubRepository(input) {
  if (typeof input !== 'string' || !input.trim()) throw new Error('GitHub repository is required.');
  const value = input.trim();
  let match;
  let cloneUrl;

  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value)) {
    match = value.split('/');
    cloneUrl = `https://github.com/${value}.git`;
  } else if ((match = value.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i))) {
    match = [match[1], match[2]];
    cloneUrl = value.replace(/\/$/, '');
  } else if ((match = value.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i))) {
    match = [match[1], match[2]];
    cloneUrl = value;
  } else if ((match = value.match(/^ssh:\/\/git@github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/i))) {
    match = [match[1], match[2]];
    cloneUrl = value;
  } else {
    throw new Error('Unsupported GitHub reference. Use OWNER/REPO, https://github.com/OWNER/REPO(.git), or git@github.com:OWNER/REPO.git.');
  }

  const owner = match[0];
  const repo = match[1];
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    throw new Error('Invalid GitHub owner/repository reference.');
  }
  return {
    owner,
    repo,
    fullName: `${owner}/${repo}`,
    cloneUrl,
  };
}

export function slugifyProjectId(value) {
  let slug = String(value)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+|[^a-z0-9_-]+$/g, '')
    .replace(/[-_]{2,}/g, '-');
  if (slug.length === 1) slug = `${slug}-project`;
  if (!slug) slug = 'new-project';
  return slug.slice(0, 63).replace(/[-_]+$/g, '') || 'new-project';
}
