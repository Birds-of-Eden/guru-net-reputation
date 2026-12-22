import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const load = createRequire(__filename);
function stub(path: string, exports: unknown) {
  const id = load.resolve(path);
  load.cache[id] = { id, filename: id, loaded: true, exports } as NodeModule;
}

let ready = false;
let actingUser: { id: string; role: string } | null = null;
type Filter = { userId?: string; task?: { client: { amId: string } } };
const filters: Filter[] = [];
const capture = ({ where }: { where: Filter }) => filters.push(where);
const db = {
  notification: {
    count: capture,
    findMany: () => [],
    findFirst: (args: { where: Filter }) => { capture(args); return { id: 1 }; },
    updateMany: capture,
    update: () => ({ id: 1 }),
  },
};
stub("../lib/prisma", {
  __esModule: true,
  get default() {
    assert.ok(ready, "Prisma read during module initialization");
    return db;
  },
});
stub("next-auth", (config: () => unknown) => ({ auth: config }));
stub("@auth/prisma-adapter", { PrismaAdapter: (client: unknown) => client });
stub("../lib/getAuthUser", { getAuthUser: async () => actingUser });

test("Auth initializes before Prisma and resolves its adapter at request time", () => {
  ready = false;
  const { auth } = load("../lib/auth");
  ready = true;
  assert.equal(auth().adapter, db);
});

test("notification handlers use the acting user without fetching the HTTPS origin", async t => {
  ready = true;
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Unexpected session fetch"); });
  for (const base of ["notifications", "am/notifications"]) {
    for (const path of ["", "/unread-count", "/[id]", "/mark-read", "/mark-all-read"]) {
      const route = load(`../app/api/${base}${path}/route`);
      const invoke = () => (route.GET ?? route.PATCH)(
        new Request("https://localhost:3000/api/" + base + path,
          route.PATCH ? { method: "PATCH", body: JSON.stringify({ id: 1 }) } : {}),
        { params: Promise.resolve({ id: "1" }) },
      );
      filters.length = 0;
      actingUser = null;
      assert.equal((await invoke()).status, 401);
      assert.equal(filters.length, 0);
      actingUser = { id: "acting-user", role: "am" };
      assert.equal((await invoke()).status, 200);
      const filter = filters[0];
      assert.equal(base === "notifications" ? filter.userId : filter.task?.client.amId, actingUser.id);
    }
  }
});
