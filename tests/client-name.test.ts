import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { mock } from "node:test";
import { Prisma } from "@prisma/client";
import { NextRequest } from "next/server";
import { clientNameError, DUPLICATE_CLIENT_NAME } from "../lib/client-name";

// Substitute the DB, auth and notifications before loading the real route
// handlers. No environment files, external requests or persistent test rows.
const loadRoute = createRequire(__filename);
function stub(path: string, exports: unknown) {
  const id = loadRoute.resolve(path);
  loadRoute.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

type Row = { id: string; status?: string; name: string; company?: string; socialMedia?: unknown };
const rows = new Map<string, Row>();
const locks = new Map<string, Promise<void>>();
let sequence = 0;
let templateClaims = 0;

const client = {
  findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id),
  findFirst: async () => null,
  async create({ data }: { data: Row }) {
    await new Promise(resolve => setImmediate(resolve));
    const row = { ...data, id: String(++sequence) };
    rows.set(row.id, row);
    return row;
  },
  async update({ where, data }: { where: { id: string }; data: Partial<Row> }) {
    await new Promise(resolve => setImmediate(resolve));
    const row = rows.get(where.id)!;
    Object.assign(row, Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)));
    return row;
  },
  updateMany: async ({ where, data }: Prisma.ClientUpdateManyArgs) => {
    const row = rows.get(String(where?.id));
    if (!row || row.status === "deleted") return { count: 0 };
    if (data.status) {
      assert.deepEqual(data, { status: "deleted" });
      row.status = "deleted";
    }
    return { count: 1 };
  },
};

