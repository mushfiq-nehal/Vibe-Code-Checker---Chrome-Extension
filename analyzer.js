// analyzer.js — Core scoring engine. Pure functions, no DOM or API calls.

const AI_CONFIG_FILES = [
  ".cursorrules",
  "cursor.json",
  ".cursorignore",
  ".aider",
  ".aider.conf.yml",
  ".aiderignore",
  ".codeiumrc",
  ".continue",
  "copilot-instructions.md",
  ".windsurfrules",
  ".clinerules",
  ".roomodes",
  ".cursor",
  ".bolt",
  ".v0",
  ".replit",
  ".idx",
];

// Commit messages that are typical of AI / vibe coding sessions
const VIBE_COMMIT_PATTERNS = [
  // Very short / generic single-purpose messages
  /^(fix|update|add|remove|change|refactor|improve|clean|tweak|test|done|wip|working|misc|cleanup|changes?)\.?\s*$/i,
  /^initial commit\.?$/i,
  /^first commit\.?$/i,
  /^refactor\.?\s*$/i,

  // Generic "verb + noun" short patterns
  /^fix:?\s*(bug|issue|error|problem|typo)s?\.?\s*$/i,
  /^update\s+\w+\.?\s*$/i,
  /^add\s+\w+\.?\s*$/i,
  /^feat:?\s*\w+\.?\s*$/i,
  /^minor\s+(fix|update|change|improvement)s?\.?\s*$/i,
  /^improve(d|ments?)?\s*\.?\s*$/i,
  /^various\s+(fix|update|change|improvement)s?\.?\s*$/i,

  // AI-style descriptive messages
  /^(implement|create|scaffold|generate|wire up|set up|integrate)\s+/i,
  /^(add|update|fix|refactor|improve|modify|enhance)\s+(the\s+)?\w+\s+(component|page|layout|styling|functionality|feature|module|service|handler|logic|endpoint|api)/i,
  /^complete(d)?\s+(the\s+)?(implementation|integration|setup|refactoring|migration)/i,
  /\bas\s+(requested|suggested|discussed|mentioned|planned)\b/i,
  /\binitial\s+(implementation|setup|version|scaffold|structure|boilerplate)\b/i,

  // Auto-generated merge / update messages
  /^merge\s+(branch|pull request|remote)/i,
  /^auto-?(generated|commit|save|update)/i,
];

// Keywords in repo descriptions hinting at AI-generated code
const VIBE_DESCRIPTION_KEYWORDS = [
  "cursor",
  "vibe cod",
  "ai generated",
  "ai-generated",
  "built with ai",
  "made with ai",
  "copilot",
  "chatgpt",
  "claude",
  "gpt-4",
  "gpt-4o",
  "gpt4",
  "lovable",
  "bolt.new",
  "v0.dev",
  "replit ai",
  "windsurf",
  "aider",
  "codeium",
  "github copilot",
  "anthropic",
  "openai",
  "gemini",
  "devin",
  "cline",
  "continue.dev",
  "tabnine",
  "cody",
];

/**
 * Main entry point. Takes raw profile data from background.js
 * and returns a complete score + signal breakdown.
 */
function analyzeProfile(profileData) {
  const { repoDetails, totalRepos, sampledRepos, username } = profileData;

  const signalDefs = [
    { key: "ai_config",       weight: 30, scorer: scoreAiConfigFiles },
    { key: "commit_messages", weight: 25, scorer: scoreCommitMessages },
    { key: "commit_bursts",   weight: 25, scorer: scoreCommitBursts },
    { key: "descriptions",    weight: 20, scorer: scoreDescriptions },
  ];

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

  const vibePercent = Math.min(100, Math.max(0, Math.round((totalVibeScore / totalWeight) * 100)));
  const manualPercent = 100 - vibePercent;

  const label = getVibeLabel(vibePercent);

  // Collect repo names that were analyzed
  const repoNames = repoDetails.map((r) => r.name);

  return {
    username,
    vibePercent,
    manualPercent,
    label,
    totalRepos,
    sampledRepos,
    signals,
    repoNames,
  };
}

// ─── Signal Scorers ───────────────────────────────────────────────────────────

function scoreAiConfigFiles(repos) {
  let reposWithAiFiles = 0;
  const foundFiles = new Set();

  for (const repo of repos) {
    if (!repo.rootFiles || !Array.isArray(repo.rootFiles)) continue;

    const repoAiFiles = repo.rootFiles.filter((f) => {
      if (AI_CONFIG_FILES.some((ai) => f === ai)) return true;
      if (f.startsWith(".cursor")) return true;
      // Subdirectory files (e.g. ".github/copilot-instructions.md")
      if (f.includes("/") && AI_CONFIG_FILES.some((ai) => f.endsWith(ai))) return true;
      return false;
    });

    if (repoAiFiles.length > 0) {
      reposWithAiFiles++;
      repoAiFiles.forEach((f) => foundFiles.add(f));
    }
  }

  // Non-linear scoring — finding AI config files is a STRONG direct signal
  let score = 0;
  if (repos.length > 0 && reposWithAiFiles > 0) {
    const ratio = reposWithAiFiles / repos.length;
    if (ratio >= 0.5) score = 1.0;
    else if (reposWithAiFiles >= 3) score = 0.9;
    else if (reposWithAiFiles >= 2) score = 0.75;
    else score = 0.55;
  }

  const detected = foundFiles.size > 0;

  return {
    score,
    signal: {
      id: "ai_config",
      label: "AI config files detected",
      detected,
      detail: detected
        ? `Found in ${reposWithAiFiles}/${repos.length} repos: ${[...foundFiles].slice(0, 5).join(", ")}`
        : `No AI tool config files found across ${repos.length} repos`,
    },
  };
}

