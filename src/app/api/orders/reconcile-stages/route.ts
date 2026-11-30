import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import { getSessionUser } from "@/server/auth/session";

/**
 * POST /api/orders/reconcile-stages
 *
 * One-shot reconciler: finds every order whose internalStage is a
 * pre-shipment stage (RAW_MATERIAL, PRODUCTION, PACKING, DISPATCH) but has
 * a linked shipment that is already DELIVERED / IN_TRANSIT / etc., and
 * immediately updates both the order stage and its line quantities in the DB.
 *
 * Run this once after deploying the allocateOrder shipment short-circuit fix
 * to repair any orders that got stuck before the fix was in place.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    // Only admins / ops managers should run this
    if (!["ADMIN", "OPERATIONS_MANAGER"].includes(user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const PRE_SHIPMENT_STAGES = ["RAW_MATERIAL", "PRODUCTION", "PACKING", "DISPATCH"] as const;

    // Find all orders that are stuck in a pre-shipment stage but have an
    // active shipment that has already moved beyond those stages.
    const stuckOrders = await prisma.order.findMany({
      where: {
        internalStage: { in: PRE_SHIPMENT_STAGES },
        shipments: {
          some: {
            normalizedStatus: {
              in: ["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED", "DELIVERY_EXCEPTION", "RTO", "RETURNED"],
            },
          },
        },
      },
      include: {
        shipments: {
          orderBy: { updatedAt: "desc" },
        },
        lines: {
          select: { id: true, quantity: true },
        },
      },
    });

    const results: Array<{
      orderId: string;
      orderCode: string;
      previousStage: string;
      newStage: string;
    }> = [];

    for (const order of stuckOrders) {
      // Pick the most advanced shipment status
      const priority: Record<string, number> = {
        DELIVERED: 7,
        DELIVERY_EXCEPTION: 6,
        RTO: 5,
        RETURNED: 4,
        OUT_FOR_DELIVERY: 3,
        IN_TRANSIT: 2,
        PICKED_UP: 1,
      };

      const confirmedShipment = [...order.shipments]
        .filter((s) => priority[s.normalizedStatus] !== undefined)
        .sort((a, b) => (priority[b.normalizedStatus] ?? 0) - (priority[a.normalizedStatus] ?? 0))[0];

      if (!confirmedShipment) continue;

      let newStage: string;
      let nextAction: string;
      let blockerReason: string | null = null;

      switch (confirmedShipment.normalizedStatus) {
        case "DELIVERED":
          newStage = "DELIVERED";
          nextAction = "Delivery confirmed. Order fulfilled. [Reconciled from stuck stage]";
          break;
        case "DELIVERY_EXCEPTION":
          newStage = "DELIVERY_EXCEPTION";
          blockerReason = confirmedShipment.currentScanActivity || "Delivery exception flagged by courier";
          nextAction = "Coordinate re-attempt or contact customer";
          break;
        case "RTO":
        case "RETURNED":
          newStage = "RTO";
          blockerReason = "Shipment in Return to Origin";
          nextAction = "Inspect returned goods upon warehouse arrival";
          break;
        default:
          newStage = "DELIVERY";
          nextAction = `In transit via ${confirmedShipment.courierName} (AWB: ${confirmedShipment.awbWaybill})`;
      }

      await prisma.$transaction(async (tx) => {
        // 1. Update order stage
        await tx.order.update({
          where: { id: order.id },
          data: {
            internalStage: newStage as any,
            nextAction,
            blockerReason,
            ...(newStage === "DELIVERED" ? { priorityScore: 0, priorityLabel: "LOW" } : {}),
          },
        });

        // 2. Record stage history
        await tx.orderStatusHistory.create({
          data: {
            orderId: order.id,
            fromStage: order.internalStage,
            toStage: newStage as any,
            reason: `Reconcile: order was stuck at ${order.internalStage} but shipment ${confirmedShipment.awbWaybill} is ${confirmedShipment.normalizedStatus}`,
            changedByUserId: user.id,
          },
        });

        // 3. Zero out stale line quantities
        for (const line of order.lines) {
          await tx.orderLine.update({
            where: { id: line.id },
            data: {
              pendingAssessmentQty: 0,
              blockedRawMaterialQty: 0,
              requiredProductionQty: 0,
              allocatedUnpackedQty: 0,
              allocatedPackedQty: line.quantity,
              packedCompletedQty: line.quantity,
              dispatchReadyQty: line.quantity,
            },
          });
        }

        // 4. Resolve any open raw-material blocks
        await tx.rawMaterialBlock.updateMany({
          where: {
            orderId: order.id,
            status: { in: ["PENDING_ASSESSMENT", "BLOCKED"] },
          },
          data: { status: "RESOLVED", resolvedAt: new Date() },
        });
      });

      results.push({
        orderId: order.id,
        orderCode: order.displayOrderCode || order.uniwareOrderCode,
        previousStage: order.internalStage,
        newStage,
      });
    }

    return NextResponse.json({
      success: true,
      reconciledCount: results.length,
      orders: results,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
