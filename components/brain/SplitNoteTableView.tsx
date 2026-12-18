import type { NoteTable } from "@/lib/brain-model";
import { normalizeNoteTable } from "@/lib/note-entries";
import { LinkifiedText } from "../LinkifiedText";

interface SplitNoteTableViewProps {
  table: NoteTable;
  compact?: boolean;
  size?: "card" | "page";
}

export function SplitNoteTableView({ table, compact = false, size = "card" }: SplitNoteTableViewProps) {
  const normalized = normalizeNoteTable(table);
  const { columns, rows } = normalized;
  const hasHeaders = columns.some(col => col.title.trim().length > 0);
  const nonEmptyRows = rows.filter(row => row.cells.some(cell => cell.trim().length > 0));
  if (!hasHeaders && nonEmptyRows.length === 0) return null;

  const visibleRows = compact ? nonEmptyRows.slice(0, 1) : nonEmptyRows;
  const hiddenRowCount = compact ? Math.max(0, nonEmptyRows.length - 1) : 0;
  const gridTemplateColumns = columns.map(col => `${col.width}fr`).join(" ");
  const textClass = size === "page" ? "text-sm text-gray-300" : "text-[11px] text-gray-300";
  const padClass = size === "page" ? "px-3 py-2" : "px-2 py-1.5";

  return (
    <div className="rounded-md border border-brand-border bg-brand-muted/60 overflow-x-auto">
      <div style={{ minWidth: columns.length > 2 ? `${columns.length * 140}px` : undefined }}>
        {hasHeaders && (
          <div
            className="grid divide-x divide-brand-border border-b border-brand-border bg-[#12151B]"
            style={{ gridTemplateColumns }}
          >
            {columns.map((col, idx) => (
              <div
                key={col.id || idx}
                className={`min-w-0 ${padClass} text-[10px] font-mono text-gray-400 truncate`}
              >
                {col.title.trim() || `Column ${idx + 1}`}
              </div>
            ))}
          </div>
        )}
        {visibleRows.map((row, rowIdx) => (
          <div
            key={row.id || rowIdx}
            className="grid divide-x divide-brand-border border-b border-brand-border/70 last:border-b-0"
            style={{ gridTemplateColumns }}
          >
            {columns.map((col, colIdx) => {
              const cell = row.cells[colIdx] || "";
              return (
                <div key={col.id || colIdx} className={`min-w-0 ${padClass} leading-relaxed`}>
                  {cell.trim() ? (
                    <LinkifiedText
                      text={cell}
                      className={`${textClass} break-words ${compact ? "line-clamp-2" : "whitespace-pre-wrap"}`}
                    />
                  ) : (
                    <span className="text-[10px] font-mono text-gray-700">—</span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {hiddenRowCount > 0 && (
          <div className="px-2 py-1 border-t border-brand-border/60 text-[10px] font-mono text-gray-500">
            +{hiddenRowCount} more {hiddenRowCount === 1 ? "row" : "rows"}
          </div>
        )}
      </div>
    </div>
  );
}
