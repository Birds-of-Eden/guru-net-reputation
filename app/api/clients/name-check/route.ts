import { NextRequest, NextResponse } from "next/server";
import { getAuthUser } from "@/lib/getAuthUser";
import { clientNameExists } from "@/lib/api/clients/name";

export async function GET(req: NextRequest) {
  try {
    const user = await getAuthUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const name = req.nextUrl.searchParams.get("name") ?? "";
    const excludeId = req.nextUrl.searchParams.get("excludeId") ?? undefined;
    return NextResponse.json({ exists: await clientNameExists(name, excludeId) });
  } catch (error) {
    console.error("GET /api/clients/name-check failed:", error);
    return NextResponse.json({ error: "Could not check client name" }, { status: 500 });
  }
}
