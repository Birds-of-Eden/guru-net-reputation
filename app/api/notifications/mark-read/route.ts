// app/api/notifications/mark-read/route.ts

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/getAuthUser";

export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user?.id)
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const { id } = await req.json();
  if (!id) return NextResponse.json({ message: "Invalid id" }, { status: 400 });

  await prisma.notification.updateMany({
    where: { id: Number(id), userId: user.id },
    data: { isRead: true },
  });

  return NextResponse.json({ ok: true });
}
