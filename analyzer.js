// analyzer.js — Core scoring engine. Pure functions, no DOM or API calls.
//
// CALIBRATION PRINCIPLE:
// Signals are baseline-adjusted. We estimate what ~% of ALL GitHub users exhibit
// each trait, then only score ABOVE that baseline. This prevents universal traits
// (like "no tests") from inflating every profile.

// ─── Constants ────────────────────────────────────────────────────────────────

const AI_CONFIG_FILES = [
  ".cursorrules", "cursor.json", ".cursorignore",
  ".aider", ".aider.conf.yml", ".aiderignore",
  ".codeiumrc", ".continue", "copilot-instructions.md",
  ".windsurfrules", ".clinerules", ".roomodes",
  ".cursor", ".bolt", ".v0", ".replit", ".idx",
];

// Only the MOST distinctively AI commit patterns (not generic short messages
// which every developer writes). Manual devs also write "fix bug" and "add feature".
const DEFINITE_AI_COMMIT_PATTERNS = [
  // Single-word or ≤5 chars (truly minimal)
  /^(wip|done|temp|misc|poc|test|debug|oops|typo|revert)\.?\s*$/i,
  // Explicit AI/tool references in commit
  /\b(chatgpt|claude|cursor|copilot|gpt-4|gpt4|ai generated|ai-generated|lovable|bolt|v0\.dev)\b/i,
  // "Update [specific filename.ext]" — classic AI auto-commit pattern
  /^(update|edit|modify)\s+[\w\-. ]+\.(js|ts|jsx|tsx|py|css|html|md|json|yml|yaml|rs|go|java|php|rb|swift|kt|cs|vue|svelte)\s*$/i,
  // "Initial commit" or "first commit" — fresh scaffold
  /^(initial|first)\s+(commit|push|version|release)\.?\s*$/i,
  // Conventional commit with empty/trivial scope: "feat: x" or "chore: cleanup"
  /^(feat|fix|chore|refactor|style|docs|test|build|ci):\s*.{1,20}$/i,
  // "Add/Remove [single file or thing]" — very short, no context
  /^(add|remove|delete)\s+\S+\.?\s*$/i,
  // LLM-verbose descriptions (AI explains too much, no issue ref, very long)
  // Manual devs rarely write >120 char commit subject lines
];

const AI_DESCRIPTION_KEYWORDS = [
  "cursor", "vibe cod", "ai generated", "ai-generated",
  "built with ai", "made with ai", "copilot", "chatgpt",
  "claude", "gpt-4", "gpt-4o", "gpt4", "lovable",
  "bolt.new", "v0.dev", "replit ai", "windsurf", "aider",
  "codeium", "github copilot", "anthropic", "openai",
  "gemini", "devin", "cline", "tabnine", "cody",
];

const TEST_DIRS  = ["test","tests","__tests__","spec","specs","e2e","cypress","playwright"];
const TEST_FILES = ["jest.config","vitest.config","pytest.ini","karma.conf",".nycrc","phpunit","cypress.config","playwright.config","mocha","ava.config"];
const LINT_FILES = [".eslintrc","eslint.config",".prettierrc","prettier.config",".editorconfig","biome.json",".stylelintrc","stylelint.config",".pylintrc",".flake8","mypy.ini","tslint.json","deno.json"];
const CI_PATTERN = /^\.github\/workflows\/.+\.(yml|yaml)$/;
const CODE_DIRS  = ["src","app","lib","pkg","cmd","internal","components","pages","routes","api","server","client","core","modules"];
const CODE_MANIFESTS = ["package.json","requirements.txt","setup.py","pyproject.toml","go.mod","cargo.toml","pom.xml","composer.json","gemfile","mix.exs"];

const BOILERPLATE_SETS = [
  new Set(["package.json","readme.md","next.config.js","tailwind.config.js","tsconfig.json",".gitignore"]),
  new Set(["package.json","readme.md","vite.config.js","index.html",".gitignore"]),
  new Set(["package.json","readme.md",".gitignore","src","public"]),
  new Set(["package.json","readme.md","tsconfig.json",".gitignore","components","pages"]),
];

// ─── Main ─────────────────────────────────────────────────────────────────────

