import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const read = path => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const source = await read("extension/category-picker.js");
const popupHtml = await read("extension/popup.html");
const popupSource = await read("extension/popup.js");

// category-picker.js is a classic script that sets globalThis.SecondBrainCategories.
const context = vm.createContext({});
vm.runInContext(source, context);
const order = rows => JSON.parse(JSON.stringify(context.SecondBrainCategories.orderCategories(rows)));

test("subcategories are listed under their parent, in API order", () => {
  assert.deepEqual(order([
    { id: "1", name: "Work", parentId: null },
    { id: "3", name: "Clients", parentId: "1" },
    { id: "2", name: "AI", parentId: null },
    { id: "4", name: "Agents", parentId: "2" },
    { id: "5", name: "Invoices", parentId: "1" },
  ]), [
    { name: "Work", depth: 0 },
    { name: "Clients", depth: 1 },
    { name: "Invoices", depth: 1 },
    { name: "AI", depth: 0 },
    { name: "Agents", depth: 1 },
  ]);
});

test("orphaned, self-parented and looping categories are still offered", () => {
  const names = order([
    { id: "1", name: "Orphan", parentId: "gone" },
    { id: "2", name: "Self", parentId: "2" },
    { id: "3", name: "Loop A", parentId: "4" },
    { id: "4", name: "Loop B", parentId: "3" },
  ]).map(row => row.name).sort();
  assert.deepEqual(names, ["Loop A", "Loop B", "Orphan", "Self"]);
});

test("bad category responses give an empty list", () => {
  assert.deepEqual(order(null), []);
  assert.deepEqual(order({ error: "Unauthorized" }), []);
  assert.deepEqual(order([null, {}, { id: "1", name: " " }]), []);
});

test("the popup loads the picker before popup.js and saves its value", () => {
  assert.ok(popupHtml.indexOf('src="category-picker.js"') > 0);
  assert.ok(popupHtml.indexOf('src="category-picker.js"') < popupHtml.indexOf('src="popup.js"'));
  assert.match(popupHtml, /<select id="categorySelect">/);
  assert.match(popupSource, /const category = categoryPicker\.value\(\);/);
});

const backgroundSource = await read("extension/background.js");
const promptHtml = await read("extension/after-save.html");

// Runs background.js with a stand-in for Chrome and the server.
function startBackground({ openPopup = async () => {}, respond } = {}) {
  const log = { popups: [], opened: [], requests: [], badges: [] };
  let onMenu, onMessage;
  const event = { addListener() {} };
  const tab = { id: 7, windowId: 3, url: "https://example.com/post", title: "A post" };
  const chrome = {
    runtime: { onInstalled: event, onMessage: { addListener: fn => { onMessage = fn; } } },
    contextMenus: { onClicked: { addListener: fn => { onMenu = fn; } } },
    commands: { onCommand: event },
    storage: { local: { get: async () => ({ host: "https://brain.example", key: "test-key" }), set: async () => {} } },
    tabs: { query: async () => [tab] },
    action: {
      setBadgeBackgroundColor() {},
      setBadgeText: ({ text }) => { if (text) log.badges.push(text); },
      setPopup: async ({ tabId, popup }) => { log.popups.push([tabId, popup]); },
      openPopup: async options => { log.opened.push({ ...options, popup: log.popups.at(-1)[1] }); await openPopup(); },
    },
  };
  const fetch = async (url, init) => {
    log.requests.push({ url, method: init.method, body: JSON.parse(init.body) });
    return respond ? respond(url) : Response.json({ id: "card-1", title: "A post & more" }, { status: 201 });
  };
  const sandbox = vm.createContext({
    chrome, fetch, URL, URLSearchParams, setTimeout() {}, importScripts() {},
    SecondBrainPdf: { tabIsPdf: async () => false },
  });
  vm.runInContext(backgroundSource, sandbox);
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  return {
    log,
    save: async payload => { await sandbox.saveToBrain(payload); },
    clickMenu: async info => { onMenu(info, tab); await settle(); },
    send: message => new Promise(resolve => { if (!onMessage(message, {}, resolve)) resolve(undefined); }),
  };
}

test("a right-click save opens the category prompt, then restores the capture popup", async () => {
  const { log, clickMenu } = startBackground();
  await clickMenu({ menuItemId: "save-page" });
  assert.equal(log.opened.length, 1);
  assert.equal(log.opened[0].windowId, 3);
  assert.equal(log.opened[0].popup, "after-save.html?id=card-1&title=A+post+%26+more");
  assert.deepEqual(log.popups.at(-1), [7, "popup.html"]);
});

test("the save still succeeds when Chrome can't open the prompt", async () => {
  const { log, save } = startBackground({ openPopup: async () => { throw new Error("no window"); } });
  await save({ url: "https://example.com" });
  assert.deepEqual(log.badges, ["✓"]);
  assert.deepEqual(log.popups.at(-1), [7, "popup.html"]);
});

test("an unreadable reply to a successful save isn't shown as a failure", async () => {
  const { log, save } = startBackground({ respond: () => new Response("not json", { status: 201 }) });
  await save({ url: "https://example.com" });
  assert.deepEqual(log.badges, ["✓"]);
  assert.equal(log.opened.length, 0);
});

test("failed saves and annotations don't ask for a category", async () => {
  const failed = startBackground({ respond: () => new Response("{}", { status: 500 }) });
  await failed.save({ url: "https://example.com" });
  assert.deepEqual(failed.log.badges, ["!"]);
  assert.equal(failed.log.opened.length, 0);

  const annotated = startBackground();
  await annotated.save({ url: "https://example.com", text: "quote", annotate: true });
  assert.equal(annotated.log.opened.length, 0);
});

test("the chosen category is sent to the saved card, and failures are reported", async () => {
  const good = startBackground();
  assert.equal(await good.send({ type: "set-category", id: "card-1", category: "Recipes" }), true);
  assert.deepEqual(good.log.requests, [
    { url: "https://brain.example/api/items", method: "PUT", body: { id: "card-1", category: "Recipes" } },
  ]);
  const bad = startBackground({ respond: () => new Response("{}", { status: 500 }) });
  assert.equal(await bad.send({ type: "set-category", id: "card-1", category: "Recipes" }), false);
  assert.equal(await bad.send({ type: "other" }), undefined);
});

test("the prompt loads the category code before its own script", () => {
  assert.ok(promptHtml.indexOf('src="category-picker.js"') > 0);
  assert.ok(promptHtml.indexOf('src="category-picker.js"') < promptHtml.indexOf('src="after-save.js"'));
});

test("the AI's category suggestion only fills a blank category", async () => {
  const route = await read("app/api/save/route.ts");
  assert.match(route, /case when \$\{items\.category\} = '' then \$\{nextCategory\} else \$\{items\.category\} end/);
  assert.doesNotMatch(route, /patch\.category = /);
});
