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
