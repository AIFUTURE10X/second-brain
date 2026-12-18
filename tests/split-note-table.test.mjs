import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const here = path.dirname(fileURLToPath(import.meta.url));
const tempDir = path.join(here, ".tmp");
await mkdir(tempDir, { recursive: true });
const tempFiles = [];

async function loadTs(relPath, tag) {
  const source = await readFile(path.join(here, "..", relPath), "utf8");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const outPath = path.join(tempDir, `${tag}-${process.pid}.mjs`);
  tempFiles.push(outPath);
  await writeFile(outPath, transpiled);
  return import(pathToFileURL(outPath).href);
}

const ne = await loadTs("lib/note-entries.ts", "note-entries");
const v = await loadTs("lib/validation.ts", "validation-split");

after(async () => {
  await Promise.all(tempFiles.map(f => rm(f, { force: true })));
});

const sum = nums => Math.round(nums.reduce((a, b) => a + b, 0) * 100) / 100;

test("equalColumnWidths and normalizeColumnWidths always sum to 100 and enforce min width", () => {
  assert.deepEqual(ne.equalColumnWidths(2), [50, 50]);
  assert.equal(sum(ne.equalColumnWidths(3)), 100);
  assert.equal(sum(ne.equalColumnWidths(6)), 100);

  const clamped = ne.normalizeColumnWidths([98, 1, 1]);
  assert.equal(sum(clamped), 100);
  assert.ok(clamped.every(w => w >= ne.minColumnWidthFor(3)), `expected all >= minW, got ${clamped}`);

  const recovered = ne.normalizeColumnWidths([NaN, -5, 0]);
  assert.equal(sum(recovered), 100);
  assert.deepEqual(recovered, ne.equalColumnWidths(3));
});

test("resizeAdjacentColumns trades width only between adjacent columns and clamps safely", () => {
  const cols = [
    { id: "c1", title: "Thai", width: 33.33 },
    { id: "c2", title: "English", width: 33.33 },
    { id: "c3", title: "Notes", width: 33.34 },
  ];

  const shifted = ne.resizeAdjacentColumns(cols, 0, 10);
  assert.equal(shifted[0].width, 43.33);
  assert.equal(shifted[1].width, 23.33);
  assert.equal(shifted[2].width, 33.34);
  assert.equal(sum(shifted.map(c => c.width)), 100);

  const extreme = ne.resizeAdjacentColumns(cols, 0, 80);
  const minW = ne.minColumnWidthFor(3);
  assert.equal(extreme[1].width, minW);
  assert.equal(extreme[0].width, Math.round((66.66 - minW) * 100) / 100);
  assert.equal(extreme[2].width, 33.34);
});

test("addTableColumn scales widths, appends cells, and caps at MAX_TABLE_COLUMNS", () => {
  let idSeq = 0;
  const makeId = () => `id_${++idSeq}`;
  let table = ne.createSplitTable("Thai text", makeId);
  table = ne.updateTableCell(table, 0, 1, "English text");
  table = ne.addTableRow(table, makeId);
  table = ne.addTableColumn(table, makeId);

  assert.equal(table.columns.length, 3);
  assert.equal(sum(table.columns.map(c => c.width)), 100);
  assert.deepEqual(table.rows[0].cells, ["Thai text", "English text", ""]);
  assert.deepEqual(table.rows[1].cells, ["", "", ""]);

  for (let i = 0; i < 10; i++) table = ne.addTableColumn(table, makeId);
  assert.equal(table.columns.length, ne.MAX_TABLE_COLUMNS);
  assert.equal(sum(table.columns.map(c => c.width)), 100);
});

test("convertEntryToSplitTable, removeTableColumnFromEntry, and flattenSplitTableEntry preserve text", () => {
  let idSeq = 0;
  const makeId = () => `id_${++idSeq}`;
  const plain = { id: "e1", body: "Blood tests Thai", createdAt: "2026-12-18T00:00:00.000Z", updatedAt: "2026-12-18T00:00:00.000Z" };

  const split = ne.convertEntryToSplitTable(plain, makeId, "2026-12-18T00:01:00.000Z");
  assert.equal(split.id, "e1");
  assert.equal(split.createdAt, plain.createdAt);
  assert.equal(split.table.columns.length, 2);
  assert.equal(split.table.rows[0].cells[0], "Blood tests Thai");

  let table = ne.updateTableColumnTitle(split.table, 0, "Thai");
  table = ne.updateTableColumnTitle(table, 1, "English");
  table = ne.updateTableCell(table, 0, 1, "Blood tests English");
  table = ne.addTableColumn(table, makeId);
  table = ne.updateTableCell(table, 0, 2, "Price");
  const threeCol = ne.updateEntryTable(split, table, "2026-12-18T00:02:00.000Z");

  assert.match(threeCol.body, /Thai: Blood tests Thai/);
  assert.match(threeCol.body, /English: Blood tests English/);
  assert.match(threeCol.body, /Price/);

  // Removing 1 of 3 columns keeps a 2-column table summing to 100.
  const twoCol = ne.removeTableColumnFromEntry(threeCol, 2, "2026-12-18T00:03:00.000Z");
  assert.equal(twoCol.table.columns.length, 2);
  assert.equal(sum(twoCol.table.columns.map(c => c.width)), 100);
  assert.doesNotMatch(twoCol.body, /Price/);

  // Removing 1 of 2 columns collapses cleanly back into a single plain note keeping column 0.
  const collapsed = ne.removeTableColumnFromEntry(twoCol, 1, "2026-12-18T00:04:00.000Z");
  assert.equal(collapsed.table, undefined);
  assert.match(collapsed.body, /Blood tests Thai/);

  // Flattening a 2-column table keeps both columns' text.
  const merged = ne.flattenSplitTableEntry(twoCol, "2026-12-18T00:05:00.000Z");
  assert.equal(merged.table, undefined);
  assert.match(merged.body, /Blood tests Thai/);
  assert.match(merged.body, /Blood tests English/);
});

