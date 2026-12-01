export type TranscriptLineKind = "chapter" | "line" | "heading" | "plain";

export interface TranscriptLine {
  id: string;
  kind: TranscriptLineKind;
  text: string;
  timestamp?: string;
  seconds?: number;
  chapterIndex?: number;
}

export interface TranscriptChapter {
  id: string;
  timestamp: string;
  seconds: number;
  title: string;
  lineIndex: number;
}

export interface ParsedTranscript {
  lines: TranscriptLine[];
  chapters: TranscriptChapter[];
  hasTimelines: boolean;
}

export interface TextMatchSpan { start: number; end: number; }
export interface LineMatchSpan extends TextMatchSpan { matchIndex: number; }

export interface TranscriptSearchResult {
  totalMatches: number;
  matchingLineIndices: number[];
  lineMatches: Map<number, LineMatchSpan[]>;
  timestampMatches: Map<number, number>;
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const CHAPTER_LINE_RE = /^##\s+\[(\d+(?::\d{2}){1,2})\]\s+(.+)$/;
const TIMED_LINE_RE = /^\[(\d+(?::\d{2}){1,2})\]\s+([\s\S]+)$/;
const TIMESTAMP_QUERY_RE = /^\d+:\d{0,2}(?::\d{0,2})?$/;

function normalizeVideoId(value: string): string | null {
  const id = value.slice(0, 11);
  return VIDEO_ID_RE.test(id) ? id : null;
}

export function extractYouTubeVideoIdClient(url?: string | null): string | null {
  const value = (url || "").trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const host = parsed.hostname.replace(/^www\./, "").replace(/^m\./, "").toLowerCase();
    if (host === "youtube.com" || host === "music.youtube.com") {
      const watchId = parsed.searchParams.get("v");
      if (watchId) return normalizeVideoId(watchId);
      const [kind, id] = parsed.pathname.split("/").filter(Boolean);
      if (["embed", "shorts", "live"].includes(kind) && id) return normalizeVideoId(id);
    }
    if (host === "youtu.be") {
      const id = parsed.pathname.split("/").filter(Boolean)[0];
      if (id) return normalizeVideoId(id);
    }
  } catch {
    return null;
  }
  return null;
}

export function buildYouTubeTimestampUrl(url: string | null | undefined, seconds: number): string | null {
  const videoId = extractYouTubeVideoIdClient(url);
  if (!videoId || !Number.isFinite(seconds) || seconds < 0) return null;
  return `https://www.youtube.com/watch?v=${videoId}&t=${Math.floor(seconds)}s`;
}

export function parseTranscriptTimestamp(stamp: string): number | null {
  const trimmed = stamp.trim();
  const hms = trimmed.match(/^(\d+):(\d{2}):(\d{2})$/);
  if (hms) {
    const [, h, m, s] = hms.map(Number);
    return m < 60 && s < 60 ? h * 3600 + m * 60 + s : null;
  }
  const ms = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (ms) {
    const [, m, s] = ms.map(Number);
    return s < 60 ? m * 60 + s : null;
  }
  return null;
}

