import { importSiteLinks, parseLink, siteHost } from "./template-site-import";

export const openStatuses = ["pending", "in_progress", "paused", "overdue", "reassigned"] as const;

export type Candidate = {
  id: string;
  name: string;
  updatedAt?: string;
  templateSiteAsset?: { name: string; url?: string | null; type: string } | null;
};

export type CompletionRow = {
  updatedAt?: string;
  taskId: string;
  link: string;
  username: string;
  email: string;
  password: string;
};

const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

function matchTask(link: string, tasks: Candidate[]) {
  const url = parseLink(link);
  if (!url) return "";
  const host = siteHost(url);
  const exact = tasks.filter(t => parseLink(t.templateSiteAsset?.url ?? "")?.href === url.href);
  if (exact.length) return exact.length === 1 ? exact[0].id : "";
  // A short link cannot identify its destination without a matching saved URL.
  if (["rebrand.ly", "bit.ly", "tinyurl.com"].includes(host)) return "";
  const type = tasks[0]?.templateSiteAsset?.type ?? "social_site";
  const name = normalize(importSiteLinks(link, type, []).rows[0]?.name ?? host);
  const matches = tasks.filter(task => {
    const asset = task.templateSiteAsset;
    const base = parseLink(asset?.url ?? "");
    if (base && (siteHost(base) === host || host.endsWith("." + siteHost(base)))) return true;
    const taskName = task.name.replace(/\s*(?:task)?\s*(?:-\s*\d+)?$/i, "");
    return [asset?.name, taskName].some(n => n && normalize(n) === name);
  });
  return matches.length === 1 ? matches[0].id : "";
}

// Accept a copied Sheets range (optional leading index), or plain/Markdown links.
export function completionRows(text: string, tasks: Candidate[], clientEmail: string) {
  const rows: CompletionRow[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = line.split("\t");
    const index = cells.length >= 5 && !/^https?:\/\//i.test(cells[0].trim()) ? 1 : 0;
    if (/^link$/i.test(cells[index].trim())) continue;
    if (/^\s*\|?[\s:|-]+\s*$/.test(line)) continue;
    const links = cells.length > 1
      ? [cells[index].trim()]
      : line.replace(/\[[^\]]*\]\((https?:\/\/[^)]+)\)/gi, "$1")
          .match(/https?:\/\/[^\s<>"|]+/gi) ?? [line.trim()];
    for (const link of links) {
      const taskId = matchTask(link, tasks);
      const profile = parseLink(link);
      const handle = profile?.pathname.split("/").filter(Boolean).pop()?.replace(/^@/, "");
      rows.push({
        taskId, link,
        updatedAt: tasks.find(t => t.id === taskId)?.updatedAt,
        username: cells[index + 1]?.trim() ?? handle ?? "",
        email: cells[index + 2]?.trim() || clientEmail,
        password: cells[index + 3] ?? "",
      });
    }
  }
  return rows;
}

export function rowErrors(rows: CompletionRow[]) {
  const urls = rows.map(row => parseLink(row.link)?.href);
  return rows.map((row, i) => {
    const url = urls[i];
    if (!url) return "Invalid link";
    if (!row.taskId) return "Select a task";
    if (rows.some((other, j) => i !== j && other.taskId === row.taskId)) return "Duplicate task";
    if (urls.indexOf(url) !== urls.lastIndexOf(url)) return "Duplicate link";
    return "";
  });
}
