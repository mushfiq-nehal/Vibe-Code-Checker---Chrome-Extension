// background.js — Service worker: GitHub API fetching + caching

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const MAX_REPOS = 10;
const MAX_COMMITS_PER_REPO = 30;

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === "ANALYZE_PROFILE") {
    handleAnalyzeProfile(message.username)
      .then((result) => sendResponse({ success: true, data: result }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // keep channel open for async response
  }

  if (message.type === "CLEAR_CACHE") {
    chrome.storage.local.clear(() => sendResponse({ success: true }));
    return true;
  }

  if (message.type === "GET_TOKEN") {
    chrome.storage.local.get("gh_token", (data) => {
      sendResponse({ token: data.gh_token || null });
    });
    return true;
  }
});

async function handleAnalyzeProfile(username) {
  // Check cache first
  const cacheKey = `profile_${username.toLowerCase()}`;
  const cached = await getCached(cacheKey);
  if (cached) return cached;

  const token = await getToken();
  const headers = buildHeaders(token);

  // Step 1: Fetch public repos
  const repos = await fetchRepos(username, headers);
  if (!repos.length) {
    throw new Error(`No public repositories found for ${username}`);
  }

  // Sample top repos by most recently pushed
  const sampledRepos = repos
    .sort((a, b) => new Date(b.pushed_at) - new Date(a.pushed_at))
    .slice(0, MAX_REPOS);

  // Step 2: For each repo, fetch commits and root file tree in parallel
  const repoAnalyses = await Promise.all(
    sampledRepos.map((repo) => analyzeRepo(repo, headers))
  );

  const result = {
    username,
    analyzedAt: Date.now(),
    totalRepos: repos.length,
    sampledRepos: sampledRepos.length,
    repoDetails: repoAnalyses,
  };

  await setCached(cacheKey, result);
  return result;
}

async function analyzeRepo(repo, headers) {
  const [commits, rootContents] = await Promise.allSettled([
    fetchCommits(repo.full_name, headers),
    fetchRootContents(repo.full_name, headers),
  ]);

  const rootData =
    rootContents.status === "fulfilled"
      ? rootContents.value
      : { files: [], dirs: [] };

  // Start with root-level file/dir names
  let allFiles = [...rootData.files, ...rootData.dirs];

  // If key subdirs exist, fetch their contents too (for AI config + CI detection)
  const subdirChecks = [];
  if (rootData.dirs.includes(".github")) {
    subdirChecks.push(fetchDirFileNames(repo.full_name, ".github", headers));
  }
  if (rootData.dirs.includes(".cursor")) {
    subdirChecks.push(fetchDirFileNames(repo.full_name, ".cursor", headers));
  }

  if (subdirChecks.length > 0) {
    const level1 = await Promise.allSettled(subdirChecks);
    for (const r of level1) {
      if (r.status === "fulfilled") allFiles.push(...r.value);
    }
  }

  // Also fetch .github/workflows so CI files are visible to the quality scorer
  if (rootData.dirs.includes(".github")) {
    try {
      const wfFiles = await fetchDirFileNames(repo.full_name, ".github/workflows", headers);
      allFiles.push(...wfFiles);
    } catch (_) { /* ignore */ }
  }

  return {
    name: repo.name,
    description: repo.description || "",
    stars: repo.stargazers_count,
    forks: repo.forks_count,
    openIssues: repo.open_issues_count,
    createdAt: repo.created_at,   // ISO string — for velocity / evolution scoring
    pushedAt: repo.pushed_at,
    size: repo.size,              // KB — large size on new repo = AI scaffold
    commits: commits.status === "fulfilled" ? commits.value : [],
    rootFiles: allFiles,
    defaultBranch: repo.default_branch,
  };
}

// ─── GitHub API Fetchers ─────────────────────────────────────────────────────

async function fetchRepos(username, headers) {
  const url = `https://api.github.com/users/${encodeURIComponent(username)}/repos?per_page=100&type=owner&sort=pushed`;
  const res = await githubFetch(url, headers);
  if (!res.ok) {
    if (res.status === 404) throw new Error(`User "${username}" not found`);
    if (res.status === 403)
      throw new Error(
        "GitHub API rate limit exceeded. Add a Personal Access Token in the extension settings."
      );
    throw new Error(`GitHub API error: ${res.status}`);
  }
  return res.json();
}

async function fetchCommits(fullName, headers) {
  // FIXED: removed &author= filter — it often missed commits when
  // the user's git config name/email didn't match their GitHub username.
  // For owner repos the majority of commits are theirs anyway.
  const url = `https://api.github.com/repos/${fullName}/commits?per_page=${MAX_COMMITS_PER_REPO}`;
  const res = await githubFetch(url, headers);
  if (!res.ok) return [];
  return res.json();
}

async function fetchRootContents(fullName, headers) {
  const url = `https://api.github.com/repos/${fullName}/contents/`;
  const res = await githubFetch(url, headers);
  if (!res.ok) return { files: [], dirs: [] };
  const data = await res.json();
  if (!Array.isArray(data)) return { files: [], dirs: [] };

  const files = [];
  const dirs = [];
  for (const item of data) {
    const name = item.name.toLowerCase();
    if (item.type === "dir") dirs.push(name);
    else files.push(name);
  }
  return { files, dirs };
}

async function fetchDirFileNames(fullName, dirPath, headers) {
  const url = `https://api.github.com/repos/${fullName}/contents/${dirPath}`;
  const res = await githubFetch(url, headers);
  if (!res.ok) return [];
  const data = await res.json();
  if (!Array.isArray(data)) return [];
  // Prefix with directory so analyzer can see the full path
  return data.map((f) => `${dirPath}/${f.name.toLowerCase()}`);
}

async function githubFetch(url, headers) {
  return fetch(url, { headers });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function buildHeaders(token) {
  const h = {
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) h["Authorization"] = `Bearer ${token}`;
  return h;
}

async function getToken() {
  return new Promise((resolve) => {
    chrome.storage.local.get("gh_token", (d) => resolve(d.gh_token || null));
  });
}

async function getCached(key) {
  return new Promise((resolve) => {
    chrome.storage.local.get(key, (d) => {
      const entry = d[key];
      if (entry && Date.now() - entry.analyzedAt < CACHE_TTL_MS) {
        resolve(entry);
      } else {
        resolve(null);
      }
    });
  });
}

async function setCached(key, value) {
  return new Promise((resolve) => {
    chrome.storage.local.set({ [key]: value }, resolve);
  });
}
