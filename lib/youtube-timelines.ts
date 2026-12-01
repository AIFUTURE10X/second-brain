export type TranscriptSegment = { startSeconds: number; text: string };
export type YouTubeChapter = { startSeconds: number; title: string };

export const PLAYER_RESPONSE_MARKERS = ["ytInitialPlayerResponse =", "ytInitialPlayerResponse=", 'window["ytInitialPlayerResponse"] ='];
const DATA_MARKERS = ["ytInitialData =", "ytInitialData=", 'window["ytInitialData"] =', "window['ytInitialData'] ="];

export function decodeTranscriptEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec: string) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

export function normaliseTranscriptText(value: string): string {
  return decodeTranscriptEntities(value).replace(/\s+/g, " ").replace(/\s+([,.!?;:])/g, "$1").trim();
}

export function formatTimestamp(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const secs = total % 60;
  if (total < 3600) return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function parseTimestampToSeconds(value: string): number | null {
  const match = /^(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
  if (!match) return null;
  const total = match[3] !== undefined
    ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
    : Number(match[1]) * 60 + Number(match[2]);
  return Number.isSafeInteger(total) ? total : null;
}

export function extractYouTubeChaptersFromDescription(description: string): YouTubeChapter[] {
  if (!description) return [];
  const raw: YouTubeChapter[] = [];
  for (const line of description.split(/\r?\n/)) {
    const parsed = parseChapterLine(line);
    if (parsed) raw.push(parsed);
  }
  return normalizeChapters(raw, false, 2);
}

export function extractYouTubeChaptersFromHtml(html: string, playerResponse?: unknown): YouTubeChapter[] {
  const player = playerResponse ?? (html ? extractJsonFromMarkers(html, PLAYER_RESPONSE_MARKERS) : null);
  const description = extractPlayerDescription(player);
  const descChapters = description ? extractYouTubeChaptersFromDescription(description) : [];
  if (descChapters.length >= 2) return descChapters;

  const initialData = html ? extractJsonFromMarkers(html, DATA_MARKERS) : null;
  return initialData ? normalizeChapters(collectChapterRendererNodes(initialData), true, 2) : [];
}

export function parseJson3TranscriptSegments(data: unknown): TranscriptSegment[] {
  const events = (data as { events?: unknown })?.events;
  if (!Array.isArray(events)) return [];
  const segments: TranscriptSegment[] = [];
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const rec = event as { tStartMs?: unknown; segs?: unknown };
    if (rec.tStartMs === null || rec.tStartMs === undefined || rec.tStartMs === "") continue;
    const startMs = Number(rec.tStartMs);
    if (!Number.isFinite(startMs) || startMs < 0 || !Array.isArray(rec.segs)) continue;
    const raw = rec.segs
      .map((s) => (s && typeof s === "object" && typeof (s as { utf8?: unknown }).utf8 === "string" ? (s as { utf8: string }).utf8 : ""))
      .filter((v) => v && v !== "\n")
      .join("");
    const text = normaliseTranscriptText(raw);
    if (text) segments.push({ startSeconds: startMs / 1000, text });
  }
  return segments;
}

export function parseXmlTranscriptSegments(xml: string): TranscriptSegment[] {
  if (!xml) return [];
  const segments: TranscriptSegment[] = [];
  for (const match of xml.matchAll(/<text\b([^>]*)>([\s\S]*?)<\/text>/gi)) {
    const startMatch = /\bstart\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(match[1] || "");
    const rawStart = (startMatch?.[1] ?? startMatch?.[2] ?? "").trim();
    const startSeconds = rawStart ? Number(rawStart) : NaN;
    if (!Number.isFinite(startSeconds) || startSeconds < 0) continue;
    const text = normaliseTranscriptText((match[2] || "").replace(/<[^>]+>/g, " "));
    if (text) segments.push({ startSeconds, text });
  }
  return segments;
}

export function groupTimedSegments(segments: TranscriptSegment[], chapters?: YouTubeChapter[]): TranscriptSegment[] {
  const clean = segments
    .filter((s) => Number.isFinite(s.startSeconds) && s.startSeconds >= 0 && s.text.trim().length > 0)
    .map((s) => ({ startSeconds: s.startSeconds, text: normaliseTranscriptText(s.text) }))
    .filter((s) => s.text.length > 0);
  if (clean.length === 0) return [];

  const sortedChapters = normalizeChapters(chapters || [], true, 1);
  const grouped: TranscriptSegment[] = [];
  let start = clean[0].startSeconds, last = clean[0].startSeconds, text = clean[0].text;
  let chIdx = activeChapterIndex(sortedChapters, start);

  for (let i = 1; i < clean.length; i += 1) {
    const seg = clean[i];
    const nextChIdx = activeChapterIndex(sortedChapters, seg.startSeconds);
    const elapsed = seg.startSeconds - start;
    const split = nextChIdx !== chIdx || seg.startSeconds - last >= 3 ||
      ((elapsed >= 15 || text.length >= 180) && /[.!?]["')\]]*$/.test(text)) ||
      elapsed >= 30 || text.length >= 260 || text.length + 1 + seg.text.length > 260;

    if (split) {
      grouped.push({ startSeconds: start, text });
      start = last = seg.startSeconds;
      text = seg.text;
      chIdx = nextChIdx;
    } else {
      text = `${text} ${seg.text}`;
      last = seg.startSeconds;
    }
  }
  grouped.push({ startSeconds: start, text });
  return grouped;
}

export function formatTranscriptWithTimelines({ segments, chapters, plainText }: {
  segments?: TranscriptSegment[]; chapters?: YouTubeChapter[]; plainText?: string;
}): string {
  const cleanChapters = normalizeChapters(chapters || [], true, 1);
  const cleanSegments = (segments || []).filter((s) => Number.isFinite(s.startSeconds) && s.startSeconds >= 0 && s.text.trim().length > 0);
  const cleanPlain = plainText?.trim() || "";
  const segPlain = normaliseTranscriptText(cleanSegments.map((s) => s.text).join(" "));
  const normPlain = cleanPlain ? normaliseTranscriptText(cleanPlain) : "";

  if (cleanSegments.length > 0 && (!normPlain || segPlain.length >= normPlain.length)) {
    const grouped = groupTimedSegments(cleanSegments, cleanChapters);
    const lines: string[] = [];
    let chIdx = 0;
    for (const seg of grouped) {
      while (chIdx < cleanChapters.length && cleanChapters[chIdx].startSeconds <= seg.startSeconds) {
        lines.push(`## [${formatTimestamp(cleanChapters[chIdx].startSeconds)}] ${cleanChapters[chIdx].title}`);
        chIdx += 1;
      }
      lines.push(`[${formatTimestamp(seg.startSeconds)}] ${seg.text}`);
    }
    while (chIdx < cleanChapters.length) {
      lines.push(`## [${formatTimestamp(cleanChapters[chIdx].startSeconds)}] ${cleanChapters[chIdx].title}`);
      chIdx += 1;
    }
    return lines.join("\n");
  }

  if (cleanChapters.length > 0) {
    const header = ["Timelines:", ...cleanChapters.map((c) => `## [${formatTimestamp(c.startSeconds)}] ${c.title}`)].join("\n");
    return cleanPlain ? `${header}\n\n${cleanPlain}` : header;
  }
  return cleanPlain;
}

function parseChapterLine(rawLine: string): YouTubeChapter | null {
  const noBullet = rawLine.trim().replace(/^(?:[-*•]+|\d+[.)])\s+/, "");
  if (!noBullet) return null;
  const startMatch = /^(?:\[(\d+(?::\d{2}){1,2})\]|\((\d+(?::\d{2}){1,2})\)|(\d+(?::\d{2}){1,2}))(?!:?\d)(?:\s*[-–—:|]\s*|\s+)(.+)$/.exec(noBullet);
  if (startMatch) {
    const seconds = parseTimestampToSeconds(startMatch[1] || startMatch[2] || startMatch[3] || "");
    const title = cleanChapterTitle(startMatch[4] || "");
    return seconds !== null && title ? { startSeconds: seconds, title } : null;
  }
  if (/https?:\/\/\S+$/i.test(noBullet)) return null;
  const endMatch = /^(.+?)(\s*[-–—|]\s*|:\s+|\s+)(?:\[(\d+(?::\d{2}){1,2})\]|\((\d+(?::\d{2}){1,2})\)|(\d+(?::\d{2}){1,2}))\s*$/.exec(noBullet);
  if (!endMatch) return null;
  const hasSepOrBrackets = /[-–—|:]/.test(endMatch[2]) || Boolean(endMatch[3] || endMatch[4]);
  if (!hasSepOrBrackets && /(?:\b(?:at|around|about|before|after|until|til|by|from|since|every)|@)\s*$/i.test(endMatch[1])) {
    return null;
  }
  const seconds = parseTimestampToSeconds(endMatch[3] || endMatch[4] || endMatch[5] || "");
  const title = cleanChapterTitle(endMatch[1] || "");
  return seconds !== null && title ? { startSeconds: seconds, title } : null;
}

function cleanChapterTitle(raw: string): string {
  const title = raw.replace(/^[-–—:|\s]+|[-–—:|\s]+$/g, "").replace(/\s+/g, " ").trim();
  return title && !/^https?:\/\/\S+$/i.test(title) ? title : "";
}

export function normalizeChapters(candidates: YouTubeChapter[], sortByTime: boolean, minCount: number): YouTubeChapter[] {
  if (candidates.length < minCount) return [];
  const ordered = sortByTime ? [...candidates].sort((a, b) => a.startSeconds - b.startSeconds) : candidates;
  const deduped: YouTubeChapter[] = [];
  for (const ch of ordered) {
    const title = ch.title.replace(/\s+/g, " ").trim();
    if (!title || !Number.isFinite(ch.startSeconds) || ch.startSeconds < 0) continue;
    const prev = deduped[deduped.length - 1];
    if (prev && ch.startSeconds < prev.startSeconds) return [];
    if (prev && ch.startSeconds === prev.startSeconds) continue;
    deduped.push({ startSeconds: ch.startSeconds, title });
  }
  return deduped.length >= minCount ? deduped : [];
}

function activeChapterIndex(sortedChapters: YouTubeChapter[], seconds: number): number {
  let idx = -1;
  for (let i = 0; i < sortedChapters.length && sortedChapters[i].startSeconds <= seconds; i += 1) idx = i;
  return idx;
}

export function extractPlayerDescription(player: unknown): string {
  if (!player || typeof player !== "object") return "";
  const p = player as { videoDetails?: { shortDescription?: unknown }; microformat?: { playerMicroformatRenderer?: { description?: { simpleText?: unknown } } }; attributedDescription?: { content?: unknown } };
  return [p.videoDetails?.shortDescription, p.microformat?.playerMicroformatRenderer?.description?.simpleText, p.attributedDescription?.content]
    .find((v): v is string => typeof v === "string" && v.trim().length > 0) || "";
}

function collectChapterRendererNodes(root: unknown): YouTubeChapter[] {
  const chapters: YouTubeChapter[] = [];
  const seen = new Set<object>();
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    if (Array.isArray(node)) { for (let i = node.length - 1; i >= 0; i -= 1) stack.push(node[i]); continue; }
    const rec = node as Record<string, unknown>;
    if (rec.chapterRenderer && typeof rec.chapterRenderer === "object") {
      const cr = rec.chapterRenderer as { timeRangeStartMillis?: unknown; title?: { simpleText?: unknown; runs?: Array<{ text?: unknown }> } };
      const rawMs = cr.timeRangeStartMillis;
      const ms = rawMs === null || rawMs === undefined || rawMs === "" ? NaN : Number(rawMs);
      const rawTitle = typeof cr.title?.simpleText === "string" ? cr.title.simpleText
        : Array.isArray(cr.title?.runs) ? cr.title.runs.map((r) => (typeof r?.text === "string" ? r.text : "")).join("") : "";
      const title = cleanChapterTitle(rawTitle);
      if (Number.isFinite(ms) && ms >= 0 && title) chapters.push({ startSeconds: Math.floor(ms / 1000), title });
    }
    for (const val of Object.values(rec)) if (val && typeof val === "object") stack.push(val);
  }
  return chapters;
}

export function extractJsonFromMarkers(source: string, markers: string[]): unknown | null {
  for (const marker of markers) {
    const idx = source.indexOf(marker);
    const start = idx === -1 ? -1 : source.indexOf("{", idx);
    if (start === -1) continue;
    let depth = 0, inString = false, escaped = false;
    for (let i = start; i < source.length; i += 1) {
      const ch = source[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
      } else if (ch === '"') inString = true;
      else if (ch === "{") depth += 1;
      else if (ch === "}" && --depth === 0) { try { return JSON.parse(source.slice(start, i + 1)); } catch { break; } }
    }
  }
  return null;
}
