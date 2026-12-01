import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const searchModuleSource = await readFile(new URL("../lib/transcript-search.ts", import.meta.url), "utf8");
const transpiled = ts.transpileModule(searchModuleSource, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const tempDir = await mkdtemp(path.join(tmpdir(), "second-brain-transcript-search-"));
const tempModule = path.join(tempDir, "transcript-search.mjs");
await writeFile(tempModule, transpiled);
const tsSearch = await import(pathToFileURL(tempModule).href);

test("parseTranscriptTimestamp validates MM:SS and H:MM:SS bounds", () => {
  assert.equal(tsSearch.parseTranscriptTimestamp("00:00"), 0);
  assert.equal(tsSearch.parseTranscriptTimestamp("02:15"), 135);
  assert.equal(tsSearch.parseTranscriptTimestamp("1:05"), 65);
  assert.equal(tsSearch.parseTranscriptTimestamp("1:02:05"), 3725);
  assert.equal(tsSearch.parseTranscriptTimestamp("02:60"), null);
  assert.equal(tsSearch.parseTranscriptTimestamp("1:60:00"), null);
  assert.equal(tsSearch.parseTranscriptTimestamp("1:02:60"), null);
  assert.equal(tsSearch.parseTranscriptTimestamp("bad"), null);
});

test("extractYouTubeVideoIdClient and buildYouTubeTimestampUrl handle valid and invalid URLs", () => {
  assert.equal(tsSearch.extractYouTubeVideoIdClient("https://www.youtube.com/watch?v=abc123XYZ09"), "abc123XYZ09");
  assert.equal(tsSearch.extractYouTubeVideoIdClient("https://music.youtube.com/watch?v=abc123XYZ09"), "abc123XYZ09");
  assert.equal(tsSearch.extractYouTubeVideoIdClient("https://youtu.be/abc123XYZ09?t=12"), "abc123XYZ09");
  assert.equal(tsSearch.extractYouTubeVideoIdClient("https://www.youtube.com/shorts/abc123XYZ09"), "abc123XYZ09");
  assert.equal(tsSearch.extractYouTubeVideoIdClient("https://example.com/watch?v=abc123XYZ09"), null);

  assert.equal(
    tsSearch.buildYouTubeTimestampUrl("https://youtu.be/abc123XYZ09", 135.9),
    "https://www.youtube.com/watch?v=abc123XYZ09&t=135s",
  );
  assert.equal(
    tsSearch.buildYouTubeTimestampUrl("https://music.youtube.com/watch?v=abc123XYZ09", 3725),
    "https://www.youtube.com/watch?v=abc123XYZ09&t=3725s",
  );
  assert.equal(tsSearch.buildYouTubeTimestampUrl("https://example.com/video", 40), null);
  assert.equal(tsSearch.buildYouTubeTimestampUrl(null, 40), null);
});

test("parseTranscriptLines parses chapters, timed lines, untimed Timelines:, and long paragraphs", () => {
  const timedSample = [
    "## [00:00] Intro",
    "[00:05] Welcome to the demo.",
    "## [1:02:05] Deep Dive",
    "[1:02:10] Inspecting architecture.",
  ].join("\n");

  const parsedTimed = tsSearch.parseTranscriptLines(timedSample);
  assert.equal(parsedTimed.hasTimelines, true);
  assert.equal(parsedTimed.chapters.length, 2);
  assert.deepEqual(
    parsedTimed.chapters.map((c) => ({ timestamp: c.timestamp, seconds: c.seconds, title: c.title, lineIndex: c.lineIndex })),
    [
      { timestamp: "00:00", seconds: 0, title: "Intro", lineIndex: 0 },
      { timestamp: "1:02:05", seconds: 3725, title: "Deep Dive", lineIndex: 2 },
    ],
  );
  assert.equal(parsedTimed.lines[1].kind, "line");
  assert.equal(parsedTimed.lines[1].chapterIndex, 0);
  assert.equal(parsedTimed.lines[3].chapterIndex, 1);

  const untimedLongBody = [
    "First untimed sentence introduces the setup after the Timelines chapter header block with enough characters.",
    "Second untimed sentence explains why multi-line Timelines transcripts must still split long body paragraphs cleanly.",
    "Third untimed sentence verifies that body lines reset chapter context after the blank line!",
    "Fourth untimed sentence pushes well past three hundred twenty characters for reliable splitting.",
  ].join(" ");
  assert.ok(untimedLongBody.length > 320);

  const untimedWithChapters = [
    "Timelines:",
    "## [00:00] Intro",
    "## [02:15] Setup",
    "",
    untimedLongBody,
  ].join("\n");
  const parsedUntimedChapters = tsSearch.parseTranscriptLines(untimedWithChapters);
  assert.equal(parsedUntimedChapters.hasTimelines, true);
  assert.equal(parsedUntimedChapters.lines[0].kind, "heading");
  assert.equal(parsedUntimedChapters.chapters.length, 2);
  assert.ok(parsedUntimedChapters.lines.slice(3).length >= 4);
  assert.ok(parsedUntimedChapters.lines.slice(3).every((line) => line.kind === "plain" && line.chapterIndex === undefined));

  const untimedSearch = tsSearch.searchTranscriptLines(parsedUntimedChapters.lines, "reliable splitting");
  const untimedFiltered = tsSearch.filterTranscriptLines(
    parsedUntimedChapters.lines,
    new Set(untimedSearch.matchingLineIndices),
    true,
  );
  assert.equal(untimedFiltered.length, 1);
  assert.equal(untimedFiltered[0].kind, "plain");

  const longParagraph = [
    "First sentence introduces the topic with plenty of context to exceed the threshold easily.",
    "Second sentence explains how the parser splits legacy untimed paragraphs into readable chunks.",
    "Third sentence verifies that exclamation marks work too!",
    "Fourth sentence checks question marks as well? Fifth sentence finishes the long untimed paragraph cleanly.",
  ].join(" ");
  assert.ok(longParagraph.length > 320);
  const parsedParagraph = tsSearch.parseTranscriptLines(longParagraph);
  assert.equal(parsedParagraph.hasTimelines, false);
  assert.equal(parsedParagraph.chapters.length, 0);
  assert.ok(parsedParagraph.lines.length >= 4);
  assert.ok(parsedParagraph.lines.every((line) => line.kind === "plain"));
});

test("findTextMatches and searchTranscriptLines handle case-insensitivity, metacharacters, timestamps, and global match indices", () => {
  assert.deepEqual(tsSearch.findTextMatches("Use C++ and c++ today", "C++"), [
    { start: 4, end: 7 },
    { start: 12, end: 15 },
  ]);
  assert.deepEqual(tsSearch.findTextMatches("Call (foo) and a.b now", "(foo)"), [{ start: 5, end: 10 }]);
  assert.deepEqual(tsSearch.findTextMatches("File a.b matches literally, not axb", "a.b"), [{ start: 5, end: 8 }]);
  assert.deepEqual(tsSearch.findTextMatches("Anything", "   "), []);

  const parsed = tsSearch.parseTranscriptLines([
    "## [00:00] Intro to C++",
    "[01:05] Testing (foo) and (FOO) with a.b.",
    "[02:15] Another C++ example.",
  ].join("\n"));

  const cppSearch = tsSearch.searchTranscriptLines(parsed.lines, "c++");
  assert.equal(cppSearch.totalMatches, 2);
  assert.deepEqual(cppSearch.matchingLineIndices, [0, 2]);
  assert.equal(cppSearch.lineMatches.get(0)[0].matchIndex, 0);
  assert.equal(cppSearch.lineMatches.get(2)[0].matchIndex, 1);

  const fooSearch = tsSearch.searchTranscriptLines(parsed.lines, "(foo)");
  assert.equal(fooSearch.totalMatches, 2);
  assert.deepEqual(fooSearch.matchingLineIndices, [1]);
  assert.deepEqual(
    fooSearch.lineMatches.get(1).map((m) => m.matchIndex),
    [0, 1],
  );

  const tsExact = tsSearch.searchTranscriptLines(parsed.lines, "02:15");
  assert.equal(tsExact.totalMatches, 1);
  assert.deepEqual(tsExact.matchingLineIndices, [2]);
  assert.equal(tsExact.timestampMatches.get(2), 0);

  const tsShort = tsSearch.searchTranscriptLines(parsed.lines, "1:05");
  assert.equal(tsShort.totalMatches, 1);
  assert.deepEqual(tsShort.matchingLineIndices, [1]);
  assert.equal(tsShort.timestampMatches.get(1), 0);
});

test("filterTranscriptLines preserves immediately preceding chapter headers when matchesOnly is true", () => {
  const parsed = tsSearch.parseTranscriptLines([
    "## [00:00] Intro",
    "[00:05] Opening remarks.",
    "## [02:15] Setup",
    "[02:20] Install dependencies.",
    "[02:45] Run setup script.",
    "## [05:00] Summary",
    "[05:10] Goodbye.",
  ].join("\n"));

  const search = tsSearch.searchTranscriptLines(parsed.lines, "dependencies");
  const filtered = tsSearch.filterTranscriptLines(parsed.lines, new Set(search.matchingLineIndices), true);
  assert.deepEqual(
    filtered.map((line) => `${line.kind}:${line.text}`),
    ["chapter:Setup", "line:Install dependencies."],
  );

  assert.equal(
    tsSearch.filterTranscriptLines(parsed.lines, new Set(search.matchingLineIndices), false).length,
    parsed.lines.length,
  );
  assert.equal(
    tsSearch.filterTranscriptLines(parsed.lines, new Set(), true).length,
    0,
  );
});

const viewerSource = await readFile(new URL("../components/brain/TranscriptViewer.tsx", import.meta.url), "utf8");
const sectionSource = await readFile(new URL("../components/brain/TranscriptSection.tsx", import.meta.url), "utf8");

test("TranscriptViewer enforces XSS safety, ReDoS safety, Safari regex compatibility, and modal/card keyboard safety", () => {
  assert.doesNotMatch(viewerSource, /dangerouslySetInnerHTML/);
  assert.doesNotMatch(searchModuleSource, /new RegExp/);
  assert.doesNotMatch(searchModuleSource, /\(\?<[=!]/);
  assert.match(viewerSource, /aria-label="Search transcript"/);
  assert.match(viewerSource, /e\.key === "Enter"[\s\S]{0,120}e\.preventDefault\(\)/);
  assert.match(viewerSource, /e\.key === "Escape"[\s\S]{0,140}e\.preventDefault\(\)/);
  assert.match(viewerSource, /e\.key === "Escape"[\s\S]{0,160}clearSearch\(\)/);
  assert.match(viewerSource, /onKeyDown=\{\(e\) => \{ if \(e\.key !== "Escape"\) e\.stopPropagation\(\); \}\}/);
  assert.match(sectionSource, /onKeyDown=\{\(e\) => \{ if \(e\.key !== "Escape"\) e\.stopPropagation\(\); \}\}/);
  assert.match(viewerSource, /\[safeActiveMatch,\s*query,/);
  assert.match(viewerSource, /pendingChapterId/);
});
