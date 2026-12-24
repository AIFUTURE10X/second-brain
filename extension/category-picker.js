// Categories for the capture popup and the after-save prompt. createPicker is
// the popup's list of existing categories plus "New category…" for typing one
// that doesn't exist yet (the API creates it).
// Classic script — sets globalThis.SecondBrainCategories.
(() => {
  // Option values are prefixed so no category name can collide with these.
  const NEW_VALUE = "new";
  const NAME_PREFIX = "name:";
  const CACHE_KEY = "categoryCache";

  // Flat API rows (already in display order) → parents, each followed by its
  // subcategories. A row whose parent is missing is shown at the top level.
  function orderCategories(rows) {
    const valid = (Array.isArray(rows) ? rows : []).filter(row => row && typeof row.name === "string" && row.name.trim());
    const ids = new Set(valid.map(row => row.id));
    const isChild = row => Boolean(row.parentId) && row.parentId !== row.id && ids.has(row.parentId);
    const ordered = [];
    const seen = new Set();
    const visit = (row, depth) => {
      if (seen.has(row)) return;
      seen.add(row);
      ordered.push({ name: row.name, depth });
      valid.filter(child => isChild(child) && child.parentId === row.id).forEach(child => visit(child, depth + 1));
    };
    valid.filter(row => !isChild(row)).forEach(row => visit(row, 0));
    valid.forEach(row => visit(row, 0)); // parent loops: never drop a category
    return ordered;
  }

  async function fetchCategories({ host, key }) {
    const res = await fetch(`${host}/api/categories`, { headers: { "x-api-key": key } });
    if (!res.ok) throw new Error(`Categories request failed (${res.status})`);
    const rows = await res.json();
    if (!Array.isArray(rows)) throw new Error("Unexpected categories response");
    return rows.map(({ id, name, parentId }) => ({ id, name, parentId }));
  }

  // Calls onRows with the last known list at once, then with the live one.
  // Resolves to "" or, when the live list can't be had, a message to show.
  async function loadCategories(config, onRows) {
    const { [CACHE_KEY]: cache } = await chrome.storage.local.get([CACHE_KEY]);
    const cached = cache?.host === config.host ? cache.rows : [];
    onRows(cached);
    try {
      const rows = await fetchCategories(config);
      onRows(rows);
      await chrome.storage.local.set({ [CACHE_KEY]: { host: config.host, rows } });
      return "";
    } catch {
      return cached.length
        ? "Couldn't refresh the list, so it may be out of date."
        : "Couldn't load your categories. You can still type one.";
    }
  }

  function createPicker({ select, input, hint }) {
    let loadId = 0;

    function addOption(value, label) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = label;
      select.append(option);
    }

    // Rebuilds the list without losing what the user has already chosen.
    function render(rows) {
      const chosen = select.value;
      select.replaceChildren();
      addOption("", "No category");
      for (const { name, depth } of orderCategories(rows)) {
        addOption(NAME_PREFIX + name, "\u00a0\u00a0\u00a0".repeat(depth) + name);
      }
      addOption(NEW_VALUE, "+ New category…");
      select.value = chosen;
      if (select.selectedIndex === -1) select.value = "";
    }

    function syncInput() {
      input.hidden = select.value !== NEW_VALUE;
    }

    select.addEventListener("change", () => {
      syncInput();
      if (!input.hidden) input.focus();
    });
    render([]);
    syncInput();

    return {
      // "New category…" is chosen but not named yet.
      needsName: () => select.value === NEW_VALUE && !input.value.trim(),
      value() {
        if (select.value === NEW_VALUE) return input.value.trim();
        return select.value.startsWith(NAME_PREFIX) ? select.value.slice(NAME_PREFIX.length) : "";
      },
      // The last known list shows at once; the live one replaces it on arrival.
      async load(config) {
        const id = ++loadId;
        hint.hidden = true;
        const problem = await loadCategories(config, rows => {
          if (id !== loadId) return;
          render(rows);
          syncInput();
        });
        if (id !== loadId || !problem) return;
        hint.textContent = problem;
        hint.hidden = false;
      },
    };
  }

  globalThis.SecondBrainCategories = { orderCategories, loadCategories, createPicker };
})();
