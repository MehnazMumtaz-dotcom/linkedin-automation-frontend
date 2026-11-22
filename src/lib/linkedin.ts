/**
 * Client-side LinkedIn helpers.
 *
 * All LinkedIn network access (session validation, scraping, messaging) runs in
 * the backend services — the frontend only needs URL parsing and shared types.
 */

export interface LinkedInProfile {
  name: string;
  headline: string;
  location: string;
  profileUrl: string;
  vanityName: string;
}

export interface LinkedInPost {
  urn: string;
  text: string;
  postedDate: string;
  reactionsCount: number;
  commentsCount: number;
  repostsCount: number;
  postUrl: string;
  imageUrls: string[];
  videoUrl: string | null;
  articleUrl: string | null;
}

/** Extracts the vanity name from a profile URL, e.g. linkedin.com/in/jane-doe → "jane-doe". */
export function extractVanityName(url: string): string {
  const match = url.match(/linkedin\.com\/in\/([^/?#]+)/i);
  if (!match) throw new Error(`Invalid LinkedIn profile URL: ${url}`);
  return match[1].replace(/\/$/, "");
}
