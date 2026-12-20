import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { DUPLICATE_CLIENT_NAME } from "@/lib/client-name";
import prisma from "@/lib/prisma";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export class ClientNameError extends Error {
  constructor(readonly status: 400 | 409) {
    super(status === 409 ? DUPLICATE_CLIENT_NAME : "Client name is required");
  }

  response() {
    return NextResponse.json(
      { field: "name", error: this.message, message: this.message },
      { status: this.status },
    );
  }
}

// Include Unicode spaces that PostgreSQL's locale-dependent \s can miss, e.g. NBSP.
const whitespace = "[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+";

function nameKey(value: Prisma.Sql) {
  return Prisma.sql`lower(btrim(regexp_replace(${value}, ${whitespace}, ' ', 'g')))`;
}

async function claimName(tx: Tx, name: unknown, id?: string) {
  if (typeof name !== "string" || !name.replace(/[\s\u0085]/gu, "")) {
    throw new ClientNameError(400);
  }

  if (id !== undefined) {
    // Lock before comparing so a concurrent rename cannot turn a no-op into
    // an unchecked write. Legacy duplicates can still edit unrelated fields.
    const [current] = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM "Client" WHERE id = ${id} FOR UPDATE`;
    if (current?.name === name) return;
  }

  const key = nameKey(Prisma.sql`${name}::text`);
  // Use separate statements at READ COMMITTED. A waiter must see the
  // previous owner's commit in the snapshot used for the duplicate check.
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(
    hashtextextended('client-name:' || ${key}, 0)
  )`;
  const conflicts = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Client"
    WHERE ${nameKey(Prisma.sql`"name"`)} = ${key}
      ${id === undefined ? Prisma.empty : Prisma.sql`AND id <> ${id}`}
    LIMIT 1`;
  if (conflicts.length) throw new ClientNameError(409);
}

export function createNamedClient(
  args: Prisma.ClientCreateArgs,
  beforeCreate?: (tx: Tx) => Promise<void>,
) {
  return prisma.$transaction(async (tx) => {
    await claimName(tx, args.data.name);
    await beforeCreate?.(tx);
    return tx.client.create(args);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export function updateNamedClient(args: Prisma.ClientUpdateArgs) {
  if (args.data.name === undefined) return prisma.client.update(args);
  return prisma.$transaction(async (tx) => {
    await claimName(tx, args.data.name, args.where.id);
    return tx.client.update(args);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
