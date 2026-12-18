"use client";

import { useEffect, useRef, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import type { NoteTableColumn } from "@/lib/brain-model";
import { minColumnWidthFor, resizeAdjacentColumns } from "@/lib/note-entries";

interface SplitColumnDividersProps {
  columns: NoteTableColumn[];
  tableRef: RefObject<HTMLDivElement | null>;
  activeDivider: number | null;
  onActiveDividerChange: (index: number | null) => void;
  onResizeColumns: (nextColumns: NoteTableColumn[]) => void;
  onEqualize: () => void;
}

interface ColDragState {
  dividerIndex: number;
  startX: number;
  tableWidth: number;
  startColumns: NoteTableColumn[];
}

export function SplitColumnDividers({
  columns,
  tableRef,
  activeDivider,
  onActiveDividerChange,
  onResizeColumns,
  onEqualize,
}: SplitColumnDividersProps) {
  const dragRef = useRef<ColDragState | null>(null);

  useEffect(() => {
    return () => {
      if (dragRef.current) {
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }
    };
  }, []);

  const endDrag = () => {
    dragRef.current = null;
    onActiveDividerChange(null);
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  const handlePointerDown = (dividerIndex: number) => (e: PointerEvent<HTMLDivElement>) => {
    const rect = tableRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { dividerIndex, startX: e.clientX, tableWidth: rect.width, startColumns: columns };
    onActiveDividerChange(dividerIndex);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const deltaPct = ((e.clientX - drag.startX) / drag.tableWidth) * 100;
    const nextCols = resizeAdjacentColumns(drag.startColumns, drag.dividerIndex, deltaPct);
    const changed = nextCols.some((col, idx) => col.width !== columns[idx]?.width);
    if (changed) onResizeColumns(nextCols);
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    endDrag();
  };

  const handleKeyDown = (dividerIndex: number) => (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      onResizeColumns(resizeAdjacentColumns(columns, dividerIndex, -step));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onResizeColumns(resizeAdjacentColumns(columns, dividerIndex, step));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onEqualize();
    }
  };

  const totalWidth = columns.reduce((sum, col) => sum + col.width, 0) || 100;
  const minW = minColumnWidthFor(columns.length);
  const positions: number[] = [];
  let runningPct = 0;
  for (let i = 0; i < columns.length - 1; i++) {
    runningPct += (columns[i].width / totalWidth) * 100;
    positions.push(runningPct);
  }

  return (
    <>
      {positions.map((leftPct, dividerIdx) => {
        const isDragging = activeDivider === dividerIdx;
        const pairTotal = columns[dividerIdx].width + columns[dividerIdx + 1].width;
        return (
          <div
            key={`divider-${columns[dividerIdx].id}`}
            role="separator"
            aria-orientation="vertical"
            aria-label={`Resize columns ${dividerIdx + 1} and ${dividerIdx + 2}`}
            aria-valuemin={Math.round(minW)}
            aria-valuemax={Math.round(pairTotal - minW)}
            aria-valuenow={Math.round(columns[dividerIdx].width)}
            tabIndex={0}
            title="Drag to resize columns · double-click to equalize"
            data-testid={`split-divider-${dividerIdx}`}
            onPointerDown={handlePointerDown(dividerIdx)}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onDoubleClick={onEqualize}
            onKeyDown={handleKeyDown(dividerIdx)}
            style={{ left: `${leftPct}%` }}
            className="group/divider absolute inset-y-0 z-10 w-3.5 -translate-x-1/2 cursor-col-resize touch-none select-none flex items-center justify-center focus:outline-none"
          >
            <span
              className={`w-px h-full transition-colors ${
                isDragging
                  ? "bg-[#E8A838]"
                  : "bg-[#2A2E38] group-hover/divider:bg-[#E8A838] group-focus-visible/divider:bg-[#E8A838]"
              }`}
            />
            <span
              className={`absolute w-1.5 h-8 rounded-full border transition-all ${
                isDragging
                  ? "bg-[#E8A838] border-[#F2C94C] shadow-[0_0_10px_rgba(232,168,56,0.55)]"
                  : "bg-[#181B21] border-[#3F4552] group-hover/divider:bg-[#E8A838] group-hover/divider:border-[#F2C94C] group-focus-visible/divider:bg-[#E8A838]"
              }`}
            />
          </div>
        );
      })}
    </>
  );
}

interface RowResizeHandleProps {
  rowIndex: number;
  active: boolean;
  onStartDrag: (e: PointerEvent<HTMLDivElement>) => void;
  onMoveDrag: (e: PointerEvent<HTMLDivElement>) => void;
  onEndDrag: (e: PointerEvent<HTMLDivElement>) => void;
}

export function SplitRowResizeHandle({
  rowIndex,
  active,
  onStartDrag,
  onMoveDrag,
  onEndDrag,
}: RowResizeHandleProps) {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Resize row ${rowIndex + 1} height`}
      title="Drag to adjust row height"
      onPointerDown={onStartDrag}
      onPointerMove={onMoveDrag}
      onPointerUp={onEndDrag}
      onPointerCancel={onEndDrag}
      className="group/rdrag absolute inset-x-0 bottom-0 h-2.5 z-20 cursor-row-resize touch-none select-none flex items-end justify-center pb-0.5"
    >
      <span
        className={`h-0.5 w-10 rounded-full transition-colors ${
          active ? "bg-[#E8A838]" : "bg-[#2A2E38]/70 group-hover/rdrag:bg-[#E8A838]"
        }`}
      />
    </div>
  );
}
