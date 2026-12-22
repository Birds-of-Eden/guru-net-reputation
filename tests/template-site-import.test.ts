import assert from "node:assert/strict";
import test from "node:test";
import { importSiteLinks, siteDefaults } from "../lib/template-site-import";

test("every category uses its own defaults and keeps the pasted URL", () => {
  for (const [type, defaults] of siteDefaults) {
    for (const site of defaults) {
      const url = new URL("/profile/Example", site.url).href;
      const { rows } = importSiteLinks(url, type, []);
      assert.deepEqual(rows, [{ ...site, url }]);
    }
  }
});

test("mixed Markdown table uses other categories, backup sites and hosted domains", () => {
  const urls = [
    "https://youtube.com/@example", "https://hub.docker.com/u/example",
    "https://example.wordpress.com/", "https://example.webflow.io",
    "https://example.substack.com/", "https://unsplash.com/@example",
  ];
  const table = urls.map(url => `| [${url}](${url}) |`).join("\n");
  const { rows, unknown } = importSiteLinks(table, "social_site", []);
  assert.deepEqual(unknown, []);
  assert.deepEqual(rows.map(row => row.url), urls);
  assert.deepEqual(rows.map(row => row.name), [
    "YouTube", "Docker Hub", "WordPress", "Webflow", "Substack", "Unsplash",
  ]);
  assert.deepEqual(rows.map(row => row.defaultPostingFrequency), [0, 0, 1, 0, 1, 0]);
  assert.equal(rows[0].defaultIdealDurationMinutesForPosting, 0);
});

test("skips duplicates without merging separate profiles or matching misleading domains", () => {
  const result = importSiteLinks(
    "https://youtube.com/a https://youtube.com/b,https://youtube.com/b\nhttps://notyoutube.com/c",
    "other_asset", [{ url: "https://youtube.com/a" }],
  );
  assert.equal(result.duplicates, 2);
  assert.deepEqual(result.rows.map(row => row.name), ["YouTube", "notyoutube.com"]);
  assert.deepEqual(result.unknown, ["notyoutube.com"]);
  assert.equal(result.rows[1].defaultPostingFrequency, 1);
});