function analyzeProfile(profileData) {
  const { repoDetails, totalRepos, sampledRepos, username } = profileData;

  // Each signal is BASELINE-ADJUSTED so universal traits don't inflate everyone.
  // Weights are tuned so:
  //   Human-built manual coder: 0-20%
  //   Light AI user: 20-35%
  //   Moderate vibe coder: 35-55%
  //   Heavy vibe coder: 55-75%
  //   AI-first developer: 75-100%
  const signalDefs = [
    { key: "ai_config",        weight: 30, scorer: scoreAiConfigFiles },   // Hard evidence
    { key: "ai_mentions",      weight: 12, scorer: scoreAiMentions },      // Explicit admission
    { key: "commit_patterns",  weight: 22, scorer: scoreCommitPatterns },  // Distinctive AI commits only
    { key: "throwaway_repos",  weight: 16, scorer: scoreThrowawayRepos },  // 1-2 commit repos
    { key: "quality_combo",    weight: 12, scorer: scoreQualityCombo },    // No tests AND no linting (baseline-adjusted)
    { key: "social_patterns",  weight: 8,  scorer: scoreSocialPatterns },  // Star/fork showcase ratio
  ];
  // Total = 100

  const signals = [];
  let totalVibeScore = 0;
  let totalWeight = 0;

  for (const def of signalDefs) {
    const result = def.scorer(repoDetails);
    const contribution = Math.round(result.score * def.weight);
    result.signal.weight = def.weight;
    result.signal.contribution = contribution;
    signals.push(result.signal);
    totalVibeScore += result.score * def.weight;
    totalWeight += def.weight;
  }

  let vibePercent = Math.min(100, Math.max(0,
    Math.round((totalVibeScore / totalWeight) * 100)
  ));

  // Safety floors: hard direct evidence overrides the aggregated low score
  const get = (id) => signals.find(s => s.id === id);
  if (get("ai_config")?.detected)       vibePercent = Math.max(vibePercent, 35);
  if (get("ai_mentions")?.detected)     vibePercent = Math.max(vibePercent, 30);

  const manualPercent = 100 - vibePercent;
  const label = getVibeLabel(vibePercent);
  const repoNames = repoDetails.map(r => r.name);

  return { username, vibePercent, manualPercent, label, totalRepos, sampledRepos, signals, repoNames };
}

// ─── Signal Scorers ───────────────────────────────────────────────────────────

// 1. AI Config Files — hard direct evidence (30%)
// Baseline: ~3% of GitHub repos have AI tool configs → basically no adjustment needed.
function scoreAiConfigFiles(repos) {
  let hit = 0;
  const found = new Set();
  for (const repo of repos) {
    if (!Array.isArray(repo.rootFiles)) continue;
    const matches = repo.rootFiles.filter(f =>
      AI_CONFIG_FILES.some(ai => f === ai) ||
      f.startsWith(".cursor") ||
      (f.includes("/") && AI_CONFIG_FILES.some(ai => f.endsWith(ai)))
    );
    if (matches.length) { hit++; matches.forEach(f => found.add(f)); }
  }
  // Non-linear: even 1 repo is significant; majority of repos = max
  let score = 0;
  if (hit >= 1) score = Math.min(1, 0.35 + (hit / repos.length) * 0.85);
  const detected = found.size > 0;
  return {
    score,
    signal: {
      id: "ai_config", label: "AI tool config files", detected,
      detail: detected
        ? `Found in ${hit}/${repos.length} repos: ${[...found].slice(0, 5).join(", ")}`
        : `No AI config files across ${repos.length} repos`,
    },
  };
}

// 2. AI Tool Mentions — explicit user admissions (12%)
// Baseline: ~2% of repos mention AI tools → no adjustment.
function scoreAiMentions(repos) {
  let hit = 0;
  const found = new Set();
  for (const repo of repos) {
    const text = (repo.description || "").toLowerCase();
    const matched = AI_DESCRIPTION_KEYWORDS.filter(kw => text.includes(kw));
    if (matched.length) { hit++; matched.forEach(k => found.add(k)); }
  }
  let score = 0;
  if (hit >= 1) score = Math.min(1, 0.4 + (hit / repos.length) * 0.9);
  const detected = found.size > 0;
  return {
    score,
    signal: {
      id: "ai_mentions", label: "AI tool mentions in descriptions", detected,
      detail: detected
        ? `Keywords found: ${[...found].join(", ")}`
        : "No AI tool mentions in repo descriptions",
    },
  };
}

// 3. Commit Patterns — only distinctly AI-generated commit styles (22%)
// Uses TIGHT detection — only commits that are highly unlikely from manual devs.
// Baseline: ~10% of commits from a careful manual dev match these tight patterns.
function scoreCommitPatterns(repos) {
  let total = 0, ai = 0;
  for (const repo of repos) {
    if (!Array.isArray(repo.commits)) continue;
    for (const c of repo.commits) {
      const msg = c.commit?.message?.split("\n")[0]?.trim() || "";
      total++;
      if (isDistinctiveAICommit(msg)) ai++;
    }
  }
  const raw  = total > 0 ? ai / total : 0;
  // Subtract baseline of ~10% — only score above what any dev might produce
  const BASELINE = 0.10;
  const score = Math.max(0, Math.min(1, (raw - BASELINE) / (1 - BASELINE)));
  const pct   = Math.round(raw * 100);
  const detected = pct >= 15;
  return {
    score,
    signal: {
      id: "commit_patterns", label: "Distinctive AI commit messages", detected,
      detail: total > 0
        ? `${ai}/${total} commits match distinctive AI patterns (${pct}%)`
        : "No commits to analyze",
    },
  };
}

