"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { isAiSummaryEntry, newEntryId, type NoteEntry } from "@/lib/brain-model";
import { formatStamp } from "@/lib/brain-format";
import { convertEntryToSplitTable, createSplitTableEntry } from "@/lib/note-entries";
import { SplitNoteTableEditor } from "./SplitNoteTableEditor";

interface NoteEntriesEditorProps {
  entries: NoteEntry[];
  onChange: (nextEntries: NoteEntry[]) => void;
  showSummaryPrefix?: boolean;
  extraActions?: ReactNode;
}

export function NoteEntriesEditor({
  entries,
  onChange,
  showSummaryPrefix = false,
  extraActions,
}: NoteEntriesEditorProps) {
  const focusEntryIdRef = useRef<string | null>(null);
  const entryRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const [tableFocus, setTableFocus] = useState<{ entryId: string; row: number; col: number } | null>(null);

  useEffect(() => {
    const target = focusEntryIdRef.current;
    if (!target) return;
    const el = entryRefs.current[target];
    if (el) {
      el.focus();
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
      focusEntryIdRef.current = null;
    }
  }, [entries]);

  const addNoteEntry = () => {
    const now = new Date().toISOString();
    const entry: NoteEntry = { id: newEntryId(), body: "", createdAt: now, updatedAt: now };
    focusEntryIdRef.current = entry.id;
    onChange([...entries, entry]);
  };

  const addSplitTableEntry = () => {
    const entry = createSplitTableEntry("", newEntryId) as NoteEntry;
    setTableFocus({ entryId: entry.id, row: 0, col: 0 });
    onChange([...entries, entry]);
  };

  const updateNoteEntry = (id: string, body: string) => {
    const now = new Date().toISOString();
    onChange(entries.map(e => (e.id === id ? { ...e, body, updatedAt: now } : e)));
  };

  const replaceEntry = (id: string, nextEntry: NoteEntry) => {
    onChange(entries.map(e => (e.id === id ? nextEntry : e)));
  };

  const splitExistingEntry = (entry: NoteEntry) => {
    const converted = convertEntryToSplitTable(entry, newEntryId);
    setTableFocus({ entryId: entry.id, row: 0, col: 1 });
    replaceEntry(entry.id, converted);
  };

  const deleteNoteEntry = (id: string) => {
    onChange(entries.filter(e => e.id !== id));
  };

  return (
    <>
      <label className="block text-[11px] font-mono text-gray-400 mb-1.5 tracking-wide">
        Notes <span className="text-gray-600 font-normal">(each entry is independently editable / deletable)</span>
      </label>
      <div className="flex flex-col gap-2 mb-2">
        {entries.map(entry => {
          if (entry.table) {
            const focusTarget = tableFocus?.entryId === entry.id
              ? { row: tableFocus.row, col: tableFocus.col }
              : null;
            return (
              <SplitNoteTableEditor
                key={entry.id}
                entry={entry}
                focusTarget={focusTarget}
                onFocusHandled={() => setTableFocus(null)}
                onChange={next => replaceEntry(entry.id, next)}
                onDelete={() => deleteNoteEntry(entry.id)}
              />
            );
          }

          const isSummary = isAiSummaryEntry(entry.body);
          return (
            <div key={entry.id} className="rounded-lg border border-brand-border bg-brand-muted">
              <div className="flex items-center gap-2 px-3 py-1.5 border-b border-brand-border">
                <span className="text-[10px] font-mono text-gray-500">
                  {showSummaryPrefix && isSummary ? "Edit summary · " : ""}
                  {formatStamp(entry.createdAt)}
                </span>
                {entry.updatedAt && entry.updatedAt !== entry.createdAt && (
                  <span className="text-[10px] font-mono text-gray-600">· edited {formatStamp(entry.updatedAt)}</span>
                )}
                <div className="flex-1" />
                {!isSummary && (
                  <button
                    type="button"
                    onClick={() => splitExistingEntry(entry)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-mono text-gray-500 hover:text-[#E8A838] hover:bg-[#E8A83812] transition"
                    title="Split into side-by-side columns"
                  >◫ Split</button>
                )}
                <button
                  type="button"
                  onClick={() => deleteNoteEntry(entry.id)}
                  aria-label="Delete entry"
                  title="Delete entry"
                  className="text-[11px] font-mono text-gray-500 hover:text-red-400 transition px-1"
                >×</button>
              </div>
              <textarea
                ref={el => { entryRefs.current[entry.id] = el; }}
                value={entry.body}
                onChange={e => updateNoteEntry(entry.id, e.target.value)}
                placeholder="Write a note..."
                aria-label="Note entry"
                rows={3}
                className="w-full px-3 py-2 bg-transparent text-sm text-gray-300 outline-none resize-y leading-relaxed placeholder:text-gray-500"
              />
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-3 mb-2.5">
        <button
          type="button"
          onClick={addNoteEntry}
          className="text-[11px] font-mono text-gray-500 hover:text-gray-300 transition"
        >
          + Add entry
        </button>
        <button
          type="button"
          onClick={addSplitTableEntry}
          className="px-2 py-0.5 rounded-md border border-[#E8A83835] bg-[#E8A83810] text-[11px] font-mono text-[#E8A838] hover:border-[#E8A83870] hover:bg-[#E8A8381C] transition"
          title="Add a resizable side-by-side split table"
        >
          ◫ + Add split table
        </button>
        {extraActions}
      </div>
    </>
  );
}