test("prepareNoteEntriesForSave drops blank split tables and syncs body + normalized widths", () => {
  const emptySplit = ne.createSplitTableEntry("", () => "x", "2026-12-18T00:00:00.000Z");
  const populated = {
    id: "e2",
    body: "stale",
    createdAt: "2026-12-18T00:00:00.000Z",
    updatedAt: "2026-12-18T00:00:00.000Z",
    table: {
      columns: [
        { id: "c1", title: "Thai", width: 70 },
        { id: "c2", title: "English", width: 70 },
      ],
      rows: [{ id: "r1", cells: ["A", "B"] }],
    },
  };

  const saved = ne.prepareNoteEntriesForSave([emptySplit, populated]);
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].table.columns.map(c => c.width), [50, 50]);
  assert.equal(saved[0].body, "Thai: A\n\nEnglish: B");
});

test("validation accepts valid split-table noteEntries and rejects malformed tables", () => {
  const validTable = {
    columns: [
      { id: "c1", title: "Thai", width: 42 },
      { id: "c2", title: "English", width: 58 },
    ],
    rows: [{ id: "r1", cells: ["สวัสดี", "Hello"] }],
  };

  assert.equal(
    v.itemUpdateSchema.safeParse({
      id: "item-1",
      noteEntries: [{ id: "e1", body: "Thai: สวัสดี\n\nEnglish: Hello", createdAt: "2026-12-18T00:00:00.000Z", updatedAt: "2026-12-18T00:00:00.000Z", table: validTable }],
    }).success,
    true
  );

  // Cell count mismatch
  assert.equal(
    v.itemUpdateSchema.safeParse({
      id: "item-1",
      noteEntries: [{
        id: "e1",
        body: "x",
        createdAt: "2026-12-18T00:00:00.000Z",
        updatedAt: "2026-12-18T00:00:00.000Z",
        table: { ...validTable, rows: [{ id: "r1", cells: ["only-one"] }] },
      }],
    }).success,
    false
  );

  // Zero / negative width
  assert.equal(
    v.itemCreateSchema.safeParse({
      title: "Test",
      noteEntries: [{
        id: "e1",
        body: "x",
        createdAt: "2026-12-18T00:00:00.000Z",
        updatedAt: "2026-12-18T00:00:00.000Z",
        table: { ...validTable, columns: [{ id: "c1", title: "", width: 0 }, { id: "c2", title: "", width: 100 }] },
      }],
    }).success,
    false
  );

  // Extra unknown property on table rejected by .strict()
  assert.equal(
    v.itemUpdateSchema.safeParse({
      id: "item-1",
      noteEntries: [{
        id: "e1",
        body: "x",
        createdAt: "2026-12-18T00:00:00.000Z",
        updatedAt: "2026-12-18T00:00:00.000Z",
        table: { ...validTable, extra: true },
      }],
    }).success,
    false
  );
});

test("split tables are wired across modal, popout page, cards, shared view, and POST /api/items", async () => {
  const [modal, cardPage, cardNotes, sharedPage, itemsRoute] = await Promise.all([
    readFile(path.join(here, "..", "components/brain/ItemFormModal.tsx"), "utf8"),
    readFile(path.join(here, "..", "app/card/[id]/page.tsx"), "utf8"),
    readFile(path.join(here, "..", "components/brain/CardNotes.tsx"), "utf8"),
    readFile(path.join(here, "..", "app/shared/[id]/page.tsx"), "utf8"),
    readFile(path.join(here, "..", "app/api/items/route.ts"), "utf8"),
  ]);

  assert.match(modal, /<NoteEntriesEditor/);
  assert.match(cardPage, /<NoteEntriesEditor/);
  assert.match(cardNotes, /<SplitNoteTableView/);
  assert.match(sharedPage, /<SplitNoteTableView/);
  assert.match(itemsRoute, /noteEntries:\s*Array\.isArray\(body\.noteEntries\)/);
});
