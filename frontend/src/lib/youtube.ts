export const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

const YOUTUBE_HOSTS = ['youtube.com', 'youtube-nocookie.com', 'youtu.be'];

export type YouTubeTarget =
  | { kind: 'video'; videoId: string }
  | { kind: 'live-channel' };

export function isYouTubeUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return YOUTUBE_HOSTS.some(h => host === h || host.endsWith('.' + h));
}

export function parseYouTubeUrl(url: string): YouTubeTarget | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!isYouTubeUrl(url)) return null;

  const host = u.hostname.toLowerCase();
  const segments = u.pathname.split('/').filter(Boolean);

  if (host === 'youtu.be' || host.endsWith('.youtu.be')) {
    const id = segments[0];
    return id && YOUTUBE_ID.test(id) ? { kind: 'video', videoId: id } : null;
  }

  const v = u.searchParams.get('v');
  if (v && YOUTUBE_ID.test(v)) return { kind: 'video', videoId: v };

  if (segments.length >= 2 && ['embed', 'v', 'live', 'shorts'].includes(segments[0])) {
    const id = segments[1];
    if (YOUTUBE_ID.test(id)) return { kind: 'video', videoId: id };
  }

  if (segments.length >= 2 && segments[segments.length - 1] === 'live') {
    return { kind: 'live-channel' };
  }

  return null;
}

export function extractYouTubeId(html: string): string | null {
  const patterns = [
    /videoId\s*:\s*['"]([^'"]+)['"]/,
    /"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/,
    /rel=["']canonical["']\s+href=["'][^"']*[?&]v=([A-Za-z0-9_-]{11})/,
    /youtube(?:-nocookie)?\.com\/embed\/([A-Za-z0-9_-]{11})/,
  ];
  for (const re of patterns) {
    const id = html.match(re)?.[1];
    if (id && YOUTUBE_ID.test(id)) return id;
  }
  return null;
}

export function youtubeEmbedUrl(videoId: string): string {
  const params = new URLSearchParams({
    autoplay: '1',
    mute: '1',
    playsinline: '1',
    rel: '0',
    modestbranding: '1',
    iv_load_policy: '3',
  });
  return `https://www.youtube-nocookie.com/embed/${videoId}?${params.toString()}`;
}
