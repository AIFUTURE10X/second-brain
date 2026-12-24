// The prompt shown after a right-click or shortcut save (see offerCategory in
// background.js). The card is already saved: picking a category files it, and
// ignoring the prompt leaves it as it is.
const IDLE_CLOSE_MS = 8000;
const DONE_CLOSE_MS = 900;

const params = new URLSearchParams(location.search);
const search = document.getElementById("search");
const list = document.getElementById("list");
const statusEl = document.getElementById("status");
let categories = [];
let busy = false;

document.getElementById("title").textContent = params.get("title") || "";

// Untouched, it gets out of the way by itself.
const idleTimer = setTimeout(() => window.close(), IDLE_CLOSE_MS);
for (const event of ["pointermove", "pointerdown", "wheel", "keydown", "input"]) {
  addEventListener(event, () => clearTimeout(idleTimer), { once: true });
}

function showStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.className = `status ${kind}`;
  statusEl.hidden = !text;
}

function addButton(label, name, className = "") {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = className;
  button.disabled = busy;
  button.addEventListener("click", () => choose(name));
  list.append(button);
}

function render() {
  const typed = search.value.trim();
  const query = typed.toLowerCase();
  list.replaceChildren();
  for (const { name, depth } of categories) {
    if (!name.toLowerCase().includes(query)) continue;
    // Indenting only makes sense while the parents are on show too.
    addButton((query ? "" : "\u00a0\u00a0\u00a0".repeat(depth)) + name, name);
  }
  if (typed && !exactMatch(query)) addButton(`+ Create “${typed}”`, typed, "create");
}

const exactMatch = query => categories.find(({ name }) => name.toLowerCase() === query);

async function choose(name) {
  if (busy) return;
  busy = true;
  render();
  showStatus("Adding…");
  let ok = false;
  try {
    ok = await chrome.runtime.sendMessage({ type: "set-category", id: params.get("id"), category: name });
  } catch {}
  if (ok) {
    showStatus(`Added to ${name}`, "ok");
    setTimeout(() => window.close(), DONE_CLOSE_MS);
    return;
  }
  busy = false;
  render();
  showStatus("Couldn't add the category. The card is still saved.", "err");
}

search.addEventListener("input", render);
search.addEventListener("keydown", event => {
  if (event.key !== "Enter" || event.isComposing) return;
  const typed = search.value.trim();
  if (!typed) return;
  // Enter takes the exact name, else the only match, else creates what was typed.
  const matches = categories.filter(({ name }) => name.toLowerCase().includes(typed.toLowerCase()));
  const match = exactMatch(typed.toLowerCase()) || (matches.length === 1 ? matches[0] : null);
  choose(match ? match.name : typed);
});

(async () => {
  const { host, key } = await chrome.storage.local.get(["host", "key"]);
  const problem = await SecondBrainCategories.loadCategories({ host: (host || "").replace(/\/$/, ""), key }, rows => {
    categories = SecondBrainCategories.orderCategories(rows);
    render();
  });
  if (problem && !busy && statusEl.hidden) showStatus(problem);
})();