function scoreCommitMessages(repos) {
  let totalCommits = 0;
  let vibeCommits = 0;

  for (const repo of repos) {
    if (!repo.commits || !Array.isArray(repo.commits)) continue;
    for (const commit of repo.commits) {
      const msg = commit.commit?.message?.split("\n")[0]?.trim() || "";
      totalCommits++;
      if (isVibeCommitMessage(msg)) vibeCommits++;
    }
  }

  const ratio = totalCommits > 0 ? vibeCommits / totalCommits : 0;
  // Boost slightly — even 30 % AI-style commits is notable
  const score = Math.min(ratio * 1.4, 1);
  const pct = Math.round(ratio * 100);
  const detected = pct >= 25;

  return {
    score,
    signal: {
      id: "commit_messages",
      label: "AI-style commit messages",
      detected,
      detail:
        totalCommits > 0
          ? `${vibeCommits}/${totalCommits} commits have generic/AI-style messages (${pct}%)`
          : "No commits to analyze",
    },
  };
}

function scoreCommitBursts(repos) {
  let burstRepos = 0;
  let reposAnalyzed = 0;

  for (const repo of repos) {
    if (!repo.commits || !Array.isArray(repo.commits) || repo.commits.length < 3) continue;
    reposAnalyzed++;

    const dates = repo.commits
      .map((c) => new Date(c.commit?.author?.date).getTime())
      .filter((d) => !isNaN(d))
      .sort((a, b) => a - b);

    // 1-hour window, 4+ commits = burst (lowered from 5)
    let hasBurst = false;
    for (let i = 0; i < dates.length && !hasBurst; i++) {
      const windowEnd = dates[i] + 60 * 60 * 1000;
      let windowCount = 0;
      for (let j = i; j < dates.length && dates[j] <= windowEnd; j++) {
        windowCount++;
      }
      if (windowCount >= 4) hasBurst = true;
    }

    if (hasBurst) burstRepos++;
  }

  // Non-linear scoring
  let score = 0;
  if (reposAnalyzed > 0 && burstRepos > 0) {
    const ratio = burstRepos / reposAnalyzed;
    if (ratio >= 0.5) score = 1.0;
    else if (burstRepos >= 3) score = 0.85;
    else if (burstRepos >= 2) score = 0.65;
    else score = 0.4;
  }

  const detected = burstRepos > 0;

  return {
    score,
    signal: {
      id: "commit_bursts",
      label: "Rapid commit bursts detected",
      detected,
      detail: detected
        ? `Burst activity (4+ commits/hour) in ${burstRepos} of ${reposAnalyzed} repo(s) — typical of AI iteration`
        : `No unusual commit burst patterns in ${reposAnalyzed} repos`,
    },
  };
}

function scoreDescriptions(repos) {
  let reposWithKeywords = 0;
  const foundKeywords = new Set();

  for (const repo of repos) {
    const text = (repo.description || "").toLowerCase();
    const matched = VIBE_DESCRIPTION_KEYWORDS.filter((kw) => text.includes(kw));
    if (matched.length > 0) {
      reposWithKeywords++;
      matched.forEach((k) => foundKeywords.add(k));
    }
  }

  // Non-linear: any AI mention is a meaningful signal
  let score = 0;
  if (repos.length > 0 && reposWithKeywords > 0) {
    const ratio = reposWithKeywords / repos.length;
    if (ratio >= 0.3) score = 0.9;
    else if (reposWithKeywords >= 2) score = 0.7;
    else score = 0.5;
  }

  const detected = foundKeywords.size > 0;

  return {
    score,
    signal: {
      id: "descriptions",
      label: "AI tool mentions in repo descriptions",
      detected,
      detail: detected
        ? `Found keywords: ${[...foundKeywords].join(", ")}`
        : "No AI tool mentions in repo descriptions",
    },
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function isVibeCommitMessage(msg) {
  if (!msg || msg.length === 0) return true;
  if (msg.length <= 5) return true; // "fix", "wip", "done"

  if (VIBE_COMMIT_PATTERNS.some((pattern) => pattern.test(msg))) return true;

  // Overly long structured messages (LLMs write verbose commits)
  if (msg.length > 200) return true;

  // Short "verb + object" with no issue/PR reference
  const words = msg.split(/\s+/);
  if (
    words.length <= 4 &&
    !/#\d+/.test(msg) &&
    /^(add|fix|update|remove|create|implement|refactor|improve|adjust|modify|change|enhance|clean|optimize|setup|configure)e?d?\s/i.test(msg)
  ) {
    return true;
  }

  return false;
}

function getVibeLabel(pct) {
  // Thresholds aligned with vibedetect.io methodology
  if (pct >= 75) return { text: "Almost Certainly Vibe Coded", emoji: "🤖" };
  if (pct >= 50) return { text: "Probably Vibe Coded", emoji: "🤖" };
  if (pct >= 25) return { text: "Some AI Signals", emoji: "⚡" };
  return { text: "Likely Human-Built", emoji: "🧠" };
}

// Export for content.js (content script shared context)
window.VibeAnalyzer = { analyzeProfile };
