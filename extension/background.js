// MV3 background service worker — right-click capture (roadmap 2.6).
// Context menu entries post straight to /api/save with the host + key the
// user configured in the popup; success/failure is flagged on the action
// badge (no notification permission needed).

importScripts("pdf-capture.js"); // globalThis.SecondBrainPdf

const DEFAULT_HOST = "https://second-brain-bice-two.vercel.app";
const GENERIC_VERCEL_HOSTS = new Set(["https://vercel.app", "https://www.vercel.app"]);

function resolveConfiguredHost(rawHost) {
  try {
    const url = new URL(String(rawHost || "").trim());
    const origin = url.origin;
    if ((url.protocol === "https:" || url.protocol === "http:") && !GENERIC_VERCEL_HOSTS.has(origin)) {
      return origin;
    }
  } catch {}
  return DEFAULT_HOST;
}

async function migrateStoredHost() {
  const { host } = await chrome.storage.local.get(["host"]);
  const resolvedHost = resolveConfiguredHost(host);
  if (resolvedHost !== host) await chrome.storage.local.set({ host: resolvedHost });
}

const MENU_ITEMS = [
  { id: "save-page", title: "Save page to Brain", contexts: ["page"] },
  { id: "save-link", title: "Save link to Brain", contexts: ["link"] },
  { id: "save-selection", title: "Save selection to Brain", contexts: ["selection"] },
  // The business-idea tag sends the card on to the AI OS (lib/business-idea.mjs).
  { id: "save-page-idea", title: "Save page as business idea", contexts: ["page"] },
  { id: "save-link-idea", title: "Save link as business idea", contexts: ["link"] },
];
const BUSINESS_IDEA_TAG = "business-idea";

chrome.runtime.onInstalled.addListener(() => {
  migrateStoredHost();
  // removeAll first: onInstalled also fires on extension reload/update, and
  // re-creating an existing menu id would error.
  chrome.contextMenus.removeAll(() => {
    for (const item of MENU_ITEMS) {
      chrome.contextMenus.create(item);
    }
  });
});

function flashBadge(text, color) {
  chrome.action.setBadgeBackgroundColor({ color });
  chrome.action.setBadgeText({ text });
  setTimeout(() => chrome.action.setBadgeText({ text: "" }), 3000);
}

// Stored host + key (repairing a stale host on the way), or null with a
// "set" badge until the popup has been set up.
async function loadConfig() {
  let { host, key } = await chrome.storage.local.get(["host", "key"]);
  const resolvedHost = resolveConfiguredHost(host);
  if (resolvedHost !== host) {
    host = resolvedHost;
    await chrome.storage.local.set({ host });
  }
  if (!host || !key) {
    flashBadge("set", "#EB5757"); // popup setup needed
    return null;
  }
  return { host: host.replace(/\/$/, ""), key };
}

async function saveToBrain(payload, config) {
  config = config || await loadConfig();
  if (!config) return;
  try {
    const res = await fetch(`${config.host}/api/save`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.key,
      },
      body: JSON.stringify(payload),
    });
    flashBadge(res.ok ? "✓" : "!", res.ok ? "#6FCF97" : "#EB5757");
    // The save is already done here, so nothing below can affect it.
    // Annotations are skipped: they usually land on a card that is already filed.
    if (res.ok && !payload.annotate) await offerCategory(await res.json().catch(() => null));
  } catch {
    flashBadge("!", "#EB5757");
  }
}

// After a quick save, open a small prompt under the toolbar icon to file the
// new card. It is optional: where Chrome can't open it (before version 127, or
// with no focused window) the save simply finishes as it always did.
async function offerCategory(card) {
  if (!card?.id) return;
  let tabId;
  try {
    // The tab in front now, which may not be the one that was saved.
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    tabId = tab?.id;
    if (!tabId) return;
    const params = new URLSearchParams({ id: card.id, title: card.title || "" });
    await chrome.action.setPopup({ tabId, popup: `after-save.html?${params}` });
    await chrome.action.openPopup({ windowId: tab.windowId });
  } catch {
  } finally {
    // Clicking the icon must always open the normal capture popup.
    if (tabId) await chrome.action.setPopup({ tabId, popup: "popup.html" }).catch(() => {});
  }
}

