// app/api/notifications/unread-count/route.ts

import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { getAuthUser } from "@/lib/getAuthUser";

export async function GET(req: Request) {
  const user = await getAuthUser();
  if (!user?.id)
    return NextResponse.json({ message: "Unauthorized" }, { status: 401 });

  const count = await prisma.notification.count({
    where: { userId: user.id, isRead: false },
  });

  return NextResponse.json({ count });
}
