export interface NoteTableColumn {
  id: string;
  title: string;
  /** Width share as a percentage; columns in a table sum to 100. */
  width: number;
}

export interface NoteTableRow {
  id: string;
  cells: string[];
}

export interface NoteTable {
  columns: NoteTableColumn[];
  rows: NoteTableRow[];
}

export interface NoteEntryLike {
  id: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  table?: NoteTable;
}

export const MIN_TABLE_COLUMNS = 2;
export const MAX_TABLE_COLUMNS = 6;
export const MAX_TABLE_ROWS = 100;
export const MIN_COLUMN_WIDTH_PCT = 14;

const defaultId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `nt_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

const round2 = (value: number) => Math.round(value * 100) / 100;

export function minColumnWidthFor(columnCount: number): number {
  return columnCount <= 1 ? 100 : Math.min(MIN_COLUMN_WIDTH_PCT, Math.floor(80 / columnCount));
}

export function equalColumnWidths(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [100];
  const base = round2(100 / count);
  const widths = Array.from({ length: count }, () => base);
  widths[count - 1] = round2(100 - widths.slice(0, -1).reduce((s, w) => s + w, 0));
  return widths;
}

export function normalizeColumnWidths(rawWidths: number[]): number[] {
  const count = rawWidths.length;
  if (count <= 1) return count === 1 ? [100] : [];

  const minW = minColumnWidthFor(count);
  const positive = rawWidths.map(w => (Number.isFinite(w) && w > 0 ? w : 100 / count));
  const total = positive.reduce((s, w) => s + w, 0);
  if (total <= 0) return equalColumnWidths(count);

  const scaled = positive.map(w => (w / total) * 100);
  const locked = new Set<number>();
  let remainingPct = 100;
  while (true) {
    let addedLock = false;
    const unlockedSum = scaled.reduce((s, w, i) => (locked.has(i) ? s : s + w), 0);
    for (let i = 0; i < count; i++) {
      if (locked.has(i)) continue;
      const candidate = unlockedSum > 0 ? (scaled[i] / unlockedSum) * remainingPct : remainingPct / (count - locked.size);
      if (candidate < minW) {
        locked.add(i);
        remainingPct -= minW;
        addedLock = true;
      }
    }
    if (!addedLock) break;
  }

  const unlockedSum = scaled.reduce((s, w, i) => (locked.has(i) ? s : s + w), 0);
  const unlockedCount = count - locked.size;
  const result = scaled.map((w, i) =>
    locked.has(i)
      ? minW
      : unlockedSum > 0
        ? round2((w / unlockedSum) * remainingPct)
        : round2(remainingPct / unlockedCount)
  );

  const residual = round2(100 - result.reduce((s, w) => s + w, 0));
  if (residual !== 0) {
    let targetIdx = count - 1;
    for (let i = count - 1; i >= 0; i--) {
      if (!locked.has(i)) { targetIdx = i; break; }
    }
    result[targetIdx] = round2(result[targetIdx] + residual);
  }
  return result;
}

export function normalizeNoteTable(table: NoteTable, makeId: () => string = defaultId): NoteTable {
  const rawCols = Array.isArray(table.columns) ? table.columns.slice(0, MAX_TABLE_COLUMNS) : [];
  const safeCols: NoteTableColumn[] = rawCols.length >= 1
    ? rawCols.map(c => ({
        id: typeof c.id === "string" && c.id.trim() ? c.id : makeId(),
        title: typeof c.title === "string" ? c.title : "",
        width: typeof c.width === "number" ? c.width : 100 / Math.max(1, rawCols.length),
      }))
    : [{ id: makeId(), title: "", width: 50 }, { id: makeId(), title: "", width: 50 }];

  const widths = normalizeColumnWidths(safeCols.map(c => c.width));
  const columns = safeCols.map((col, i) => ({ ...col, width: widths[i] }));
  const rawRows = Array.isArray(table.rows) ? table.rows.slice(0, MAX_TABLE_ROWS) : [];
  const rows: NoteTableRow[] = rawRows.length >= 1
    ? rawRows.map(r => ({
        id: typeof r.id === "string" && r.id.trim() ? r.id : makeId(),
        cells: columns.map((_, colIdx) => (typeof r.cells?.[colIdx] === "string" ? r.cells[colIdx] : "")),
      }))
    : [{ id: makeId(), cells: columns.map(() => "") }];

  return { columns, rows };
}

export function resizeAdjacentColumns(columns: NoteTableColumn[], dividerIndex: number, deltaPct: number): NoteTableColumn[] {
  if (dividerIndex < 0 || dividerIndex >= columns.length - 1 || !Number.isFinite(deltaPct) || deltaPct === 0) return columns;
  const minW = minColumnWidthFor(columns.length);
  const left = columns[dividerIndex];
  const right = columns[dividerIndex + 1];
  const pairTotal = left.width + right.width;
  const nextLeft = round2(Math.min(Math.max(minW, pairTotal - minW), Math.max(minW, left.width + deltaPct)));
  const nextRight = round2(pairTotal - nextLeft);
  if (nextLeft === left.width && nextRight === right.width) return columns;
  return columns.map((col, idx) =>
    idx === dividerIndex ? { ...col, width: nextLeft } : idx === dividerIndex + 1 ? { ...col, width: nextRight } : col
  );
}

export function serializeNoteTableToBody(table: NoteTable): string {
  const rowBlocks: string[] = [];
  for (const row of table.rows) {
    const cellBlocks: string[] = [];
    for (let i = 0; i < table.columns.length; i++) {
      const cell = (row.cells[i] || "").trim();
      if (!cell) continue;
      const heading = (table.columns[i]?.title || "").trim();
      cellBlocks.push(heading ? (cell.includes("\n") ? `${heading}\n${cell}` : `${heading}: ${cell}`) : cell);
    }
    if (cellBlocks.length > 0) rowBlocks.push(cellBlocks.join("\n\n"));
  }
  return rowBlocks.length > 0 ? rowBlocks.join("\n\n") : table.columns.map(c => c.title.trim()).filter(Boolean).join(" | ");
}

export function hasNoteEntryContent(entry: NoteEntryLike): boolean {
  if (entry.body?.trim()) return true;
  if (!entry.table) return false;
  return (
    entry.table.columns.some(c => c.title.trim().length > 0) ||
    entry.table.rows.some(r => r.cells.some(cell => cell.trim().length > 0))
  );
}

export function hasUnevenColumnWidths(columns: NoteTableColumn[]): boolean {
  if (columns.length < 2) return false;
  const ideal = 100 / columns.length;
  return columns.some(col => Math.abs(col.width - ideal) > 0.6);
}

export function createSplitTable(initialLeftBody = "", makeId: () => string = defaultId): NoteTable {
  const widths = equalColumnWidths(2);
  return {
    columns: [{ id: makeId(), title: "", width: widths[0] }, { id: makeId(), title: "", width: widths[1] }],
    rows: [{ id: makeId(), cells: [initialLeftBody, ""] }],
  };
}

export function createSplitTableEntry(initialLeftBody = "", makeId: () => string = defaultId, now = new Date().toISOString()): NoteEntryLike {
  const table = createSplitTable(initialLeftBody, makeId);
  return { id: makeId(), body: serializeNoteTableToBody(table), createdAt: now, updatedAt: now, table };
}

export function convertEntryToSplitTable<T extends NoteEntryLike>(entry: T, makeId: () => string = defaultId, now = new Date().toISOString()): T {
  if (entry.table) return entry;
  const table = createSplitTable(entry.body || "", makeId);
  return { ...entry, body: serializeNoteTableToBody(table), updatedAt: now, table };
}

export function flattenSplitTableEntry<T extends NoteEntryLike>(entry: T, now = new Date().toISOString()): T {
  if (!entry.table) return entry;
  const next = { ...entry, body: serializeNoteTableToBody(entry.table), updatedAt: now };
  delete next.table;
  return next;
}

export function addTableColumn(table: NoteTable, makeId: () => string = defaultId): NoteTable {
  if (table.columns.length >= MAX_TABLE_COLUMNS) return table;
  const nextCount = table.columns.length + 1;
  const newWidth = round2(100 / nextCount);
  const scale = (100 - newWidth) / 100;
  const widths = normalizeColumnWidths([...table.columns.map(c => c.width * scale), newWidth]);
  return {
    columns: [
      ...table.columns.map((col, idx) => ({ ...col, width: widths[idx] })),
      { id: makeId(), title: "", width: widths[nextCount - 1] },
    ],
    rows: table.rows.map(row => ({ ...row, cells: [...row.cells, ""] })),
  };
}

export function removeTableColumnFromEntry<T extends NoteEntryLike>(entry: T, columnIndex: number, now = new Date().toISOString()): T {
  if (!entry.table || columnIndex < 0 || columnIndex >= entry.table.columns.length) return entry;
  const remainingCols = entry.table.columns.filter((_, i) => i !== columnIndex);
  const remainingRows = entry.table.rows.map(row => ({ ...row, cells: row.cells.filter((_, i) => i !== columnIndex) }));

  if (remainingCols.length < MIN_TABLE_COLUMNS) {
    const collapsed: NoteTable = { columns: remainingCols.map(c => ({ ...c, width: 100 })), rows: remainingRows };
    const next = { ...entry, body: serializeNoteTableToBody(collapsed), updatedAt: now };
    delete next.table;
    return next;
  }

  const widths = normalizeColumnWidths(remainingCols.map(c => c.width));
  const table: NoteTable = { columns: remainingCols.map((col, i) => ({ ...col, width: widths[i] })), rows: remainingRows };
  return { ...entry, table, body: serializeNoteTableToBody(table), updatedAt: now };
}

export function addTableRow(table: NoteTable, makeId: () => string = defaultId): NoteTable {
  if (table.rows.length >= MAX_TABLE_ROWS) return table;
  return { ...table, rows: [...table.rows, { id: makeId(), cells: table.columns.map(() => "") }] };
}

export function removeTableRow(table: NoteTable, rowIndex: number): NoteTable {
  if (table.rows.length <= 1 || rowIndex < 0 || rowIndex >= table.rows.length) return table;
  return { ...table, rows: table.rows.filter((_, i) => i !== rowIndex) };
}

export function updateTableCell(table: NoteTable, rowIndex: number, colIndex: number, value: string): NoteTable {
  return {
    ...table,
    rows: table.rows.map((row, rIdx) =>
      rIdx === rowIndex ? { ...row, cells: row.cells.map((cell, cIdx) => (cIdx === colIndex ? value : cell)) } : row
    ),
  };
}

export function updateTableColumnTitle(table: NoteTable, colIndex: number, title: string): NoteTable {
  return {
    ...table,
    columns: table.columns.map((col, cIdx) => (cIdx === colIndex ? { ...col, title } : col)),
  };
}

export function equalizeTableColumns(table: NoteTable): NoteTable {
  const widths = equalColumnWidths(table.columns.length);
  return { ...table, columns: table.columns.map((col, i) => ({ ...col, width: widths[i] })) };
}

export function updateEntryTable<T extends NoteEntryLike>(entry: T, table: NoteTable, now = new Date().toISOString()): T {
  return { ...entry, table, body: serializeNoteTableToBody(table), updatedAt: now };
}

export function prepareNoteEntriesForSave<T extends NoteEntryLike>(entries: T[]): T[] {
  return entries
    .map(entry => {
      if (!entry.table) return entry;
      const table = normalizeNoteTable(entry.table);
      return { ...entry, table, body: serializeNoteTableToBody(table) };
    })
    .filter(hasNoteEntryContent);
}
