import { visibleClient } from "@/lib/client-status";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { DUPLICATE_CLIENT_NAME } from "@/lib/client-name";
import prisma from "@/lib/prisma";

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export class ClientNameError extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly field = "name") {
    super(
      status === 404 ? "Client not found" :
      field === "status" ? "Invalid client status" :
      status === 409 ? DUPLICATE_CLIENT_NAME : "Client name is required"
    );
  }

  response() {
    return NextResponse.json(
      { field: this.field, error: this.message, message: this.message },
      { status: this.status },
    );
  }
}

// Include Unicode spaces that PostgreSQL's locale-dependent \s can miss, e.g. NBSP.
const whitespace = "[\t-\r \u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+";

function normalizedName(value: string) {
  return value.replace(new RegExp(whitespace, "gu"), " ").trim().toLowerCase();
}

async function claimName(tx: Tx, name: unknown, id?: string) {
  if (typeof name !== "string" || !name.replace(/[\s\u0085]/gu, "")) {
    throw new ClientNameError(400);
  }

  if (id !== undefined) {
    // Lock before comparing so a concurrent rename cannot turn a no-op into
    // an unchecked write. Legacy duplicates can still edit unrelated fields.
    const [current] = await tx.$queryRaw<{ name: string }[]>`
      SELECT name FROM "Client" WHERE id = ${id} AND status IS DISTINCT FROM 'deleted' FOR UPDATE`;
    if (!current) throw new ClientNameError(404);
    if (current.name === name) return;
  }

  const key = normalizedName(name);
  // Use separate statements at READ COMMITTED. A waiter must see the
  // previous owner's commit in the snapshot used for the duplicate check.
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(
    hashtextextended('client-name:' || ${key}, 0)
  )`;
  const conflicts = id === undefined
    ? await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client"
        WHERE lower(btrim(regexp_replace("name", ${whitespace}, ' ', 'g'))) = ${key}
        LIMIT 1`
    : await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client"
        WHERE lower(btrim(regexp_replace("name", ${whitespace}, ' ', 'g'))) = ${key}
          AND id <> ${id}
        LIMIT 1`;
  if (conflicts.length) throw new ClientNameError(409);
}

export async function clientNameExists(name: unknown, excludeId?: string) {
  if (typeof name !== "string" || !name.replace(/[\s\u0085]/gu, "")) return false;
  const key = normalizedName(name);
  const conflicts = excludeId === undefined
    ? await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client"
        WHERE lower(btrim(regexp_replace("name", ${whitespace}, ' ', 'g'))) = ${key}
        LIMIT 1`
    : await prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "Client"
        WHERE lower(btrim(regexp_replace("name", ${whitespace}, ' ', 'g'))) = ${key}
          AND id <> ${excludeId}
        LIMIT 1`;
  return conflicts.length > 0;
}

function checkStatus(status: unknown) {
  if (status != null && (typeof status !== "string" || status.trim().toLowerCase() === "deleted")) {
    throw new ClientNameError(400, "status");
  }
}

export function createNamedClient(
  args: Prisma.ClientCreateArgs,
  beforeCreate?: (tx: Tx) => Promise<void>,
) {
  checkStatus(args.data.status);
  return prisma.$transaction(async (tx) => {
    await claimName(tx, args.data.name);
    await beforeCreate?.(tx);
    return tx.client.create(args);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

export function updateNamedClient(args: Prisma.ClientUpdateArgs) {
  checkStatus(args.data.status);
  args = { ...args, where: { ...args.where, ...visibleClient } };
  if (args.data.name === undefined) {
    return prisma.client.update(args).catch(error => {
      if (error.code === "P2025") throw new ClientNameError(404);
      throw error;
    });
  }
  return prisma.$transaction(async (tx) => {
    await claimName(tx, args.data.name, args.where.id);
    return tx.client.update(args);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
