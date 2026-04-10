// content.js — Detects GitHub profile pages and injects the Vibe Score card

(function () {
  "use strict";

  const CARD_ID = "vibe-checker-card";

  // ─── Route Detection ──────────────────────────────────────────────────────

  function getProfileUsername() {
    // Match github.com/username (not github.com/username/repo or special pages)
    const match = window.location.pathname.match(/^\/([^/]+)\/?$/);
    if (!match) return null;

    const excluded = [
      "login", "signup", "logout", "settings", "orgs", "apps",
      "marketplace", "explore", "trending", "topics", "collections",
      "notifications", "issues", "pulls", "search", "404", "500",
      "about", "pricing", "features", "enterprise", "sponsors",
    ];
    const username = match[1];
    if (excluded.includes(username.toLowerCase())) return null;

    // Must have the profile tab structure on the page
    const hasProfileNavigation =
      document.querySelector('[data-tab-item="nav-profile-tab"]') ||
      document.querySelector(".js-profile-editable-area") ||
      document.querySelector("[itemprop='name']") ||
      document.querySelector(".p-name") ||
      document.querySelector(".vcard-username");

    return hasProfileNavigation ? username : null;
  }

  // ─── Card Injection ───────────────────────────────────────────────────────

  function findInsertionPoint() {
    // Try to insert after the profile bio / contact info section
    const candidates = [
      ".js-profile-editable-area",
      ".p-note",
      '[data-bio-text]',
      ".vcard-details",
    ];
    for (const sel of candidates) {
      const el = document.querySelector(sel);
      if (el) return el.closest("div") || el;
    }
    // Fallback: left sidebar
    return (
      document.querySelector(".js-profile-editable-area") ||
      document.querySelector(".Layout-sidebar") ||
      document.querySelector('[data-pjax-container="true"]')
    );
  }

  function injectLoadingCard(username) {
    removeCard();
    const card = buildLoadingCard(username);
    insertCard(card);
  }

  function injectResultCard(result) {
    removeCard();
    const card = buildResultCard(result);
    insertCard(card);
  }

  function injectErrorCard(message) {
    removeCard();
    const card = buildErrorCard(message);
    insertCard(card);
  }

  function insertCard(card) {
    const anchor = findInsertionPoint();
    if (!anchor) {
      document.body.prepend(card);
      return;
    }
    anchor.insertAdjacentElement("afterend", card);
  }

  function removeCard() {
    document.getElementById(CARD_ID)?.remove();
  }

  // ─── Card Builders ────────────────────────────────────────────────────────

  function buildLoadingCard(username) {
    const card = document.createElement("div");
    card.id = CARD_ID;
    card.className = "vibe-card vibe-card--loading";
    card.innerHTML = `
      <div class="vibe-card__header">
        <span class="vibe-icon">🤖</span>
        <span class="vibe-title">Vibe Code Checker</span>
      </div>
      <div class="vibe-loading">
        <div class="vibe-spinner"></div>
        <span>Analyzing ${escapeHtml(username)}'s repos…</span>
      </div>
    `;
    return card;
  }

  function buildResultCard(result) {
    const { username, vibePercent, manualPercent, label, totalRepos, sampledRepos, signals, repoNames } = result;

    const card = document.createElement("div");
    card.id = CARD_ID;
    card.className = "vibe-card";

    const vibeBarWidth = Math.max(2, vibePercent);
    const manualBarWidth = Math.max(2, manualPercent);

    // Signals where "detected" means something BAD is MISSING (inverted logic)
    const INVERTED_SIGNALS = new Set(["quality_combo"]);

    const signalsHtml = signals
      .map((s) => {
        const isInverted = INVERTED_SIGNALS.has(s.id);
        // For inverted: detected (missing) = warning; not detected (present) = good
        const icon = isInverted
          ? (s.detected ? "⚠" : "✓")
          : (s.detected ? "✓" : "○");
        const cls = s.detected ? "vibe-signal--hit" : "vibe-signal--miss";
        const contribWidth = Math.max(2, Math.round((s.contribution / (s.weight || 1)) * 100));
        return `<li class="vibe-signal ${cls}">
          <span class="vibe-signal__icon">${icon}</span>
          <div class="vibe-signal__body">
            <div class="vibe-signal__top">
              <span class="vibe-signal__label">${escapeHtml(s.label)}</span>
              <span class="vibe-signal__weight">${s.contribution || 0}/${s.weight || 0}</span>
            </div>
            <div class="vibe-signal__mbar">
              <div class="vibe-signal__mfill ${cls}" style="width:${contribWidth}%"></div>
            </div>
            <span class="vibe-signal__detail">${escapeHtml(s.detail)}</span>
          </div>
        </li>`;
      })
      .join("");

    // Build repo list pills
    const repoList = (repoNames || [])
      .map((name) => `<span class="vibe-repo-pill">${escapeHtml(name)}</span>`)
      .join("");

    card.innerHTML = `
      <div class="vibe-card__header">
        <span class="vibe-icon">${label.emoji}</span>
        <span class="vibe-title">Vibe Code Checker</span>
        <button class="vibe-close" title="Close">✕</button>
      </div>

      <div class="vibe-verdict">
        <span class="vibe-verdict__label">${escapeHtml(label.text)}</span>
      </div>

      <div class="vibe-bars">
        <div class="vibe-bar-row">
          <span class="vibe-bar-label">🤖 AI-Assisted</span>
          <div class="vibe-bar-track">
            <div class="vibe-bar vibe-bar--vibe" style="width:${vibeBarWidth}%"></div>
          </div>
          <span class="vibe-bar-pct">${vibePercent}%</span>
        </div>
        <div class="vibe-bar-row">
          <span class="vibe-bar-label">🧠 Manual</span>
          <div class="vibe-bar-track">
            <div class="vibe-bar vibe-bar--manual" style="width:${manualBarWidth}%"></div>
          </div>
          <span class="vibe-bar-pct">${manualPercent}%</span>
        </div>
      </div>

      <div class="vibe-section-title">Signals detected <span class="vibe-section-sub">(score / weight)</span></div>
      <ul class="vibe-signals">${signalsHtml}</ul>

      <div class="vibe-section-title">Repos analyzed <span class="vibe-section-sub">(${sampledRepos} most recent of ${totalRepos})</span></div>
      <div class="vibe-repo-list">${repoList}</div>

      <div class="vibe-footer">
        Sorted by most recently pushed · cached 24 h
      </div>
    `;

    card.querySelector(".vibe-close").addEventListener("click", removeCard);
    return card;
  }

  function buildErrorCard(message) {
    const card = document.createElement("div");
    card.id = CARD_ID;
    card.className = "vibe-card vibe-card--error";
    card.innerHTML = `
      <div class="vibe-card__header">
        <span class="vibe-icon">⚠️</span>
        <span class="vibe-title">Vibe Code Checker</span>
        <button class="vibe-close" title="Close">✕</button>
      </div>
      <div class="vibe-error">${escapeHtml(message)}</div>
    `;
    card.querySelector(".vibe-close").addEventListener("click", removeCard);
    return card;
  }

  // ─── Main Flow ────────────────────────────────────────────────────────────

  function runAnalysis(username) {
    injectLoadingCard(username);

    chrome.runtime.sendMessage(
      { type: "ANALYZE_PROFILE", username },
      (response) => {
        if (chrome.runtime.lastError) {
          injectErrorCard("Extension error: " + chrome.runtime.lastError.message);
          return;
        }
        if (!response.success) {
          injectErrorCard(response.error || "Analysis failed.");
          return;
        }

        const result = window.VibeAnalyzer.analyzeProfile(response.data);
        injectResultCard(result);
      }
    );
  }

  // ─── SPA Navigation Handling ──────────────────────────────────────────────

  let lastAnalyzedPath = null;

  function checkAndRun() {
    const username = getProfileUsername();
    if (!username) {
      removeCard();
      lastAnalyzedPath = null;
      return;
    }
    if (window.location.pathname === lastAnalyzedPath) return; // already ran
    lastAnalyzedPath = window.location.pathname;
    runAnalysis(username);
  }

  // GitHub is a SPA — listen for navigation events
  const observer = new MutationObserver(() => checkAndRun());
  observer.observe(document.body, { childList: true, subtree: true });

  // Initial load
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", checkAndRun);
  } else {
    checkAndRun();
  }

  // Also handle popstate (browser back/forward)
  window.addEventListener("popstate", () => {
    lastAnalyzedPath = null;
    checkAndRun();
  });

  // ─── Helpers ──────────────────────────────────────────────────────────────

  function escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }
})();
