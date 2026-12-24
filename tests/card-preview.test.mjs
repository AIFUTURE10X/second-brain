import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { cardPreview } from "../lib/card-preview.mjs";

const SITE = "https://example.com/page";
const shot = { url: "https://blob.example/shot.png", contentType: "image/png" };
const pdf = { url: "https://blob.example/a.pdf", contentType: "application/pdf" };

test("a screenshot added to a saved website opens the website and stays listed", () => {
  for (const type of ["link", "clip", "note"]) {
    const preview = cardPreview({ type, url: SITE, ogImage: "", attachments: [pdf, shot] });
    assert.equal(preview.src, shot.url);
    assert.equal(preview.href, SITE);
    assert.equal(preview.opensLink, true);
    assert.equal(preview.coversAttachment, false);
  }
});

test("a screenshot standing in for a broken site image still opens the website", () => {
  const ogImage = "https://example.com/og.png";
  const item = { type: "link", url: SITE, ogImage, attachments: [shot] };
  assert.equal(cardPreview(item).src, ogImage);
  assert.equal(cardPreview(item).href, SITE);
  const fallback = cardPreview(item, new Set([ogImage]));
  assert.equal(fallback.src, shot.url);
  assert.equal(fallback.href, SITE);
});

test("an image on a card without a web address opens the image", () => {
  for (const url of ["", undefined, "C:\\Photos", "file:///C:/a.html"]) {
    const preview = cardPreview({ type: "note", url, attachments: [shot] });
    assert.equal(preview.href, shot.url);
    assert.equal(preview.opensLink, false);
    assert.equal(preview.coversAttachment, true);
  }
});

test("no usable image means no preview", () => {
  assert.equal(cardPreview({ type: "link", url: SITE, attachments: [pdf] }), null);
  assert.equal(cardPreview({ type: "link", url: SITE, attachments: [shot] }, new Set([shot.url])), null);
});

test("every card layout takes its preview link from cardPreview", async () => {
  const source = await readFile(new URL("../components/brain/ItemCard.tsx", import.meta.url), "utf8");
  assert.match(source, /cardPreview\(item, failedPreviewUrls\)/);
  assert.equal(source.match(/href=\{preview\.href\}/g)?.length, 3);
});