// 4. Throwaway Repos — AI dumps code, never iterates (16%)
// Repos with ≤2 commits = AI scaffolded and abandoned.
// Baseline: ~20% of personal repos are tiny experiments from any dev.
function scoreThrowawayRepos(repos) {
  if (repos.length === 0) return { score: 0, signal: { id: "throwaway_repos", label: "Throwaway / one-shot repos", detected: false, detail: "No repos analyzed" } };
  const tiny = repos.filter(r => Array.isArray(r.commits) && r.commits.length <= 2);
  const raw  = tiny.length / repos.length;
  // Adjusted: only score well above the 20% baseline any dev accumulates
  const BASELINE = 0.20;
  const score = Math.max(0, Math.min(1, (raw - BASELINE) / (0.80 - BASELINE)));
  const detected = raw >= 0.35;
  return {
    score,
    signal: {
      id: "throwaway_repos", label: "Throwaway / one-shot repos", detected,
      detail: `${tiny.length}/${repos.length} repos have ≤2 commits (AI scaffold pattern)`,
    },
  };
}

// 5. Quality Combo — BOTH tests AND linting missing (12%)
// Requiring BOTH stops normal "I skip tests" devs from scoring here.
// Baseline: ~45% of devs lack both → only score above that.
function scoreQualityCombo(repos) {
  let codeRepos = 0, bothMissing = 0;
  for (const repo of repos) {
    if (!Array.isArray(repo.rootFiles)) continue;
    const hasCode = repo.rootFiles.some(f =>
      CODE_DIRS.includes(f) || CODE_MANIFESTS.some(m => f === m)
    );
    if (!hasCode) continue;
    codeRepos++;
    const hasTests = repo.rootFiles.some(f =>
      TEST_DIRS.includes(f) ||
      TEST_FILES.some(t => f.startsWith(t)) ||
      (f.includes("/") && TEST_FILES.some(t => f.includes(t)))
    );
    const hasLint = repo.rootFiles.some(f =>
      LINT_FILES.some(q => f.startsWith(q)) || CI_PATTERN.test(f)
    );
    if (!hasTests && !hasLint) bothMissing++;
  }
  const raw = codeRepos > 0 ? bothMissing / codeRepos : 0;
  const BASELINE = 0.45;
  const score = Math.max(0, Math.min(1, (raw - BASELINE) / (1 - BASELINE)));
  const detected = raw >= 0.70;
  return {
    score,
    signal: {
      id: "quality_combo", label: "No tests AND no linting (combined)", detected,
      detail: codeRepos > 0
        ? `${bothMissing}/${codeRepos} code repos have neither tests nor linting`
        : "No code repositories detected",
    },
  };
}

// 6. Social Patterns — stars without forks = showcase AI projects (8%)
// Baseline: ~15% of starred repos have high star:fork ratio.
function scoreSocialPatterns(repos) {
  let starred = 0, showcase = 0;
  for (const repo of repos) {
    const stars = repo.stars || 0;
    const forks = repo.forks || 0;
    if (stars < 3) continue;
    starred++;
    if (forks === 0 || stars / forks > 8) showcase++;
  }
  if (starred === 0) return { score: 0, signal: { id: "social_patterns", label: "Star/fork showcase pattern", detected: false, detail: "No starred repos to evaluate" } };
  const raw = showcase / starred;
  const BASELINE = 0.15;
  const score = Math.max(0, Math.min(1, (raw - BASELINE) / (1 - BASELINE)));
  const detected = raw >= 0.4;
  return {
    score,
    signal: {
      id: "social_patterns", label: "Star/fork showcase pattern", detected,
      detail: detected
        ? `${showcase}/${starred} starred repos have very few forks (AI showcase)`
        : `Starred repos have healthy fork ratios`,
    },
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isDistinctiveAICommit(msg) {
  if (!msg || msg.length === 0) return true;
  // Very short meaningless messages
  if (msg.length <= 4) return true;
  // Check tight patterns
  if (DEFINITE_AI_COMMIT_PATTERNS.some(p => p.test(msg))) return true;
  // LLM-verbose: >120 char subject with no issue reference (AI over-explains)
  if (msg.length > 120 && !/#\d+/.test(msg) && !/\b[A-Z]+-\d+\b/.test(msg)) return true;
  return false;
}

function getVibeLabel(pct) {
  if (pct >= 75) return { text: "Almost Certainly Vibe Coded", emoji: "🤖" };
  if (pct >= 50) return { text: "Probably Vibe Coded",         emoji: "🤖" };
  if (pct >= 25) return { text: "Some AI Signals",             emoji: "⚡" };
  return               { text: "Likely Human-Built",           emoji: "🧠" };
}

// Export for content.js
window.VibeAnalyzer = { analyzeProfile };
