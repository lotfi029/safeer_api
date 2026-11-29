import { z } from 'zod';

/**
 * C10: a URL that is stored and rendered on the public site (page-section
 * buttons, partner links, social links). zod's `.url()` accepts any scheme
 * — `javascript:alert(1)` included — so an editor could plant stored XSS.
 * Allowed: absolute `https:` / `http:` / `mailto:` / `tel:` URLs, and, where
 * `relative` is set, a site-relative path `/…` (never `//host`, which a
 * browser treats as another origin).
 */
const ALLOWED_SCHEMES = new Set(['https:', 'http:', 'mailto:', 'tel:']);
export const SITE_PATH_RE = /^\/(?!\/)[^\s\\]*$/;

export function isSafeUrl(value: string, relative: boolean): boolean {
  if (relative && SITE_PATH_RE.test(value)) return true;
  if (/[\s\\]/.test(value)) return false;
  try {
    const url = new URL(value);
    if (!ALLOWED_SCHEMES.has(url.protocol)) return false;
    return url.protocol === 'mailto:' || url.protocol === 'tel:' || Boolean(url.hostname);
  } catch {
    return false;
  }
}

/**
 * A12: where an embedded map may come from — `https:` only, and only these
 * embed endpoints, because the frontend puts the URL straight into an
 * iframe's `src`. Each entry is a host plus a path prefix.
 */
export const MAP_EMBED_ALLOW_LIST: ReadonlyArray<{ host: string; pathPrefix: string }> = [
  { host: 'www.google.com', pathPrefix: '/maps/embed' },
  { host: 'www.openstreetmap.org', pathPrefix: '/' },
];

export function isMapEmbedUrl(value: string): boolean {
  if (!isSafeUrl(value, false)) return false;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  return MAP_EMBED_ALLOW_LIST.some(({ host, pathPrefix }) => url.hostname === host && url.pathname.startsWith(pathPrefix));
}

/** A12: `site_settings.map_embed_url` — a safeUrl() that is also an allow-listed https map embed. */
export function mapEmbedUrl() {
  return z
    .string()
    .trim()
    .max(500)
    .refine(isMapEmbedUrl, { message: 'must be an https Google Maps embed (www.google.com/maps/embed…) or OpenStreetMap (www.openstreetmap.org) URL' });
}

/**
 * 026: a YouTube video link for a page section (the home hero). https only,
 * no userinfo or port, a YouTube host, and an 11-character video id in one
 * of the forms YouTube shares: /watch?v=ID, /shorts/ID, /embed/ID, /live/ID,
 * youtu.be/ID. The frontend embeds only the id, through youtube-nocookie.
 */
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com']);
const YOUTUBE_ID_RE = /^[\w-]{11}$/;

export function youTubeVideoId(value: string): string | null {
  if (!isSafeUrl(value, false)) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  let id: string | null = null;
  if (url.hostname === 'youtu.be') {
    id = url.pathname.split('/')[1] ?? null;
  } else if (YOUTUBE_HOSTS.has(url.hostname)) {
    const [, first, second] = url.pathname.split('/');
    id = first === 'watch' ? url.searchParams.get('v') : ['shorts', 'embed', 'live'].includes(first) ? (second ?? null) : null;
  }
  return id && YOUTUBE_ID_RE.test(id) ? id : null;
}

export function youtubeVideoUrl() {
  return z
    .string()
    .trim()
    .max(255)
    .refine((v) => youTubeVideoId(v) !== null, {
      message: 'must be an https YouTube video link (youtube.com/watch?v=…, youtu.be/…, /shorts/…, /embed/… or /live/…)',
    });
}

export function safeUrl({ relative = false, max = 255 }: { relative?: boolean; max?: number } = {}) {
  return z
    .string()
    .trim()
    .max(max)
    .refine((v) => isSafeUrl(v, relative), {
      message: relative
        ? 'must be an http(s), mailto: or tel: URL, or a site path starting with a single /'
        : 'must be an http(s), mailto: or tel: URL',
    });
}
