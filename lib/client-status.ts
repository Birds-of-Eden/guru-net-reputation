import { NextResponse } from "next/server";
import prisma from "./prisma";

// A nullable status needs an explicit NULL branch in PostgreSQL.
export const visibleClient = {
  OR: [{ status: null }, { status: { not: "deleted" } }],
};

export async function isDeletedClientAccount(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { clientId: true, role: { select: { name: true } } },
  });
  if (!user?.clientId || !["client", "user"].includes(user.role?.name.toLowerCase() ?? "user")) {
    return false;
  }
  const client = await prisma.client.findUnique({
    where: { id: user.clientId },
    select: { status: true },
  });
  return !client || client.status === "deleted";
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export class ClientUnavailable extends Error {
  response() {
    return NextResponse.json({ error: "Client not found", message: "Client not found" }, { status: 404 });
  }
}

// FOR SHARE allows concurrent task writers but conflicts with the status UPDATE.
// Always take the lock in the same transaction as the insert.
export async function lockClientForWork(tx: Tx, id: string) {
  if (!id || typeof id !== "string") throw new ClientUnavailable();
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Client" WHERE id = ${id} AND status IS DISTINCT FROM 'deleted' FOR SHARE`;
  if (!rows.length) throw new ClientUnavailable();
}

export function withClientWork<T>(id: string, write: (tx: Tx) => Promise<T>) {
  return prisma.$transaction(async tx => {
    await lockClientForWork(tx, id);
    return write(tx);
  });
}
