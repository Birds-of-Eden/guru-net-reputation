// GET /api/am/notifications/unread-count

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/getAuthUser";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user?.id)
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const count = await prisma.notification.count({
    where: {
      isRead: false,
      task: { client: { amId: user.id } },
    },
  });

  return NextResponse.json({ count });
}
