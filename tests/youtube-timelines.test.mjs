import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const tempDir = await mkdtemp(path.join(tmpdir(), "second-brain-timelines-"));
async function loadModules() {
  const opts = { compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 } };
  const timelinesSrc = await readFile(new URL("../lib/youtube-timelines.ts", import.meta.url), "utf8");
  const providerSrc = (await readFile(new URL("../lib/youtube-transcript-provider.ts", import.meta.url), "utf8"))
    .replaceAll('"./youtube-timelines"', '"./youtube-timelines.mjs"');
  const youtubeSrc = (await readFile(new URL("../lib/youtube.ts", import.meta.url), "utf8"))
    .replaceAll('"./youtube-transcript-provider"', '"./youtube-transcript-provider.mjs"')
    .replaceAll('"./youtube-timelines"', '"./youtube-timelines.mjs"');

  await writeFile(path.join(tempDir, "youtube-timelines.mjs"), ts.transpileModule(timelinesSrc, opts).outputText);
  await writeFile(path.join(tempDir, "youtube-transcript-provider.mjs"), ts.transpileModule(providerSrc, opts).outputText);
  await writeFile(path.join(tempDir, "youtube.mjs"), ts.transpileModule(youtubeSrc, opts).outputText);

  const timelines = await import(pathToFileURL(path.join(tempDir, "youtube-timelines.mjs")).href);
  const provider = await import(pathToFileURL(path.join(tempDir, "youtube-transcript-provider.mjs")).href);
  const youtube = await import(pathToFileURL(path.join(tempDir, "youtube.mjs")).href);
  return { timelines, provider, youtube };
}

const { timelines, provider, youtube } = await loadModules();
const originalFetch = globalThis.fetch;
const originalApifyToken = process.env.APIFY_API_TOKEN;

