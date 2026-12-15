import { postingResponse, preview } from "@/lib/data-entry-generation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return postingResponse(req, "manual");
}

export const GET = preview;
