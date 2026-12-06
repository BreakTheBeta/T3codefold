const REPO = "BreakTheBeta/T3codefold";

export const RELEASES_URL = `https://github.com/${REPO}/releases`;
export const NIGHTLY_RELEASES_URL = `${RELEASES_URL}?q=nightly&expanded=true`;

const API_URL = `https://api.github.com/repos/${REPO}/releases`;

export type ReleaseChannel = "stable" | "nightly";

export function withChannel(href: string, channel: ReleaseChannel): string {
  const url = new URL(href, "https://t3.codes");
  if (channel === "nightly") url.searchParams.set("channel", "nightly");
  else url.searchParams.delete("channel");
  return `${url.pathname}${url.search}${url.hash}`;
}

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

export interface Release {
  tag_name: string;
  html_url: string;
  published_at: string;
  assets: ReleaseAsset[];
}

function cacheKey(channel: ReleaseChannel) {
  return `fold-desktop-${channel}-release`;
}

async function fetchDesktopRelease(channel: ReleaseChannel): Promise<Release> {
  const feed = channel === "stable" ? "latest" : "nightly";
  const response = await fetch(`${API_URL}/tags/fold-desktop-${feed}`);
  if (response.ok) return response.json();
  if (response.status !== 404) throw new Error(`Fold release lookup failed (${response.status})`);
  // Older Fold previews predate the dedicated desktop feeds. APK and server
  // releases cannot supply desktop installers, even when GitHub marks them latest.
  const fallback = await fetch(`${API_URL}?per_page=100`);
  if (!fallback.ok) throw new Error(`Fold release lookup failed (${fallback.status})`);
  const list: Release[] = await fallback.json();
  const release = Array.isArray(list)
    ? list.find(
        (item) =>
          item.tag_name.startsWith("fold-preview-v") &&
          item.tag_name.includes("-nightly.") === (channel === "nightly") &&
          item.assets.some((asset) => /\.(exe|dmg|AppImage)$/.test(asset.name)),
      )
    : undefined;
  if (!release) throw new Error(`No Fold desktop ${channel} release is available`);
  return release;
}

export async function fetchLatestRelease(channel: ReleaseChannel = "stable"): Promise<Release> {
  const key = cacheKey(channel);
  let cached: string | null = null;
  try {
    cached = sessionStorage.getItem(key);
  } catch {}
  if (cached) return JSON.parse(cached);

  const data = await fetchDesktopRelease(channel);

  if (data?.assets) {
    try {
      sessionStorage.setItem(key, JSON.stringify(data));
    } catch {}
  }

  return data;
}

// A load superseded by a newer one resolves undefined, even for the same channel.
export function createLatestReleaseLoader() {
  let latest = 0;
  return async (channel: ReleaseChannel): Promise<Release | undefined> => {
    const load = ++latest;
    try {
      const release = await fetchLatestRelease(channel);
      return load === latest ? release : undefined;
    } catch (error) {
      if (load === latest) throw error;
    }
  };
}
