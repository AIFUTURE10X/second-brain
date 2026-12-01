import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const sourcePath = new URL("../lib/youtube.ts", import.meta.url);
const providerSourcePath = new URL("../lib/youtube-transcript-provider.ts", import.meta.url);
const timelinesSourcePath = new URL("../lib/youtube-timelines.ts", import.meta.url);
const timelinesSource = await readFile(timelinesSourcePath, "utf8");
const timelinesTranspiled = ts.transpileModule(timelinesSource, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const providerSource = (await readFile(providerSourcePath, "utf8"))
  .replaceAll('"./youtube-timelines"', '"./youtube-timelines.mjs"');
const providerTranspiled = ts.transpileModule(providerSource, {
  compilerOptions: { module: ts.ModuleKind.ES2022, target: ts.ScriptTarget.ES2022 },
}).outputText;
const source = (await readFile(sourcePath, "utf8"))
  .replaceAll('"./youtube-transcript-provider"', '"./youtube-transcript-provider.mjs"')
  .replaceAll('"./youtube-timelines"', '"./youtube-timelines.mjs"');
const transpiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ES2022,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const tempDir = await mkdtemp(path.join(tmpdir(), "second-brain-youtube-"));
const tempModule = path.join(tempDir, "youtube.mjs");
await writeFile(path.join(tempDir, "youtube-timelines.mjs"), timelinesTranspiled);
await writeFile(path.join(tempDir, "youtube-transcript-provider.mjs"), providerTranspiled);
await writeFile(tempModule, transpiled);
const youtube = await import(pathToFileURL(tempModule).href);
const originalFetch = globalThis.fetch;
const originalApifyToken = process.env.APIFY_API_TOKEN;

test("extractYouTubeId handles common YouTube URL forms", () => {
  assert.equal(youtube.extractYouTubeId("https://www.youtube.com/watch?v=abc123XYZ09"), "abc123XYZ09");
  assert.equal(youtube.extractYouTubeId("https://youtu.be/abc123XYZ09?t=42"), "abc123XYZ09");
  assert.equal(youtube.extractYouTubeId("https://www.youtube.com/shorts/abc123XYZ09"), "abc123XYZ09");
  assert.equal(youtube.extractYouTubeId("https://www.youtube.com/embed/abc123XYZ09"), "abc123XYZ09");
  assert.equal(youtube.extractYouTubeId("https://example.com/watch?v=abc123XYZ09"), null);
});

test("parseYouTubeTranscriptPayload joins json3 caption segments", () => {
  const text = youtube.parseYouTubeTranscriptPayload(JSON.stringify({
    events: [
      { segs: [{ utf8: "First" }, { utf8: " point." }] },
      { segs: [{ utf8: "\n" }] },
      { segs: [{ utf8: "Second point" }] },
    ],
  }));

  assert.equal(text, "First point. Second point");
});

test("parseYouTubeTranscriptPayload decodes XML caption fallback", () => {
  const text = youtube.parseYouTubeTranscriptPayload(
    '<transcript><text start="0" dur="1">Design &amp; code</text><text start="1" dur="1">Tom&#39;s notes</text></transcript>',
  );

  assert.equal(text, "Design & code Tom's notes");
});

test("extractApifyTranscriptText supports plain text and segment outputs", () => {
  assert.equal(
    youtube.extractApifyTranscriptText([{ transcript: "A complete transcript." }]),
    "A complete transcript.",
  );

  assert.equal(
    youtube.extractApifyTranscriptText([{ transcript: [{ text: "First part" }, { text: "second part" }] }]),
    "First part second part",
  );
});

test("transcript fetch falls back when YouTube returns empty timed-text responses", async () => {
  process.env.APIFY_API_TOKEN = "test-token";
  const captionUrls = Array.from({ length: 5 }, (_, index) => `https://www.youtube.com/api/timedtext?lang=en&track=${index}`);
  const calls = [];
  globalThis.fetch = async (url) => {
    const value = String(url);
    calls.push(value);
    if (value.includes("/watch?")) {
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
        captions: { playerCaptionsTracklistRenderer: { captionTracks: captionUrls.map((baseUrl) => ({ baseUrl, languageCode: "en" })) } },
      })};</script>`);
    }
    if (value.includes("/api/timedtext")) return new Response("");
    if (value.includes("api.apify.com")) {
      return Response.json([{ success: true, transcript: "Fallback transcript text." }], { status: 201 });
    }
    return new Response("", { status: 404 });
  };

  try {
    const result = await youtube.fetchYouTubeTranscriptResult("https://youtu.be/abc123XYZ09");
    assert.equal(result.failure, null);
    assert.equal(result.transcript?.source, "apify");
    assert.equal(result.transcript?.text, "Fallback transcript text.");
    assert.equal(calls.filter((url) => url.includes("/api/timedtext")).length, 5);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApifyToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalApifyToken;
  }
});

test("transcript fetch returns the preferred caption without waiting for slower tracks", async () => {
  let lowerTrackAborted = false;
  globalThis.fetch = async (url, options = {}) => {
    const value = String(url);
    if (value.includes("/watch?")) {
      return new Response(`<script>var ytInitialPlayerResponse = ${JSON.stringify({
        captions: { playerCaptionsTracklistRenderer: { captionTracks: [
          { baseUrl: "https://www.youtube.com/api/timedtext?track=preferred", languageCode: "en" },
          { baseUrl: "https://www.youtube.com/api/timedtext?track=slow", languageCode: "fr", kind: "asr" },
        ] } },
      })};</script>`);
    }
    if (value.includes("track=preferred")) {
      return Response.json({ events: [{ segs: [{ utf8: "Preferred caption." }] }] });
    }
    if (value.includes("track=slow")) {
      return new Promise((_, reject) => {
        options.signal.addEventListener("abort", () => {
          lowerTrackAborted = true;
          reject(new DOMException("Aborted", "AbortError"));
        }, { once: true });
      });
    }
    throw new Error(`Unexpected request: ${value}`);
  };

  try {
    const result = await Promise.race([
      youtube.fetchYouTubeTranscriptResult("abc123XYZ09"),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Waited for lower-priority caption")), 500)),
    ]);
    assert.equal(result.transcript?.text, "Preferred caption.");
    assert.equal(result.transcript?.source, "youtube-captions");
    assert.equal(lowerTrackAborted, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("transcript fetch reports missing and rejected fallback credentials", async () => {
  globalThis.fetch = async (url) => String(url).includes("api.apify.com")
    ? new Response("", { status: 401 })
    : new Response("");

  try {
    delete process.env.APIFY_API_TOKEN;
    assert.equal((await youtube.fetchYouTubeTranscriptResult("abc123XYZ09")).failure, "fallback-not-configured");
    process.env.APIFY_API_TOKEN = "rejected-token";
    assert.equal((await youtube.fetchYouTubeTranscriptResult("abc123XYZ09")).failure, "fallback-auth");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalApifyToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalApifyToken;
  }
});

test("extractYouTubeDescriptionLinksFromHtml reads links from video descriptions", () => {
  const html = `
    <script>
      var ytInitialPlayerResponse = {
        "videoDetails": {
          "shortDescription": "Main app: https://example.com/app\\nDocs https://docs.example.com/start."
        }
      };
    </script>
  `;

  assert.deepEqual(youtube.extractYouTubeDescriptionLinksFromHtml(html), [
    { url: "https://example.com/app", label: "Main app" },
    { url: "https://docs.example.com/start", label: "Docs" },
  ]);
});

test("extractLinksFromYouTubeDescription unwraps YouTube redirect links and dedupes", () => {
  const description = [
    "Official app: https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fapp.example.com%2Fdownload&redir_token=abc",
    "Again https://app.example.com/download",
  ].join("\n");

  assert.deepEqual(youtube.extractLinksFromYouTubeDescription(description), [
    { url: "https://app.example.com/download", label: "Official app" },
  ]);
});

test("appendYouTubeDescriptionLinksToNotes preserves user notes and avoids duplicate blocks", () => {
  const links = [
    { url: "https://example.com", label: "Website" },
    { url: "https://apps.apple.com/app/example", label: "" },
  ];

  const note = youtube.appendYouTubeDescriptionLinksToNotes("My saved note", links);

  assert.equal(note, [
    "My saved note",
    "",
    "Links from YouTube description:",
    "- Website: https://example.com",
    "- https://apps.apple.com/app/example",
  ].join("\n"));

  assert.equal(youtube.appendYouTubeDescriptionLinksToNotes(note, links), note);
});

const transcriptUiSource = await readFile(
  new URL("../components/brain/TranscriptSection.tsx", import.meta.url), "utf8");

test("transcript section does not offer a paid fetch while the stored copy is loading", () => {
  // The initial read is always in flight on mount. If `loading` started false,
  // the first render would claim no transcript exists and show a Fetch button
  // for a card that already has one — inviting a pointless $0.01 re-fetch.
  assert.match(transcriptUiSource, /const \[loading, setLoading\] = useState\(true\)/);
  // And the button itself stays out of the DOM until that read settles.
  assert.match(transcriptUiSource, /\{!loading && \(\s*<button/);
});

test("transcript section stops clicks escaping to the card it sits in", () => {
  // The expanded grid card collapses on any body click, so controls that let
  // the event bubble would shut the card the moment you used them.
  assert.match(transcriptUiSource, /const stop = \(e: React\.MouseEvent\) => e\.stopPropagation\(\)/);
  assert.match(transcriptUiSource, /aria-label="Video transcript"[\s\S]{0,200}onClick=\{stop\}|onClick=\{stop\}[\s\S]{0,200}aria-label="Video transcript"/);
});

test("stored transcripts can be copied directly from the header", () => {
  // A fetched transcript should not have to be opened before its text can be
  // copied. The header control also keeps the action visible on long cards.
  const headerSource = transcriptUiSource.slice(
    transcriptUiSource.indexOf("<span className={inline"),
    transcriptUiSource.indexOf("{/* Withheld until the initial read settles."),
  );
  assert.match(
    headerSource,
    /onClick=\{e => \{ stop\(e\); copy\(\); \}\}[\s\S]{0,200}>Copy<\/button>/,
  );
});

test("transcript failures remain visible below the Fetch control", () => {
  assert.match(transcriptUiSource, /const \[fetchError, setFetchError\] = useState\(""\)/);
  assert.match(transcriptUiSource, /role="alert"/);
  assert.match(transcriptUiSource, /\{fetchError\}/);
});

const transcriptRouteSource = await readFile(
  new URL("../app/api/transcript/route.ts", import.meta.url), "utf8");

test("transcript route leaves enough time for caption probes and provider fallback", () => {
  assert.match(transcriptRouteSource, /export const maxDuration = 120/);
  assert.match(transcriptRouteSource, /fetchYouTubeTranscriptResult/);
  assert.match(transcriptRouteSource, /fallback-auth/);
});
