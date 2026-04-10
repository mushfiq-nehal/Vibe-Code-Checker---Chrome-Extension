// popup.js — Settings popup logic

const tokenInput = document.getElementById("tokenInput");
const tokenToggle = document.getElementById("tokenToggle");
const tokenStatus = document.getElementById("tokenStatus");
const saveBtn = document.getElementById("saveBtn");
const clearCacheBtn = document.getElementById("clearCacheBtn");
const toast = document.getElementById("toast");

// ─── Init ─────────────────────────────────────────────────────────────────

chrome.storage.local.get("gh_token", (data) => {
  const token = data.gh_token || "";
  if (token) {
    tokenInput.value = token;
    setTokenStatusSet();
  }
});

// ─── Token visibility toggle ──────────────────────────────────────────────

tokenToggle.addEventListener("click", () => {
  if (tokenInput.type === "password") {
    tokenInput.type = "text";
    tokenToggle.textContent = "Hide";
  } else {
    tokenInput.type = "password";
    tokenToggle.textContent = "Show";
  }
});

// ─── Save token ───────────────────────────────────────────────────────────

saveBtn.addEventListener("click", () => {
  const value = tokenInput.value.trim();

  if (value && !isValidTokenFormat(value)) {
    showToast("⚠ Token format looks wrong — should start with ghp_, gho_, etc.", "error");
    return;
  }

  if (value) {
    chrome.storage.local.set({ gh_token: value }, () => {
      setTokenStatusSet();
      showToast("✓ Token saved");
    });
  } else {
    chrome.storage.local.remove("gh_token", () => {
      setTokenStatusUnset();
      showToast("Token removed");
    });
  }
});

// ─── Clear cache ──────────────────────────────────────────────────────────

clearCacheBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "CLEAR_CACHE" }, () => {
    showToast("✓ Cache cleared");
  });
});

// ─── Helpers ──────────────────────────────────────────────────────────────

function isValidTokenFormat(token) {
  // GitHub tokens start with ghp_, gho_, ghu_, ghs_, ghr_, or github_pat_
  return /^(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)/.test(token);
}

function setTokenStatusSet() {
  tokenStatus.className = "token-status token-status--set";
  tokenStatus.innerHTML = "<span>✓</span> Token set — 5,000 API calls/hour";
}

function setTokenStatusUnset() {
  tokenStatus.className = "token-status token-status--unset";
  tokenStatus.innerHTML = "<span>⚠</span> No token set — limited to 60 API calls/hour";
}

let toastTimer = null;
function showToast(message, type = "success") {
  toast.textContent = message;
  toast.style.background = type === "error" ? "#f85149" : "#388bfd";
  toast.classList.add("toast--show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("toast--show"), 2500);
}
