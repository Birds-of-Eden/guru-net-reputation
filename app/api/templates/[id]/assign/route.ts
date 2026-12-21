// File: app/api/templates/[id]/assign/route.ts

import { ClientUnavailable, withClientWork } from "@/lib/client-status";
import { NextRequest, NextResponse } from "next/server";
import { TaskPriority, TaskStatus } from "@prisma/client";
import { randomUUID } from "crypto";
import prisma from "@/lib/prisma";
import { activeTemplateAssetsWhere } from "@/lib/template-site-assets";
import { isApprovedTemplateStatus } from "@/lib/template-status";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: templateId } = await params;
    const body = await req.json();
    const { clientId, teamMembers } = body;

    if (!templateId || !clientId || !Array.isArray(teamMembers) || teamMembers.length === 0) {
      return NextResponse.json({ message: "Missing templateId, clientId, or team members" }, { status: 400 });
    }

    const template = await prisma.template.findUnique({
      where: { id: templateId },
      select: { id: true, status: true },
    });
    if (!template) {
      return NextResponse.json({ message: "Template not found" }, { status: 404 });
    }
    if (!isApprovedTemplateStatus(template.status)) {
      return NextResponse.json(
        { message: "Only approved templates can be assigned." },
        { status: 400 },
      );
    }

    const assignment = await withClientWork(clientId, async tx => {
      await tx.templateTeamMember.createMany({
        data: teamMembers.map((m: any) => ({
          templateId,
          agentId: m.agentId,
          role: m.role,
          teamId: m.teamId || null,
          assignedDate: new Date(),
        })),
        skipDuplicates: true,
      });

      return tx.assignment.create({
        data: {
          id: randomUUID(),
          templateId,
          clientId,
          status: "active",
        },
      });
    });

    // 3. ✅ Generate Tasks for each team member × asset
    const assets = await prisma.templateSiteAsset.findMany({
      where: { ...activeTemplateAssetsWhere, templateId },
    });

    const tasks = [];
    for (const member of teamMembers) {
      for (const asset of assets) {
        tasks.push({
          id: randomUUID(),
          assignmentId: assignment.id,
          clientId,
          templateSiteAssetId: asset.id,
          name: `${asset.name} Task`,
          assignedToId: member.agentId,
          status: TaskStatus.pending,
          priority: TaskPriority.medium,
          idealDurationMinutes: asset.defaultIdealDurationMinutes || 30,
        });
      }
    }

    await withClientWork(clientId, tx => tx.task.createMany({ data: tasks }));

    return NextResponse.json({ assignmentId: assignment.id, taskCount: tasks.length }, { status: 201 });
  } catch (err) {
    if (err instanceof ClientUnavailable) return err.response();
    console.error("Assign Template Error:", err);
    return NextResponse.json({ message: "Failed to assign template" }, { status: 500 });
  }
}