// Runs here rather than in the prompt, so closing the prompt can't cancel it.
async function setCategory({ id, category }) {
  try {
    const config = await loadConfig();
    if (!config) return false;
    const res = await fetch(`${config.host}/api/items`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "x-api-key": config.key },
      body: JSON.stringify({ id, category }),
    });
    if (!res.ok) throw new Error(`Category update failed (${res.status})`);
    return true;
  } catch {
    flashBadge("!", "#EB5757");
    return false;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== "set-category") return false;
  setCategory(message).then(sendResponse);
  return true; // answered asynchronously
});

// On a PDF tab the file itself is uploaded too, so the card keeps the
// document even if the link dies (and local files become shareable).
// `extra` carries optional fields such as the business-idea tag.
async function savePage(tab, extra = {}) {
  if (!(await SecondBrainPdf.tabIsPdf(tab))) {
    saveToBrain({ type: "link", url: tab.url, title: tab.title || "", ...extra });
    return;
  }
  const config = await loadConfig();
  if (!config) return;
  chrome.action.setBadgeBackgroundColor({ color: "#E8A838" });
  chrome.action.setBadgeText({ text: "…" }); // uploading
  try {
    const blob = await SecondBrainPdf.readTabPdf(tab);
    const attachment = await SecondBrainPdf.uploadPdf(blob, SecondBrainPdf.pdfFileName(tab.url, tab.title), config);
    const local = SecondBrainPdf.isLocalFileUrl(tab.url);
    await saveToBrain({
      type: local ? "note" : "link",
      url: local ? "" : tab.url,
      title: tab.title || "",
      attachments: [attachment],
      ...extra,
    }, config);
  } catch {
    flashBadge("pdf", "#EB5757"); // PDF not saved — the popup shows why
  }
}

// Keyboard shortcuts (roadmap 3.1) — see manifest "commands".
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (!tab?.id) {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  }
  if (!tab?.url) return;

  if (command === "save-page") {
    savePage(tab);
    return;
  }

  if (command === "annotate-selection") {
    let selection = "";
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => window.getSelection()?.toString() || "",
      });
      selection = result?.result || "";
    } catch {}
    if (!selection.trim()) {
      flashBadge("sel", "#EB5757"); // nothing highlighted
      return;
    }
    // annotate: true appends to the existing card for this URL; the server
    // falls back to creating a new card when none exists.
    saveToBrain({ url: tab.url, text: selection, title: tab.title || "", annotate: true });
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const pageUrl = tab?.url || info.pageUrl || "";
  const pageTitle = tab?.title || "";

  if (info.menuItemId === "save-link" && info.linkUrl) {
    saveToBrain({
      type: "link",
      url: info.linkUrl,
      // Chrome exposes the anchor text as selectionText for link clicks in
      // some cases; fall back to letting the server enrich the title.
      title: info.selectionText || "",
    });
    return;
  }

  if (info.menuItemId === "save-link-idea" && info.linkUrl) {
    saveToBrain({ type: "link", url: info.linkUrl, title: info.selectionText || "", tags: [BUSINESS_IDEA_TAG] });
    return;
  }

  if (info.menuItemId === "save-page-idea" && pageUrl) {
    // Same path as "Save page", so a PDF tab (even a local file) keeps its document,
    // which the AI OS then reads.
    const idea = { tags: [BUSINESS_IDEA_TAG] };
    if (tab?.id) savePage({ ...tab, url: pageUrl, title: pageTitle }, idea);
    else saveToBrain({ type: "link", url: pageUrl, title: pageTitle, ...idea });
    return;
  }

  if (info.menuItemId === "save-selection" && info.selectionText) {
    saveToBrain({
      type: "clip",
      title: pageTitle,
      content: info.selectionText,
      url: pageUrl,
    });
    return;
  }

  if (info.menuItemId === "save-page" && pageUrl) {
    if (tab?.id) {
      savePage({ ...tab, url: pageUrl, title: pageTitle });
    } else {
      saveToBrain({ type: "link", url: pageUrl, title: pageTitle });
    }
  }
});
