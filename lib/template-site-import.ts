import {
  DEFAULT_SOCIAL_SITES, DEFAULT_WEB2_SITES, DEFAULT_ADDITIONAL_SITES,
  BACKUP_SOCIAL_SITES, BACKUP_WEB2_SITES, BACKUP_ADDITIONAL_SITES,
} from "../Data/template_site";

type SiteDefault = (typeof DEFAULT_SOCIAL_SITES)[number];

export const siteDefaults = new Map<string, SiteDefault[]>([
  ["social_site", DEFAULT_SOCIAL_SITES],
  ["web2_site", DEFAULT_WEB2_SITES],
  ["other_asset", DEFAULT_ADDITIONAL_SITES],
]);

const backups = [
  ...BACKUP_SOCIAL_SITES, ...BACKUP_WEB2_SITES, ...BACKUP_ADDITIONAL_SITES,
];

function domain(url: URL) {
  return url.hostname.replace(/^www\./, "");
}

// Hosted profiles can use a different domain from the platform homepage.
const aliases = new Map([
  ["webflow.io", "webflow.com"],
  ["youtu.be", "youtube.com"],
  ["wixsite.com", "wix.com"],
]);

function parseLink(value: string) {
  try {
    const url = new URL(value);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
      return null;
    return url;
  } catch {
    return null;
  }
}

export function importSiteLinks(text: string, type: string, existing: { url?: string }[]) {
  const catalog = [
    ...(siteDefaults.get(type) ?? []),
    ...Array.from(siteDefaults.values()).flat(),
    ...backups,
  ].map(site => ({ site, host: domain(new URL(site.url)) }));
  const seen = new Set(existing.map(row => parseLink(row.url ?? "")?.href));
  const rows: SiteDefault[] = [];
  const unknown = new Set<string>();
  let duplicates = 0;
  const links = text
    .replace(/\[[^\]\n]*\]\((https?:\/\/[^)]+)\)/gi, " $1 ")
    .replace(/[,;](?=https?:\/\/)/gi, " ")
    .match(/https?:\/\/[^\s<>"|`]+/gi) ?? [];

  for (const link of links) {
    const value = link.replace(/[.,;]+$/, "");
    const url = parseLink(value);
    if (!url) continue;
    if (seen.has(url.href)) {
      duplicates++;
      continue;
    }
    seen.add(url.href);
    const host = domain(url);
    const matches = (base: string) => host === base || host.endsWith("." + base);
    const alias = Array.from(aliases).find(([base]) => matches(base))?.[1];
    const match = catalog.find(entry => matches(entry.host) || entry.host === alias);
    if (match) {
      rows.push({ ...match.site, url: value });
    } else {
      unknown.add(host);
      rows.push({
        name: host, url: value, isRequired: false,
        defaultIdealDurationMinutes: 30,
        defaultIdealDurationMinutesForPosting: 30,
        defaultPostingFrequency: 1,
      });
    }
  }
  return { rows, unknown: [...unknown], duplicates };
}
