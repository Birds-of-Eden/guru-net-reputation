import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { TEMPLATE_ASSET_REMOVED_FIELD } from "@/lib/template-site-assets";
import { postingCycleLabel, resolvePostingCycle } from "@/lib/posting-cycle";
import { PostingError } from "@/lib/data-entry-posting";
import { reviewAccess, triggerReviewedAsset } from "@/lib/qc-posting";

// ---------- GET: Preview (minimal) ----------
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: taskId } = await params;
  try {
    const actor = await reviewAccess();
    if (!actor.independentReview) throw new PostingError("QC posting access denied", 403);
    const qcTask = await prisma.task.findUnique({
      where: { id: taskId, AND: actor.scope },
      include: {
        assignment: {
          include: {
            client: { select: { dueDate: true, startDate: true, package: { select: { totalMonths: true } } } },
            siteAssetSettings: true,
          },
        },
        templateSiteAsset: true,
      },
    });

    if (!qcTask) return NextResponse.json({ message: "Task not found" }, { status: 404 });
    if (!qcTask.templateSiteAssetId) return NextResponse.json({ message: "Task has no linked site asset" }, { status: 400 });
    if (qcTask.templateSiteAsset?.[TEMPLATE_ASSET_REMOVED_FIELD]) {
      return NextResponse.json({ message: "This site was removed from the template." }, { status: 409 });
    }

    const setting = qcTask.assignment?.siteAssetSettings?.find(
      (s) => s.templateSiteAssetId === qcTask.templateSiteAssetId
    );
    const requiredFrequency =
      setting?.requiredFrequency ?? qcTask.templateSiteAsset?.defaultPostingFrequency ?? 4;
    const postingCycle = postingCycleLabel(
      resolvePostingCycle(qcTask.templateSiteAsset as any, setting as any)
    );

    const dueDate = qcTask.assignment?.client?.dueDate ?? qcTask.dueDate ?? null;

    return NextResponse.json({
      qcTask: { id: qcTask.id, name: qcTask.name, status: qcTask.status, dueDate },
      preview: { requiredFrequency, postingCycle },
    });
  } catch (error: any) {
    if (error instanceof PostingError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    console.error("Preview posting error:", error);
    return NextResponse.json(
      { message: "Failed to preview posting tasks", error: error.message },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const result = await triggerReviewedAsset(id, body?.startDate);
    return NextResponse.json(result, { status: result.postingTasks.length ? 201 : 200 });
  } catch (error) {
    if (error instanceof PostingError) {
      return NextResponse.json({ message: error.message }, { status: error.status });
    }
    console.error("Trigger posting error:", error);
    return NextResponse.json({ message: "Failed to trigger posting tasks" }, { status: 500 });
  }
}