const db = {
  client,
  user: { findMany: async () => [] },
  async $queryRaw(parts: TemplateStringsArray, ...args: Prisma.Sql["values"]) {
    const { text, values } = Prisma.sql(parts, ...args);
    assert.match(text, /lower\(btrim\(regexp_replace/);
    const pattern = new RegExp(String(values[0]), "gu");
    const key = (s: string) => s.replace(pattern, " ").trim().toLowerCase();
    const desired = String(values[1]);
    const excluded = text.includes("id <>") ? values[2] : undefined;
    return [...rows.values()].filter(row => row.id !== excluded && key(row.name) === desired);
  },
  task: { groupBy: async () => [], findMany: async () => [] },
  assignment: { findMany: async () => [] },
  clientTeamMember: { deleteMany: async () => ({ count: 0 }) },
  package: { findUnique: async () => ({ id: "pkg" }) },
  template: {
    findUnique: async () => ({ packageId: "pkg", status: "approved" }),
    findFirst: async () => templateClaims ? null : { id: "template" },
    update: async () => { templateClaims++; },
  },
  async $transaction(run: (tx: unknown) => Promise<unknown>, options?: { isolationLevel: string }) {
    const releases: (() => void)[] = [];
    async function lock(key: string) {
      const previous = locks.get(key);
      const next = new Promise<void>(resolve => releases.push(resolve));
      locks.set(key, next);
      await previous;
    }
    try {
      return await run({
        ...db,
        async $queryRaw(parts: TemplateStringsArray, ...args: Prisma.Sql["values"]) {
          const { text, values } = Prisma.sql(parts, ...args);
          if (text.includes('FROM "Template"')) return [];
          assert.equal(options?.isolationLevel, "ReadCommitted");
          if (text.includes("FOR UPDATE")) {
            const id = String(values[0]);
            await lock("row:" + id);
            return [rows.get(id)];
          }
          // Only serialize at the actual advisory lock statement. The write
          // yields above so a missing or incorrectly keyed lock exposes races.
          const advisory = text.includes("pg_advisory_xact_lock");
          if (advisory) {
            const desired = String(values[0]);
            await lock("name:" + desired);
            return [{ result: 1 }];
          }
          assert.match(text, /lower\(btrim\(regexp_replace/);
          const pattern = new RegExp(String(values[0]), "gu");
          const key = (s: string) => s.replace(pattern, " ").trim().toLowerCase();
          const desired = String(values[1]);
          assert.match(text, /FROM "Client"/);
          const excluded = text.includes("id <>") ? values[2] : undefined;
          return [...rows.values()].filter(row => row.id !== excluded && key(row.name) === desired);
        },
      });
    } finally {
      releases.forEach(release => release());
    }
  },
};

stub("../lib/prisma", db);
stub("../lib/getAuthUser", { getAuthUser: async () => ({ id: "admin", role: "admin" }) });
stub("../lib/client-onboarding-notifications", { notifyDraftClientCreated: () => {} });
const main = loadRoute("../app/api/clients/route") as typeof import("../app/api/clients/route");
const details = loadRoute("../app/api/clients/[id]/route") as typeof import("../app/api/clients/[id]/route");
const legacy = loadRoute("../lib/api/clients/id/put") as typeof import("../lib/api/clients/id/put");
const entry = loadRoute("../app/api/dataentryclient/route") as typeof import("../app/api/dataentryclient/route");
const tasks = loadRoute("../app/api/tasks/clients/route") as typeof import("../app/api/tasks/clients/route");
const nameCheck = loadRoute("../app/api/clients/name-check/route") as typeof import("../app/api/clients/name-check/route");

function request(method: string, data: object, id = "") {
  return new NextRequest("http://localhost/api/clients?id=" + id, { method, body: JSON.stringify(data) });
}

const create = (name: unknown, route = main.POST, extra = {}) =>
  route(request("POST", { name, ...extra }));
type EditHandler = (req: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const edit = (id: string, data: object, route: EditHandler = details.PUT) =>
  route(request("PUT", data, id), { params: Promise.resolve({ id }) });

async function conflict(res: Response) {
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.equal(body.field, "name");
  assert.equal(body.error, DUPLICATE_CLIENT_NAME);
  assert.equal(body.message, DUPLICATE_CLIENT_NAME);
  assert.equal(clientNameError(res.status, body), DUPLICATE_CLIENT_NAME);
}

test.before(() => {
  mock.method(globalThis, "fetch", async () => new Response("ok"));
});
test.after(() => mock.restoreAll());
test.beforeEach(() => {
  rows.clear();
  locks.clear();
  templateClaims = 0;
});

test("all create paths reject duplicates across case, spaces, tabs and Unicode whitespace", async () => {
  const saved = await create("John Smith", main.POST, { company: "Original" });
  assert.equal(saved.status, 201);
  for (const route of [main.POST, entry.POST, tasks.POST]) {
    for (const name of ["John Smith", "john smith", "JOHN SMITH", "  John Smith ", "John  Smith", "John\t\nSmith", "John\u00a0\u2003Smith"]) {
      await conflict(await create(name, route));
    }
    assert.equal((await create("  ", route)).status, 400);
  }
  assert.equal(rows.size, 1);
  assert.equal([...rows.values()][0].company, "Original");
  assert.equal((await create("JohnSmith", tasks.POST)).status, 201);
  assert.deepEqual([...rows.values()][1].socialMedia, []);
});

test("name-check endpoint handles normalized names and excludes the edited client", async () => {
  const created = await create("Jane Doe");
  const { id } = await created.json();
  const check = (name: string, excludeId?: string) => {
    const params = new URLSearchParams({ name });
    if (excludeId) params.set("excludeId", excludeId);
    return nameCheck.GET(new NextRequest(`http://localhost/api/clients/name-check?${params}`));
  };

  assert.deepEqual(await (await check("  jANE   dOE ")).json(), { exists: true });
  assert.deepEqual(await (await check("Jane Doe", id)).json(), { exists: false });
  assert.deepEqual(await (await check("New Client")).json(), { exists: false });
});

test("both PUT endpoints and shared handler exclude self, reject collisions and preserve data", async () => {
  const { id } = await (await create("Alice", entry.POST)).json();
  await create("  Bob  Smith ", entry.POST);
  for (const route of [details.PUT, legacy.PUT, (req: NextRequest) => main.PUT(req)]) {
    await conflict(await edit(id, { name: "bob smith", company: "Wrong" }, route));
    assert.notEqual(rows.get(id)?.company, "Wrong");
    assert.equal((await edit(id, { name: "Alice", company: "Right" }, route)).status, 200);
    assert.equal(rows.get(id)?.company, "Right");
    assert.equal((await edit(id, { name: { set: "Bob Smith" } }, route)).status, 400);
  }
  assert.equal((await edit(id, { name: "ALICE" })).status, 200);
  assert.equal((await edit(id, { company: "Partial" })).status, 200);
  assert.equal(rows.get(id)?.name, "ALICE");
  assert.equal((await main.PUT(request("PUT", {}, "missing"))).status, 404);
});

test("existing duplicate records remain editable without allowing another duplicate", async () => {
  for (const id of ["a", "b"]) rows.set(id, { id, name: "Legacy" });
  assert.equal((await edit("a", { name: "Legacy", company: "Edited" })).status, 200);
  assert.equal(rows.get("a")?.company, "Edited");
  assert.deepEqual(rows.get("b"), { id: "b", name: "Legacy" });
  await conflict(await create(" LEGACY "));
});

test("duplicate onboarding does not consume a template or get confused with other conflicts", async () => {
  const selected = { packageId: "pkg", templateId: "template" };
  await create("Taken", entry.POST);
  await conflict(await create("taken", main.POST, selected));
  assert.equal(templateClaims, 0);
  assert.equal((await create("Free", main.POST, selected)).status, 201);
  assert.equal(templateClaims, 1);
  const used = await create("Another", main.POST, selected);
  assert.equal(used.status, 409);
  assert.equal(clientNameError(used.status, await used.json()), undefined);
  assert.equal(rows.size, 2);
  assert.equal((await create("Another", tasks.POST)).status, 201);
});

test("successful edits keep task counts and the task client API persists social links", async () => {
  const saved = await create("Original", tasks.POST, {
    socialLinks: [{ platform: "Example", url: "https://example.org" }],
  });
  const { id, socialMedia } = await saved.json();
  assert.equal(socialMedia[0].url, "https://example.org");
  const response = await edit(id, { name: "Renamed" });
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.equal(updated.name, "Renamed");
  assert.equal(updated.taskCounts.total, 0);
  assert.equal(updated.progress, 0);
  assert.deepEqual(updated.socialMedia, socialMedia);
  assert.equal((await create("original", entry.POST)).status, 201);
});

test("concurrent creates, renames and mixed requests have one winner per name", async () => {
  const { id: a } = await (await create("First", entry.POST)).json();
  const { id: b } = await (await create("Second", entry.POST)).json();
  const results = await Promise.all([
    create("Race One"), create("RACE  ONE", entry.POST), create("race\tone", tasks.POST),
    edit(a, { name: "Race Two" }), main.PUT(request("PUT", { name: " race  TWO" }, b)),
  ]);
  assert.deepEqual(results.slice(0, 3).map(r => r.status).sort(), [201, 409, 409]);
  assert.deepEqual(results.slice(3).map(r => r.status).sort(), [200, 409]);
  const mixed = await Promise.all([create("Mix"), edit(a, { name: " MIX " })]);
  assert.equal(mixed.filter(r => r.ok).length, 1);
  await conflict(mixed.find(r => !r.ok)!);
});

test("soft delete retains the client and reserves its name", async () => {
  const { id } = await (await create("Reserved", entry.POST, { status: "inactive" })).json();
  await conflict(await create("reserved", tasks.POST));
  assert.equal((await main.DELETE(request("DELETE", {}, id))).status, 200);
  assert.equal(rows.get(id)?.status, "deleted");
  assert.equal((await main.DELETE(request("DELETE", {}, id))).status, 404);
  await conflict(await create("RESERVED", tasks.POST));
});