after(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

test("formatTimestamp and parseTimestampToSeconds handle MM:SS, H:MM:SS, clamping and validation", () => {
  assert.equal(timelines.formatTimestamp(0), "00:00");
  assert.equal(timelines.formatTimestamp(-12), "00:00");
  assert.equal(timelines.formatTimestamp(Number.NaN), "00:00");
  assert.equal(timelines.formatTimestamp(125.9), "02:05");
  assert.equal(timelines.formatTimestamp(3599), "59:59");
  assert.equal(timelines.formatTimestamp(3600), "1:00:00");
  assert.equal(timelines.formatTimestamp(3725), "1:02:05");

  assert.equal(timelines.parseTimestampToSeconds("0:00"), 0);
  assert.equal(timelines.parseTimestampToSeconds("02:05"), 125);
  assert.equal(timelines.parseTimestampToSeconds("75:00"), 4500);
  assert.equal(timelines.parseTimestampToSeconds("1:02:05"), 3725);
  assert.equal(timelines.parseTimestampToSeconds("01:60"), null);
  assert.equal(timelines.parseTimestampToSeconds("1:60:00"), null);
  assert.equal(timelines.parseTimestampToSeconds("1:02:60"), null);
  assert.equal(timelines.parseTimestampToSeconds("1:2"), null);
  assert.equal(timelines.parseTimestampToSeconds("-1:00"), null);
  assert.equal(timelines.parseTimestampToSeconds("abc"), null);
});

test("extractYouTubeChaptersFromDescription parses prefix, suffix, and bulleted chapters while ignoring prose/URLs", () => {
  const description = [
    "Watch https://youtube.com/watch?v=abc&t=1:23 for more.",
    "At 0:45 we talk about something mid-sentence.",
    "0:00 Intro",
    "00:30 - Overview",
    "1:00: Setup",
    "1:30 | Architecture",
    "[2:00] Demo",
    "(2:30) Benchmarks",
    "- 3:00 Tradeoffs",
    "Conclusion 4:00",
    "Q&A - 1:02:05",
    "See https://example.com/9:99",
  ].join("\n");

  assert.deepEqual(timelines.extractYouTubeChaptersFromDescription(description), [
    { startSeconds: 0, title: "Intro" },
    { startSeconds: 30, title: "Overview" },
    { startSeconds: 60, title: "Setup" },
    { startSeconds: 90, title: "Architecture" },
    { startSeconds: 120, title: "Demo" },
    { startSeconds: 150, title: "Benchmarks" },
    { startSeconds: 180, title: "Tradeoffs" },
    { startSeconds: 240, title: "Conclusion" },
    { startSeconds: 3725, title: "Q&A" },
  ]);

  assert.deepEqual(timelines.extractYouTubeChaptersFromDescription("0:00 Only one"), []);
  assert.deepEqual(timelines.extractYouTubeChaptersFromDescription("0:00 Intro\n0:00 Same time"), []);
  assert.deepEqual(timelines.extractYouTubeChaptersFromDescription("0:00 Intro\n5:00 Late\n2:00 Early"), []);
  assert.deepEqual(
    timelines.extractYouTubeChaptersFromDescription("0:00 Intro\n0:00 Duplicate\n1:00 Main"),
    [{ startSeconds: 0, title: "Intro" }, { startSeconds: 60, title: "Main" }],
  );
});

test("extractYouTubeChaptersFromHtml extracts description chapters and ytInitialData chapterRenderer nodes", () => {
  const htmlWithDesc = `<script>var ytInitialPlayerResponse = ${JSON.stringify({
    videoDetails: { shortDescription: "0:00 Start\n1:15 Build" },
  })};</script>`;
  assert.deepEqual(timelines.extractYouTubeChaptersFromHtml(htmlWithDesc), [
    { startSeconds: 0, title: "Start" },
    { startSeconds: 75, title: "Build" },
  ]);

  const htmlWithRenderer = `
    <script>var ytInitialPlayerResponse = {"videoDetails":{"shortDescription":"No chapters here."}};</script>
    <script>var ytInitialData = ${JSON.stringify({
      playerOverlays: {
        markers: [
          { chapterRenderer: { timeRangeStartMillis: 0, title: { simpleText: "Opening" } } },
          { chapterRenderer: { timeRangeStartMillis: "135000", title: { runs: [{ text: "Deep " }, { text: "Dive" }] } } },
        ],
      },
    })};</script>
  `;
  assert.deepEqual(timelines.extractYouTubeChaptersFromHtml(htmlWithRenderer), [
    { startSeconds: 0, title: "Opening" },
    { startSeconds: 135, title: "Deep Dive" },
  ]);
});

test("parseJson3TranscriptSegments and parseXmlTranscriptSegments require valid timestamps and decode entities", () => {
  assert.deepEqual(
    timelines.parseJson3TranscriptSegments({
      events: [
        { tStartMs: 0, segs: [{ utf8: "Hello &amp; " }, { utf8: "welcome" }] },
        { tStartMs: 1200, segs: [{ utf8: "\n" }] },
        { tStartMs: 2500, segs: [{ utf8: "Tom&#39;s demo" }] },
      ],
    }),
    [
      { startSeconds: 0, text: "Hello & welcome" },
      { startSeconds: 2.5, text: "Tom's demo" },
    ],
  );
  assert.deepEqual(
    timelines.parseJson3TranscriptSegments({ events: [{ segs: [{ utf8: "Untimed" }] }] }),
    [],
  );

  assert.deepEqual(
    timelines.parseXmlTranscriptSegments(
      '<transcript><text start="0" dur="1">Design &amp; <b>code</b></text><text start="1.5" dur="1">Tom&#39;s notes</text></transcript>',
    ),
    [
      { startSeconds: 0, text: "Design & code" },
      { startSeconds: 1.5, text: "Tom's notes" },
    ],
  );
  assert.deepEqual(
    timelines.parseXmlTranscriptSegments("<transcript><text>Untimed XML</text></transcript>"),
    [],
  );
});

test("formatTranscriptWithTimelines handles all 4 combinations and grouping boundaries", () => {
  const chapters = [
    { startSeconds: 0, title: "Intro" },
    { startSeconds: 10, title: "Setup" },
    { startSeconds: 500, title: "Trailing" },
  ];
  // Continuous 2s cadence segments to test chapter, gap (>=3s), 15s sentence-end, 30s hard-cap, and 260-char hard-cap splits
  const cadenceSegments = [
    { startSeconds: 0, text: "First" },
    { startSeconds: 1, text: "fragment." },
    { startSeconds: 5, text: "After gap." },
    { startSeconds: 10, text: "Setup starts" },
    ...Array.from({ length: 8 }, (_, idx) => ({
      startSeconds: 12 + idx * 2,
      text: idx === 7 ? "and finishes." : "more words",
    })),
    { startSeconds: 28, text: "Next after 15s." },
    ...Array.from({ length: 16 }, (_, idx) => ({
      startSeconds: 32 + idx * 2,
      text: "running",
    })),
    { startSeconds: 64, text: "A".repeat(255) },
    { startSeconds: 65, text: "After 260 char cap." },
  ];

  const timedWithChapters = timelines.formatTranscriptWithTimelines({ segments: cadenceSegments, chapters });
  assert.equal(
    timedWithChapters,
    [
      "## [00:00] Intro",
      "[00:00] First fragment.",
      "[00:05] After gap.",
      "## [00:10] Setup",
      `[00:10] Setup starts ${Array(7).fill("more words").join(" ")} and finishes.`,
      "[00:28] Next after 15s.",
      `[00:32] ${Array(15).fill("running").join(" ")}`,
      "[01:02] running",
      `[01:04] ${"A".repeat(255)}`,
      "[01:05] After 260 char cap.",
      "## [08:20] Trailing",
    ].join("\n"),
  );

  assert.equal(
    timelines.formatTranscriptWithTimelines({
      segments: [{ startSeconds: 3725, text: "One hour in." }],
    }),
    "[1:02:05] One hour in.",
  );

  assert.equal(
    timelines.formatTranscriptWithTimelines({
      chapters: chapters.slice(0, 2),
      plainText: "Untimed body text.",
    }),
    "Timelines:\n## [00:00] Intro\n## [00:10] Setup\n\nUntimed body text.",
  );

  assert.equal(
    timelines.formatTranscriptWithTimelines({ plainText: "Plain normalized text." }),
    "Plain normalized text.",
  );
});

test("extractApifyTranscriptSegments parses string, ms, and smart offset timestamps", () => {
  assert.deepEqual(
    provider.extractApifyTranscriptSegments([{ transcript: [{ text: "Hi", startTime: "01:05" }] }]),
    [{ startSeconds: 65, text: "Hi" }],
  );
  assert.deepEqual(
    provider.extractApifyTranscriptSegments([{ segments: [{ text: "Ms item", startMs: 2500 }] }]),
    [{ startSeconds: 2.5, text: "Ms item" }],
  );
  assert.deepEqual(
    provider.extractApifyTranscriptSegments([
      { text: "One", offset: 0, duration: 2200 },
      { text: "Two", offset: 2200, duration: 1500 },
    ]),
    [{ startSeconds: 0, text: "One" }, { startSeconds: 2.2, text: "Two" }],
  );
  assert.deepEqual(
    provider.extractApifyTranscriptSegments([
      { text: "Jump one", offset: 1000 },
      { text: "Jump two", offset: 3500 },
    ]),
    [{ startSeconds: 1, text: "Jump one" }, { startSeconds: 3.5, text: "Jump two" }],
  );
  assert.deepEqual(
    provider.extractApifyTranscriptSegments([
      { text: "Long video sec", offset: 1000 },
      { text: "Next sec", offset: 1003 },
    ]),
    [{ startSeconds: 1000, text: "Long video sec" }, { startSeconds: 1003, text: "Next sec" }],
  );
});

test("fetchYouTubeTranscriptResult formats timed json3/XML and Apify fallback with chapters", async () => {
  process.env.APIFY_API_TOKEN = "test-token";

  try {
    // 1. Timed json3 + description chapters
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value.includes("/watch?")) {
        return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
          videoDetails: { shortDescription: "0:00 Intro\n0:10 Setup" },
          captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?lang=en", languageCode: "en" }] } },
        })};</script>`);
      }
      return Response.json({
        events: [
          { tStartMs: 0, segs: [{ utf8: "Welcome." }] },
          { tStartMs: 10_000, segs: [{ utf8: "Install deps." }] },
        ],
      });
    };
    const json3Res = await youtube.fetchYouTubeTranscriptResult("abc123XYZ09");
    assert.equal(json3Res.transcript?.text, "## [00:00] Intro\n[00:00] Welcome.\n## [00:10] Setup\n[00:10] Install deps.");

    // 2. Timed XML + chapterRenderer
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value.includes("/watch?")) {
        return new Response(`
          <script>var ytInitialPlayerResponse = ${JSON.stringify({
            captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?lang=en", languageCode: "en" }] } },
          })};</script>
          <script>var ytInitialData = ${JSON.stringify({
            markers: [
              { chapterRenderer: { timeRangeStartMillis: 0, title: { simpleText: "Start" } } },
              { chapterRenderer: { timeRangeStartMillis: 60000, title: { simpleText: "Next" } } },
            ],
          })};</script>
        `);
      }
      return new Response('<transcript><text start="0" dur="2">Hello XML</text><text start="60" dur="2">Part two</text></transcript>');
    };
    const xmlRes = await youtube.fetchYouTubeTranscriptResult("abc123XYZ09");
    assert.equal(xmlRes.transcript?.text, "## [00:00] Start\n[00:00] Hello XML\n## [01:00] Next\n[01:00] Part two");

    // 3. Apify fallback with watch chapters + timed Apify segments
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value.includes("/watch?")) {
        return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
          videoDetails: { shortDescription: "0:00 Intro\n0:30 Main" },
          captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?lang=en", languageCode: "en" }] } },
        })};</script>`);
      }
      if (value.includes("/api/timedtext")) return new Response("");
      return Response.json([{ transcript: [{ text: "Apify start", start: 0 }, { text: "Apify main", start: 30 }] }]);
    };
    const apifyRes = await youtube.fetchYouTubeTranscriptResult("abc123XYZ09");
    assert.equal(apifyRes.transcript?.source, "apify");
    assert.equal(apifyRes.transcript?.text, "## [00:00] Intro\n[00:00] Apify start\n## [00:30] Main\n[00:30] Apify main");

    // 4. Mixed timed + untimed json3 preserves all spoken captions
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value.includes("/watch?")) {
        return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
          videoDetails: { shortDescription: "0:00 Intro\n0:30 Main" },
          captions: { playerCaptionsTracklistRenderer: { captionTracks: [{ baseUrl: "https://www.youtube.com/api/timedtext?lang=en", languageCode: "en" }] } },
        })};</script>`);
      }
      return Response.json({
        events: [
          { tStartMs: 0, segs: [{ utf8: "First line." }] },
          { segs: [{ utf8: "Untimed middle." }] },
          { tStartMs: 30_000, segs: [{ utf8: "Third line." }] },
        ],
      });
    };
    const mixedRes = await youtube.fetchYouTubeTranscriptResult("abc123XYZ09");
    assert.equal(
      mixedRes.transcript?.text,
      "Timelines:\n## [00:00] Intro\n## [00:30] Main\n\nFirst line. Untimed middle. Third line.",
    );

    // 5. Apify wrapper item with text + ISO timestamp and mixed timed/untimed fallback
    globalThis.fetch = async (url) => {
      const value = String(url);
      if (value.includes("/watch?")) return new Response("");
      return Response.json([
        {
          text: "Outer summary should not shadow segments",
          timestamp: "2026-01-01T00:00:00Z",
          segments: [
            { text: "Nested first.", start: 0 },
            { text: "Nested second.", start: 4 },
          ],
        },
      ]);
    };
    const wrapperRes = await youtube.fetchYouTubeTranscriptResult("abc123XYZ09");
    assert.equal(wrapperRes.transcript?.text, "[00:00] Nested first.\n[00:04] Nested second.");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApifyToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalApifyToken;
  }
});

test("review regressions: description clock prose, long silence offsets, wrapper items, and mixed segments", () => {
  assert.deepEqual(
    timelines.extractYouTubeChaptersFromDescription([
      "New videos every Tuesday at 9:00",
      "Live Q&A around 14:30",
      "0:00 Intro",
      "1:30 Setup",
    ].join("\n")),
    [
      { startSeconds: 0, title: "Intro" },
      { startSeconds: 90, title: "Setup" },
    ],
  );

  assert.deepEqual(
    provider.extractApifyTranscriptSegments([
      { text: "Before silence", offset: 1000 },
      { text: "After silence", offset: 1120 },
    ]),
    [
      { startSeconds: 1000, text: "Before silence" },
      { startSeconds: 1120, text: "After silence" },
    ],
  );

  assert.deepEqual(
    provider.extractApifyTranscriptSegments([
      {
        text: "Outer text",
        timestamp: "2026-01-01T00:00:00Z",
        segments: [
          { text: "Inner one", start: 0 },
          { text: "Inner two", start: 5 },
        ],
      },
    ]),
    [
      { startSeconds: 0, text: "Inner one" },
      { startSeconds: 5, text: "Inner two" },
    ],
  );

  assert.equal(
    timelines.formatTranscriptWithTimelines({
      segments: [{ startSeconds: 0, text: "First." }, { startSeconds: 5, text: "Third." }],
      plainText: "First. Untimed second. Third.",
    }),
    "First. Untimed second. Third.",
  );
});
