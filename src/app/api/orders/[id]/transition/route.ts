import { NextRequest, NextResponse } from "next/server";
import { workflowService } from "@/server/services/workflow.service";
import { getSessionUser } from "@/server/auth/session";
import { InternalStage } from "@prisma/client";
import { prisma } from "@/server/db/prisma";

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { targetStage, reason } = await req.json();

    if (!targetStage) {
      return NextResponse.json({ error: "targetStage is required" }, { status: 400 });
    }

    const updated = await workflowService.transitionOrderStage({
      orderId: params.id,
      targetStage: targetStage as InternalStage,
      reason: reason || "Manual stage transition requested via OMS UI",
      actorId: user?.id,
    });

    if (["PRODUCTION", "PACKING", "DISPATCH", "DELIVERY", "DELIVERED"].includes(targetStage)) {
      await prisma.rawMaterialBlock.updateMany({
        where: { orderId: params.id, status: { in: ["PENDING_ASSESSMENT", "BLOCKED"] } },
        data: { status: "RESOLVED", resolvedAt: new Date() },
      });
      await prisma.orderLine.updateMany({
        where: { orderId: params.id },
        data: { pendingAssessmentQty: 0, blockedRawMaterialQty: 0 },
      });
      await prisma.order.update({
        where: { id: params.id },
        data: { blockerReason: null },
      });
    }

    return NextResponse.json({ success: true, order: updated });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
