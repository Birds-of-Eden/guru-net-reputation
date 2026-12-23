import { NextRequest, NextResponse } from "next/server";
import { PostingError } from "@/lib/data-entry-posting";
import { triggerReviewedAsset } from "@/lib/qc-posting";

async function handle(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const result = await triggerReviewedAsset(id, request.method !== "POST");
    return NextResponse.json(result, { status: result.postingTasks.length ? 201 : 200 });
  } catch (error) {
    if (error instanceof PostingError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    console.error("Reviewed asset posting error:", error);
    return NextResponse.json({ message: "Unable to process posting tasks" }, { status: 500 });
  }
}

export { handle as GET, handle as POST };
