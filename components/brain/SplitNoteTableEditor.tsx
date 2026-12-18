"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { NoteEntry, NoteTable } from "@/lib/brain-model";
import { formatStamp } from "@/lib/brain-format";
import {
  MAX_TABLE_COLUMNS,
  MAX_TABLE_ROWS,
  addTableColumn,
  addTableRow,
  equalizeTableColumns,
  flattenSplitTableEntry,
  hasUnevenColumnWidths,
  normalizeNoteTable,
  removeTableColumnFromEntry,
  removeTableRow,
  updateEntryTable,
  updateTableCell,
  updateTableColumnTitle,
} from "@/lib/note-entries";
import { SplitColumnDividers, SplitRowResizeHandle } from "./SplitTableDividers";

interface SplitNoteTableEditorProps {
  entry: NoteEntry;
  focusTarget?: { row: number; col: number } | null;
  onFocusHandled?: () => void;
  onChange: (nextEntry: NoteEntry) => void;
  onDelete: () => void;
}

const DEFAULT_ROW_MIN_HEIGHT = 104;
const MIN_ROW_HEIGHT = 64;
const MAX_ROW_HEIGHT = 640;

export function SplitNoteTableEditor({
  entry,
  focusTarget,
  onFocusHandled,
  onChange,
  onDelete,
}: SplitNoteTableEditorProps) {
  const table: NoteTable = normalizeNoteTable(entry.table || { columns: [], rows: [] });
  const tableRef = useRef<HTMLDivElement>(null);
  const cellRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const rowDragRef = useRef<{ rowId: string; startY: number; startHeight: number } | null>(null);
  const localFocusRef = useRef<{ row: number; col: number } | null>(null);

  const [activeDivider, setActiveDivider] = useState<number | null>(null);
  const [activeRowId, setActiveRowId] = useState<string | null>(null);
  const [rowMinHeights, setRowMinHeights] = useState<Record<string, number>>({});

  useEffect(() => {
    const target = focusTarget || localFocusRef.current;
    if (!target) return;
    const el = cellRefs.current[`${target.row}:${target.col}`];
    if (el) {
      el.focus();
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      localFocusRef.current = null;
      if (focusTarget) onFocusHandled?.();
    }
  }, [focusTarget, onFocusHandled, table.columns.length, table.rows.length]);

  useEffect(() => {
    return () => {
      if (rowDragRef.current) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    };
  }, []);

  const commitTable = (nextTable: NoteTable) => onChange(updateEntryTable(entry, nextTable));

  const startRowDrag = (rowId: string) => (e: PointerEvent<HTMLDivElement>) => {
    const startHeight = Math.round(rowRefs.current[rowId]?.getBoundingClientRect().height || rowMinHeights[rowId] || DEFAULT_ROW_MIN_HEIGHT);
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    rowDragRef.current = { rowId, startY: e.clientY, startHeight };
    setActiveRowId(rowId);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
  };

  const moveRowDrag = (e: PointerEvent<HTMLDivElement>) => {
    const drag = rowDragRef.current;
    if (!drag) return;
    const nextHeight = Math.min(MAX_ROW_HEIGHT, Math.max(MIN_ROW_HEIGHT, Math.round(drag.startHeight + (e.clientY - drag.startY))));
    setRowMinHeights(prev => (prev[drag.rowId] === nextHeight ? prev : { ...prev, [drag.rowId]: nextHeight }));
  };

  const endRowDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!rowDragRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    rowDragRef.current = null;
    setActiveRowId(null);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  const gridTemplateColumns = table.columns.map(col => `${col.width}fr`).join(" ");
  const uneven = hasUnevenColumnWidths(table.columns);

  return (
    <div className="rounded-lg border border-brand-border bg-brand-muted overflow-hidden" data-testid="split-note-table">
      <div className="flex flex-wrap items-center gap-1.5 px-3 py-1.5 border-b border-brand-border bg-[#14171D]">
        <span className="text-[10px] font-mono text-[#E8A838]">◫ Split</span>
        <span className="text-[10px] font-mono text-gray-500">{formatStamp(entry.createdAt)}</span>
        {entry.updatedAt && entry.updatedAt !== entry.createdAt && (
          <span className="hidden sm:inline text-[10px] font-mono text-gray-600">· edited {formatStamp(entry.updatedAt)}</span>
        )}
        <div className="flex items-center gap-1 ml-auto">
          <button
            type="button"
            disabled={table.columns.length >= MAX_TABLE_COLUMNS}
            onClick={() => {
              localFocusRef.current = { row: 0, col: table.columns.length };
              commitTable(addTableColumn(table));
            }}
            className="px-1.5 py-0.5 rounded text-[10px] font-mono text-gray-400 hover:text-white hover:bg-white/5 transition disabled:opacity-35"
            title="Add another side-by-side column"
          >+ Col</button>
          <button
            type="button"
            disabled={table.rows.length >= MAX_TABLE_ROWS}
            onClick={() => {
              localFocusRef.current = { row: table.rows.length, col: 0 };
              commitTable(addTableRow(table));
            }}
            className="px-1.5 py-0.5 rounded text-[10px] font-mono text-gray-400 hover:text-white hover:bg-white/5 transition disabled:opacity-35"
            title="Add another row"
          >+ Row</button>
          {uneven && (
            <button
              type="button"
              onClick={() => commitTable(equalizeTableColumns(table))}
              className="px-1.5 py-0.5 rounded text-[10px] font-mono text-[#E8A838]/85 hover:text-[#E8A838] hover:bg-[#E8A83815] transition"
              title="Reset all columns to equal width"
            >Equal</button>
          )}
          <button
            type="button"
            onClick={() => onChange(flattenSplitTableEntry(entry))}
            className="px-1.5 py-0.5 rounded text-[10px] font-mono text-gray-500 hover:text-gray-200 hover:bg-white/5 transition"
            title="Merge all columns back into a single note"
          >Merge</button>
          <button
            type="button"
            onClick={onDelete}
            aria-label="Delete entry"
            title="Delete entry"
            className="text-[11px] font-mono text-gray-500 hover:text-red-400 transition px-1"
          >×</button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <div
          ref={tableRef}
          className="relative"
          style={{ minWidth: table.columns.length > 2 ? `${table.columns.length * 170}px` : undefined }}
        >
          <div className="grid border-b border-brand-border bg-[#12151B]" style={{ gridTemplateColumns }}>
            {table.columns.map((col, colIdx) => {
              const showPct = activeDivider === colIdx || activeDivider === colIdx - 1;
              return (
                <div key={col.id} className="min-w-0 flex items-center gap-1 px-3 py-1.5">
                  <input
                    type="text"
                    value={col.title}
                    onChange={e => commitTable(updateTableColumnTitle(table, colIdx, e.target.value))}
                    placeholder={`Column ${colIdx + 1}`}
                    aria-label={`Column ${colIdx + 1} title`}
                    className="w-full min-w-0 bg-transparent text-[11px] font-mono text-gray-300 placeholder:text-gray-600 outline-none focus:text-white"
                  />
                  {showPct && (
                    <span className="shrink-0 text-[10px] font-mono text-[#E8A838] tabular-nums">
                      {Math.round(col.width)}%
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => onChange(removeTableColumnFromEntry(entry, colIdx))}
                    aria-label={`Remove column ${colIdx + 1}`}
                    title={table.columns.length > 2 ? "Remove column" : "Remove column & switch to single note"}
                    className="shrink-0 text-[11px] font-mono text-gray-600 hover:text-red-400 transition px-0.5"
                  >×</button>
                </div>
              );
            })}
          </div>

          {table.rows.map((row, rowIdx) => (
            <div
              key={row.id}
              ref={el => { rowRefs.current[row.id] = el; }}
              className="relative group/row grid border-b border-brand-border/80 last:border-b-0"
              style={{ gridTemplateColumns }}
            >
              {table.columns.map((col, colIdx) => {
                const cellValue = row.cells[colIdx] ?? "";
                const label = col.title.trim()
                  ? `${col.title.trim()} (row ${rowIdx + 1})`
                  : `Column ${colIdx + 1}, row ${rowIdx + 1}`;
                return (
                  <div key={col.id} className="min-w-0 grid" style={{ minHeight: rowMinHeights[row.id] ?? DEFAULT_ROW_MIN_HEIGHT }}>
                    <div
                      aria-hidden="true"
                      className="[grid-area:1/1] invisible whitespace-pre-wrap break-words px-3 py-2 text-sm leading-relaxed max-h-[420px] overflow-hidden pointer-events-none"
                    >
                      {`${cellValue}\n`}
                    </div>
                    <textarea
                      ref={el => { cellRefs.current[`${rowIdx}:${colIdx}`] = el; }}
                      value={cellValue}
                      onChange={e => commitTable(updateTableCell(table, rowIdx, colIdx, e.target.value))}
                      placeholder={col.title.trim() ? `${col.title.trim()}…` : `Note ${colIdx + 1}…`}
                      aria-label={label}
                      className="[grid-area:1/1] w-full h-full min-h-0 px-3 py-2 bg-transparent text-sm text-gray-300 outline-none resize-none leading-relaxed placeholder:text-gray-600 focus:bg-white/[0.02] transition-colors overflow-y-auto"
                    />
                  </div>
                );
              })}
              {table.rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => commitTable(removeTableRow(table, rowIdx))}
                  aria-label={`Delete row ${rowIdx + 1}`}
                  title="Delete row"
                  className="absolute top-1 right-1 z-20 px-1 rounded bg-[#14171D]/90 text-[10px] font-mono text-gray-500 hover:text-red-400 opacity-75 sm:opacity-0 sm:group-hover/row:opacity-100 focus:opacity-100 transition"
                >×</button>
              )}
              <SplitRowResizeHandle
                rowIndex={rowIdx}
                active={activeRowId === row.id}
                onStartDrag={startRowDrag(row.id)}
                onMoveDrag={moveRowDrag}
                onEndDrag={endRowDrag}
              />
            </div>
          ))}

          <SplitColumnDividers
            columns={table.columns}
            tableRef={tableRef}
            activeDivider={activeDivider}
            onActiveDividerChange={setActiveDivider}
            onResizeColumns={nextCols => commitTable({ ...table, columns: nextCols })}
            onEqualize={() => commitTable(equalizeTableColumns(table))}
          />
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-brand-border bg-[#14171D]/70">
        <button
          type="button"
          disabled={table.rows.length >= MAX_TABLE_ROWS}
          onClick={() => {
            localFocusRef.current = { row: table.rows.length, col: 0 };
            commitTable(addTableRow(table));
          }}
          className="text-[10px] font-mono text-gray-500 hover:text-gray-200 transition disabled:opacity-35"
        >+ Add row</button>
        <span className="hidden sm:inline text-[10px] font-mono text-gray-600">
          Drag divider to resize · double-click to equalize
        </span>
      </div>
    </div>
  );
}
