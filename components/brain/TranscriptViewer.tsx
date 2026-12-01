"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  buildYouTubeTimestampUrl,
  filterTranscriptLines,
  parseTranscriptLines,
  searchTranscriptLines,
  type LineMatchSpan,
  type TranscriptLine,
} from "@/lib/transcript-search";

interface TranscriptViewerProps {
  text: string;
  videoUrl?: string | null;
  inline?: boolean;
  onStop: (e: React.MouseEvent) => void;
}

function renderHighlightedText(text: string, spans: LineMatchSpan[] | undefined, activeMatch: number): ReactNode {
  if (!spans || spans.length === 0) return text;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (const span of spans) {
    if (span.start > cursor) nodes.push(text.slice(cursor, span.start));
    const isActive = span.matchIndex === activeMatch;
    nodes.push(
      <mark
        key={`${span.start}-${span.end}-${span.matchIndex}`}
        data-active-match={isActive ? "true" : undefined}
        className="rounded-sm px-0.5"
        style={{ background: isActive ? "#E8A838" : "#E8A83840", color: isActive ? "#0D0F12" : "#F3F4F6" }}
      >
        {text.slice(span.start, span.end)}
      </mark>,
    );
    cursor = span.end;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function TimestampBadge({
  timestamp, seconds, videoUrl, isMatched, isActiveMatch, isChapter, onStop,
}: {
  timestamp: string; seconds: number; videoUrl?: string | null;
  isMatched: boolean; isActiveMatch: boolean; isChapter: boolean;
  onStop: (e: React.MouseEvent) => void;
}) {
  const href = buildYouTubeTimestampUrl(videoUrl, seconds);
  const content = isMatched ? (
    <mark
      data-active-match={isActiveMatch ? "true" : undefined}
      className="rounded-sm px-0.5"
      style={{ background: isActiveMatch ? "#E8A838" : "#E8A83840", color: isActiveMatch ? "#0D0F12" : "#F3F4F6" }}
    >
      {timestamp}
    </mark>
  ) : timestamp;
  const cls = isChapter
    ? "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono border border-[#E8A83840] bg-[#E8A83818] text-[#E8A838]"
    : "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-mono border border-brand-border bg-brand-muted text-gray-400";

  if (href) {
    return (
      <a
        href={href} target="_blank" rel="noreferrer" onClick={onStop}
        title={`Jump to ${timestamp} on YouTube`}
        className={`${cls} hover:border-[#E8A83880] hover:text-[#E8A838] transition`}
      >
        {content}
      </a>
    );
  }
  return <span className={cls}>{content}</span>;
}

export function TranscriptViewer({ text, videoUrl, inline = false, onStop }: TranscriptViewerProps) {
  const [query, setQuery] = useState("");
  const [matchesOnly, setMatchesOnly] = useState(false);
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [pendingChapterId, setPendingChapterId] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const skipActiveScrollRef = useRef(false);

  const parsed = useMemo(() => parseTranscriptLines(text), [text]);
  const lineIndexById = useMemo(() => new Map(parsed.lines.map((l, i) => [l.id, i])), [parsed.lines]);
  const search = useMemo(() => searchTranscriptLines(parsed.lines, query), [parsed.lines, query]);
  const hasQuery = query.trim().length > 0;
  const safeActiveMatch = search.totalMatches > 0
    ? ((activeMatchIndex % search.totalMatches) + search.totalMatches) % search.totalMatches
    : 0;
  const matchingSet = useMemo(() => new Set(search.matchingLineIndices), [search.matchingLineIndices]);
  const visibleLines = useMemo(
    () => filterTranscriptLines(parsed.lines, matchingSet, matchesOnly && hasQuery),
    [parsed.lines, matchingSet, matchesOnly, hasQuery],
  );

  useEffect(() => {
    if (skipActiveScrollRef.current) { skipActiveScrollRef.current = false; return; }
    if (!hasQuery || search.totalMatches === 0) return;
    const activeEl = scrollRef.current?.querySelector<HTMLElement>('[data-active-match="true"]');
    activeEl?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  }, [safeActiveMatch, query, hasQuery, search.totalMatches, matchesOnly]);

  useEffect(() => {
    if (!pendingChapterId) return;
    scrollRef.current?.querySelector<HTMLElement>(`[data-chapter-id="${pendingChapterId}"]`)
      ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
    const timer = setTimeout(() => setPendingChapterId(null), 0);
    return () => clearTimeout(timer);
  }, [pendingChapterId, visibleLines]);

  const jumpMatch = (delta: number) => {
    if (search.totalMatches === 0) return;
    setActiveMatchIndex((prev) => (prev + delta + search.totalMatches) % search.totalMatches);
  };

  const clearSearch = () => { setQuery(""); setActiveMatchIndex(0); setMatchesOnly(false); };

  const jumpToChapter = (chapterId: string) => {
    if (matchesOnly) {
      skipActiveScrollRef.current = true;
      setMatchesOnly(false);
      setPendingChapterId(chapterId);
      return;
    }
    scrollRef.current?.querySelector<HTMLElement>(`[data-chapter-id="${chapterId}"]`)
      ?.scrollIntoView?.({ block: "nearest", behavior: "smooth" });
  };

  const renderLine = (line: TranscriptLine) => {
    const originalIdx = lineIndexById.get(line.id) ?? -1;
    const spans = search.lineMatches.get(originalIdx);
    const tsMatchIdx = search.timestampMatches.get(originalIdx);
    const hasTs = Boolean(line.timestamp && line.seconds !== undefined);

    if (line.kind === "heading") {
      return (
        <div key={line.id} className="pt-1 text-[10px] uppercase tracking-wider text-gray-500 font-semibold">
          {renderHighlightedText(line.text, spans, safeActiveMatch)}
        </div>
      );
    }

    if (line.kind === "chapter" || line.kind === "line") {
      const isChapter = line.kind === "chapter";
      return (
        <div
          key={line.id}
          data-chapter-id={isChapter ? `chapter-${line.chapterIndex ?? 0}` : undefined}
          className={isChapter
            ? "flex items-start gap-2 pt-2 first:pt-0 pb-0.5 border-b border-brand-border/60"
            : "flex items-start gap-2 leading-relaxed"}
        >
          {hasTs && (
            <TimestampBadge
              timestamp={line.timestamp!} seconds={line.seconds!} videoUrl={videoUrl}
              isMatched={tsMatchIdx !== undefined} isActiveMatch={tsMatchIdx === safeActiveMatch}
              isChapter={isChapter} onStop={onStop}
            />
          )}
          <span className={isChapter ? "text-[11px] font-semibold text-gray-200 leading-relaxed break-words min-w-0" : "text-gray-300 break-words min-w-0"}>
            {renderHighlightedText(line.text, spans, safeActiveMatch)}
          </span>
        </div>
      );
    }

    return (
      <p key={line.id} className="text-gray-400 leading-relaxed break-words">
        {renderHighlightedText(line.text, spans, safeActiveMatch)}
      </p>
    );
  };

  return (
    <div
      onClick={onStop}
      onKeyDown={(e) => { if (e.key !== "Escape") e.stopPropagation(); }}
      className={inline ? "mt-1.5 space-y-2" : "space-y-2 px-3 py-2"}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type="search"
          aria-label="Search transcript"
          placeholder="Search words or lines…"
          value={query}
          onClick={onStop}
          onChange={(e) => { setQuery(e.target.value); setActiveMatchIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); jumpMatch(e.shiftKey ? -1 : 1); }
            else if (e.key === "Escape" && query) { e.preventDefault(); e.stopPropagation(); clearSearch(); }
          }}
          className="min-w-[140px] flex-1 rounded-md border border-brand-border bg-black/30 px-2.5 py-1 text-[11px] font-mono text-gray-200 placeholder:text-gray-600 outline-none focus:border-[#E8A83880]"
        />
        {hasQuery && (
          <span className="text-[10px] font-mono text-gray-400 whitespace-nowrap">
            {search.totalMatches > 0 ? `${safeActiveMatch + 1} of ${search.totalMatches}` : "0 matches"}
          </span>
        )}
        <div className="flex items-center gap-1">
          <button
            type="button" aria-label="Previous match" disabled={search.totalMatches === 0}
            onClick={(e) => { onStop(e); jumpMatch(-1); }}
            className="px-1.5 py-0.5 rounded border border-brand-border text-[11px] font-mono text-gray-400 hover:text-gray-200 disabled:opacity-35 transition"
          >↑</button>
          <button
            type="button" aria-label="Next match" disabled={search.totalMatches === 0}
            onClick={(e) => { onStop(e); jumpMatch(1); }}
            className="px-1.5 py-0.5 rounded border border-brand-border text-[11px] font-mono text-gray-400 hover:text-gray-200 disabled:opacity-35 transition"
          >↓</button>
          {hasQuery && (
            <>
              <button
                type="button" aria-pressed={matchesOnly}
                onClick={(e) => { onStop(e); setMatchesOnly((m) => !m); }}
                className={`px-2 py-0.5 rounded border text-[10px] font-mono transition ${
                  matchesOnly ? "border-[#E8A83880] bg-[#E8A83820] text-[#E8A838]" : "border-brand-border text-gray-400 hover:text-gray-200"
                }`}
              >Matches only</button>
              <button
                type="button" aria-label="Clear transcript search"
                onClick={(e) => { onStop(e); clearSearch(); }}
                className="px-1.5 py-0.5 rounded border border-brand-border text-[11px] font-mono text-gray-400 hover:text-gray-200 transition"
              >×</button>
            </>
          )}
        </div>
      </div>

      {parsed.chapters.length > 0 && (
        <div className="flex items-center gap-1 overflow-x-auto max-w-full no-scrollbar pb-0.5">
          {parsed.chapters.map((chapter) => (
            <button
              key={chapter.id} type="button"
              onClick={(e) => { onStop(e); jumpToChapter(chapter.id); }}
              className="shrink-0 max-w-[180px] truncate rounded-md border border-brand-border bg-black/20 px-2 py-0.5 text-[10px] font-mono text-gray-400 hover:border-[#E8A83860] hover:text-[#E8A838] transition"
              title={`${chapter.timestamp} ${chapter.title}`}
            >
              {chapter.timestamp} {chapter.title}
            </button>
          ))}
        </div>
      )}

      <div
        ref={scrollRef}
        className={`${inline ? "max-h-64" : "max-h-96"} overflow-y-auto rounded-md border border-brand-border bg-black/20 px-2.5 py-2 font-mono text-[11px] space-y-1.5`}
      >
        {visibleLines.length === 0 && matchesOnly && hasQuery ? (
          <div className="py-4 text-center text-[11px] font-mono text-gray-500">
            No matching lines in this transcript.
          </div>
        ) : visibleLines.map(renderLine)}
      </div>
    </div>
  );
}
