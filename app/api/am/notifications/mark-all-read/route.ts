// PATCH /api/am/notifications/mark-all-read

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/getAuthUser";

export async function PATCH(req: Request) {
  const user = await getAuthUser();
  if (!user?.id)
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  // Update all unread notifications where the task's client is managed by this AM
  await prisma.notification.updateMany({
    where: {
      isRead: false,
      task: { client: { amId: user.id } },
    },
    data: { isRead: true },
  });

  return NextResponse.json({ ok: true });
}
