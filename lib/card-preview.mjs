// Which picture a card shows on top, and what a click on it opens.
// Pure module — node:test loads it directly.

function isWebUrl(url) {
  return /^https?:\/\//i.test(String(url ?? "").trim());
}

/**
 * The site's own preview image wins; otherwise the first attached image stands in.
 * A card saved from a website opens that website either way, so a screenshot added
 * as a thumbnail doesn't take over the link. Without a web address, the image opens.
 * `coversAttachment` means the click opens the attached image itself, so the card
 * need not list that file again below.
 * @param {{ type: string, url?: string | null, ogImage?: string | null, attachments?: Array<{ url: string, contentType?: string }> | null }} item
 * @param {Set<string>} [failedUrls] images that would not load
 * @returns {{ src: string, href: string | undefined, opensLink: boolean, isSiteImage: boolean, coversAttachment: boolean } | null}
 */
export function cardPreview(item, failedUrls = new Set()) {
  if (item.ogImage && !failedUrls.has(item.ogImage) && (item.type === "link" || item.type === "clip")) {
    return { src: item.ogImage, href: item.url || undefined, opensLink: true, isSiteImage: true, coversAttachment: false };
  }
  const image = (item.attachments || []).find(a => a.contentType?.startsWith("image/") && !failedUrls.has(a.url));
  if (!image) return null;
  const opensLink = isWebUrl(item.url);
  return {
    src: image.url,
    href: opensLink ? String(item.url).trim() : image.url,
    opensLink,
    isSiteImage: false,
    coversAttachment: !opensLink,
  };
}
