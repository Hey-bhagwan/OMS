import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import { getSessionUser } from "@/server/auth/session";
import { STATUS_PRECEDENCE } from "@/server/integrations/shiprocket/parser";
import { calculateOrderPriority, compareOrdersByPriority } from "@/server/services/workflow.service";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const requestNow = new Date();
    const orders = await prisma.order.findMany({
      where: { internalStage: "DISPATCH" },
      include: {
        lines: { include: { sku: true } },
        shipments: true,
      },
    });

    const mappedOrders = orders
      .map((o) => {
        const priorityInfo = calculateOrderPriority({
          fulfillmentDeadline: o.fulfillmentDeadline,
          internalStage: o.internalStage,
          blockerReason: o.blockerReason,
          createdAt: o.createdAt,
          now: requestNow,
        });

        return {
          id: o.id,
          orderCode: o.uniwareOrderCode,
          displayOrderCode: o.displayOrderCode,
          channel: o.channel,
          destinationCountry: o.destinationCountry,
          shippingAddressCity: o.shippingAddressCity,
          skuCode: o.lines[0]?.sku.code || "N/A",
          skuName: o.lines[0]?.sku.name || "N/A",
          quantity: o.lines.reduce((acc, l) => acc + l.quantity, 0),
          items: o.lines.map((l) => ({
            skuCode: l.sku.code,
            skuName: l.sku.name,
            quantity: l.quantity,
          })),
          packedCompletedQty: o.lines.reduce((acc, l) => acc + l.packedCompletedQty, 0),
          fulfillmentDeadline: o.fulfillmentDeadline,
          priorityLabel: priorityInfo.label,
          priorityScore: priorityInfo.score,
          createdAt: o.createdAt,
          blocker: o.blockerReason,
          nextAction: o.nextAction || "Assign courier & record AWB",
          awb: o.shipments[0]?.awbWaybill || null,
          courier: o.shipments[0]?.courierName || null,
          shipmentStatus: o.shipments[0]?.normalizedStatus || "PENDING_DISPATCH",
        };
      })
      .sort(compareOrdersByPriority);

    return NextResponse.json({
      success: true,
      orders: mappedOrders,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { orderId, courierName, awbWaybill, provider, remark, force } = await req.json();

    if (!orderId || !awbWaybill || !awbWaybill.trim()) {
      return NextResponse.json({ error: "orderId and awbWaybill are required" }, { status: 400 });
    }

    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { lines: true },
    });

    if (!order) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }

    // Validate packing readiness: total packed completed must equal total order qty
    const totalOrderQty = order.lines.reduce((acc, l) => acc + l.quantity, 0);
    const totalPackedQty = order.lines.reduce((acc, l) => acc + l.packedCompletedQty, 0);

    if (totalPackedQty < totalOrderQty) {
      return NextResponse.json(
        { error: `Cannot dispatch: packing is incomplete. Packed: ${totalPackedQty}/${totalOrderQty} units.` },
        { status: 400 }
      );
    }

    const shipmentProvider = provider === "SHIPROCKET_CARGO" ? "SHIPROCKET_CARGO" : "SHIPROCKET";
    const courier = courierName || (shipmentProvider === "SHIPROCKET_CARGO" ? "Shiprocket Cargo" : "Blue Dart");

    const trimmedAwb = awbWaybill.trim();

    if (!force) {
      const duplicateShipment = await prisma.shipment.findFirst({
        where: {
          awbWaybill: trimmedAwb,
          orderId: { not: null },
          NOT: { orderId: order.id },
        },
        include: {
          order: {
            select: {
              id: true,
              displayOrderCode: true,
              uniwareOrderCode: true,
              shippingAddressCity: true,
              shippingAddressState: true,
            },
          },
        },
      });

      if (duplicateShipment?.order) {
        const ord = duplicateShipment.order;
        const orderCode = ord.displayOrderCode || ord.uniwareOrderCode;
        const location =
          [ord.shippingAddressCity, ord.shippingAddressState]
            .filter(Boolean)
            .join(", ") || "Unknown location";

        return NextResponse.json(
          {
            code: "DUPLICATE_AWB",
            error: `AWB ${trimmedAwb} is already registered with Order #${orderCode} (${location}). Do you want to continue?`,
            existingOrder: { id: ord.id, orderCode, location },
          },
          { status: 409 }
        );
      }
    }

    // Check if a shipment already exists for THIS order or as an unmatched webhook shipment.
    // Multiple orders can share the same AWB, so we must not overwrite another order's shipment.
    const existingShipment = await prisma.shipment.findFirst({
      where: {
        provider: shipmentProvider,
        awbWaybill: trimmedAwb,
        OR: [{ orderId: order.id }, { orderId: null }],
      },
      orderBy: { orderId: "desc" },
    });

    // Also check if another order already has a shipment with this AWB so we can inherit its live status
    const sharedShipment = await prisma.shipment.findFirst({
      where: {
        awbWaybill: trimmedAwb,
        orderId: { not: null },
        NOT: { orderId: order.id },
      },
      orderBy: { updatedAt: "desc" },
    });

    const HANDOVER_STATUS = "PICKED_UP";
    const sourceShipment =
      sharedShipment &&
      (!existingShipment ||
        STATUS_PRECEDENCE[sharedShipment.normalizedStatus] > STATUS_PRECEDENCE[existingShipment.normalizedStatus])
        ? sharedShipment
        : existingShipment;

    const statusToSet =
      sourceShipment &&
      STATUS_PRECEDENCE[sourceShipment.normalizedStatus] > STATUS_PRECEDENCE[HANDOVER_STATUS]
        ? sourceShipment.normalizedStatus
        : HANDOVER_STATUS;

    const shipment = existingShipment
      ? await prisma.shipment.update({
          where: { id: existingShipment.id },
          data: {
            orderId: order.id,
            uniwareOrderCode: order.uniwareOrderCode,
            courierName: courier,
            normalizedStatus: statusToSet,
            providerStatus: sourceShipment?.providerStatus ?? existingShipment.providerStatus,
            isUnmatched: false,
            matchConfidence: "HANDOVER_MATCH",
            dispatchedAt: existingShipment.dispatchedAt ?? sourceShipment?.dispatchedAt ?? new Date(),
            deliveredAt: existingShipment.deliveredAt ?? sourceShipment?.deliveredAt ?? undefined,
            etdDate: existingShipment.etdDate ?? sourceShipment?.etdDate ?? undefined,
            currentScanLocation: sourceShipment?.currentScanLocation ?? existingShipment.currentScanLocation ?? undefined,
            currentScanActivity:
              statusToSet === HANDOVER_STATUS
                ? "Handed over to carrier at warehouse dispatch dock"
                : sourceShipment?.currentScanActivity ?? existingShipment.currentScanActivity ?? "Handed over to carrier at warehouse dispatch dock",
          },
        })
      : await prisma.shipment.create({
          data: {
            provider: shipmentProvider,
            awbWaybill: trimmedAwb,
            orderId: order.id,
            uniwareOrderCode: order.uniwareOrderCode,
            courierName: courier,
            normalizedStatus: statusToSet,
            providerStatus: sourceShipment?.providerStatus ?? undefined,
            dispatchedAt: sourceShipment?.dispatchedAt ?? new Date(),
            deliveredAt: sourceShipment?.deliveredAt ?? undefined,
            etdDate: sourceShipment?.etdDate ?? undefined,
            currentScanLocation: sourceShipment?.currentScanLocation ?? undefined,
            currentScanActivity:
              statusToSet === HANDOVER_STATUS
                ? "Handed over to carrier at warehouse dispatch dock"
                : sourceShipment?.currentScanActivity ?? "Handed over to carrier at warehouse dispatch dock",
          },
        });

    // Append ShipmentEvent
    await prisma.shipmentEvent.create({
      data: {
        shipmentId: shipment.id,
        provider: shipmentProvider,
        awbWaybill: awbWaybill.trim(),
        providerStatus: "PICKED_UP",
        activity: "Physical courier handover confirmed at warehouse dispatch dock",
        location: "Warehouse Dispatch Hub",
        eventTimestamp: new Date(),
      },
    }).catch(() => {
      // Idempotency: ignore duplicate event if already recorded
    });

    // Advance order to DELIVERY stage
    await prisma.order.update({
      where: { id: order.id },
      data: {
        internalStage: "DELIVERY",
        nextAction: `In transit with ${courier} (AWB: ${awbWaybill.trim()})`,
        blockerReason: null,
      },
    });

    // Stage history
    const historyReason = remark?.trim()
      ? `Dispatched via ${courier} (AWB: ${awbWaybill.trim()}). Remark: ${remark.trim()}`
      : `Physical handover recorded via ${courier} (AWB: ${awbWaybill.trim()})`;

    await prisma.orderStatusHistory.create({
      data: {
        orderId: order.id,
        fromStage: order.internalStage,
        toStage: "DELIVERY",
        reason: historyReason,
        changedByUserId: user.id,
      },
    });

    // Persistent remark
    await prisma.orderRemark.create({
      data: {
        orderId: order.id,
        shipmentId: shipment.id,
        stage: "DISPATCH",
        text: historyReason,
        authorName: user.name,
        authorId: user.id,
        authorEmail: user.email,
      },
    });

    await prisma.auditLog.create({
      data: {
        entityType: "SHIPMENT",
        entityId: shipment.id,
        action: "DISPATCH_HANDOVER",
        actorId: user.id,
        actorEmail: user.email,
        changesJson: JSON.stringify({ awbWaybill, courier, provider, statusToSet }),
      },
    });

    return NextResponse.json({ success: true, shipment });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
