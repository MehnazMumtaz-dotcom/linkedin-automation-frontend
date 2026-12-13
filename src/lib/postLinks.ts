/** Outcome of one profile's post scrape, reported by the Python scraper. */
export interface PostsStatus {
  state: "complete" | "fewer" | "partial" | "failed";
  requested: number;
  collected: number;
  message: string;
}

const POST_URL_RE =
  /^https:\/\/www\.linkedin\.com\/(?:feed\/update\/urn:li:(?:activity|ugcPost|share):\d{5,}|posts\/[^/?#]+)\/?(?:[?#].*)?$/;

/** The scraped permalink if it really points at one LinkedIn post, otherwise null. Never builds a URL. */
export function getPostLink(postUrl: string | null | undefined): string | null {
  const url = (postUrl || "").trim();
  return POST_URL_RE.test(url) ? url : null;
}