function splitLongUntimedParagraph(text: string): string[] {
  const parts = text.match(/[^.!?]+[.!?]+["')\]]*|[^.!?]+$/g);
  return (parts ?? [text]).map((p) => p.trim()).filter(Boolean);
}

export function parseTranscriptLines(text: string): ParsedTranscript {
  const normalized = text.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return { lines: [], chapters: [], hasTimelines: false };

  const lines: TranscriptLine[] = [];
  const chapters: TranscriptChapter[] = [];
  let hasTimelines = false;
  let inTimelinesPreface = false;
  let currentChapterIndex: number | undefined;

  for (const raw of normalized.split("\n")) {
    const trimmed = raw.trim();
    if (!trimmed) {
      if (inTimelinesPreface && chapters.length > 0) { inTimelinesPreface = false; currentChapterIndex = undefined; }
      continue;
    }

    const chapterMatch = trimmed.match(CHAPTER_LINE_RE);
    const chapterSec = chapterMatch ? parseTranscriptTimestamp(chapterMatch[1]) : null;
    if (chapterMatch && chapterSec !== null) {
      const chapterIndex = chapters.length;
      const title = chapterMatch[2].trim();
      chapters.push({ id: `chapter-${chapterIndex}`, timestamp: chapterMatch[1], seconds: chapterSec, title, lineIndex: lines.length });
      lines.push({ id: `line-${lines.length}`, kind: "chapter", text: title, timestamp: chapterMatch[1], seconds: chapterSec, chapterIndex });
      currentChapterIndex = chapterIndex;
      hasTimelines = true;
      continue;
    }

    const timedMatch = trimmed.match(TIMED_LINE_RE);
    const timedSec = timedMatch ? parseTranscriptTimestamp(timedMatch[1]) : null;
    if (timedMatch && timedSec !== null) {
      inTimelinesPreface = false;
      lines.push({
        id: `line-${lines.length}`, kind: "line", text: timedMatch[2].trim(), timestamp: timedMatch[1], seconds: timedSec,
        ...(currentChapterIndex !== undefined ? { chapterIndex: currentChapterIndex } : {}),
      });
      hasTimelines = true;
      continue;
    }

    if (trimmed === "Timelines:") {
      lines.push({ id: `line-${lines.length}`, kind: "heading", text: "Timelines:" });
      inTimelinesPreface = true;
      hasTimelines = true;
      continue;
    }

    if (inTimelinesPreface) { inTimelinesPreface = false; currentChapterIndex = undefined; }
    for (const chunk of trimmed.length > 320 ? splitLongUntimedParagraph(trimmed) : [trimmed]) {
      lines.push({
        id: `line-${lines.length}`, kind: "plain", text: chunk,
        ...(currentChapterIndex !== undefined ? { chapterIndex: currentChapterIndex } : {}),
      });
    }
  }

  return { lines, chapters, hasTimelines };
}

export function findTextMatches(text: string, query: string): TextMatchSpan[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const spans: TextMatchSpan[] = [];
  let cursor = 0;
  while (cursor <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, cursor);
    if (idx === -1) break;
    spans.push({ start: idx, end: idx + needle.length });
    cursor = idx + needle.length;
  }
  return spans;
}

function matchesLineTimestamp(line: TranscriptLine, trimmedQuery: string, querySeconds: number | null): boolean {
  if (!line.timestamp) return false;
  if (line.timestamp.toLowerCase().includes(trimmedQuery.toLowerCase())) return true;
  return querySeconds !== null && line.seconds === querySeconds;
}

export function searchTranscriptLines(lines: TranscriptLine[], query: string): TranscriptSearchResult {
  const trimmed = query.trim();
  const lineMatches = new Map<number, LineMatchSpan[]>();
  const timestampMatches = new Map<number, number>();
  const matchingLineIndices: number[] = [];
  if (!trimmed) return { totalMatches: 0, matchingLineIndices, lineMatches, timestampMatches };

  const looksLikeTimestamp = TIMESTAMP_QUERY_RE.test(trimmed);
  const querySeconds = looksLikeTimestamp ? parseTranscriptTimestamp(trimmed) : null;
  let totalMatches = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const textSpans = findTextMatches(line.text, trimmed);
    const hasTsMatch = looksLikeTimestamp && matchesLineTimestamp(line, trimmed, querySeconds);
    if (textSpans.length === 0 && !hasTsMatch) continue;

    matchingLineIndices.push(i);
    if (hasTsMatch && textSpans.length === 0) {
      timestampMatches.set(i, totalMatches);
      totalMatches += 1;
      continue;
    }
    lineMatches.set(i, textSpans.map((span) => ({ ...span, matchIndex: totalMatches++ })));
  }

  return { totalMatches, matchingLineIndices, lineMatches, timestampMatches };
}

export function filterTranscriptLines(
  lines: TranscriptLine[],
  matchingLineIndices: Set<number>,
  matchesOnly: boolean,
): TranscriptLine[] {
  if (!matchesOnly) return lines;
  const kept = new Set<number>();
  let lastChapterLineIndex: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].kind === "chapter") lastChapterLineIndex = i;
    if (matchingLineIndices.has(i)) {
      if (lines[i].kind !== "chapter" && lines[i].chapterIndex !== undefined && lastChapterLineIndex !== null) kept.add(lastChapterLineIndex);
      kept.add(i);
    }
  }
  return lines.filter((_, i) => kept.has(i));
}
