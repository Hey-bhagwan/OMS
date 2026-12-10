import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import { InternalStage } from "@prisma/client";
import { workflowService, calculateOrderPriority, compareOrdersByPriority } from "@/server/services/workflow.service";
import { getSessionUser } from "@/server/auth/session";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { searchParams } = new URL(req.url);
    const stage = searchParams.get("stage") as InternalStage | null;
    const channel = searchParams.get("channel");
    const search = searchParams.get("search")?.trim();
    const isOverdue = searchParams.get("isOverdue") === "true";
    const scope = searchParams.get("scope"); // "active" (default in fulfillment views) or "all" / "completed"
    const sortBy = searchParams.get("sortBy");
    const sortOrder = searchParams.get("sortOrder") === "asc" ? "asc" : "desc";
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(5000, Math.max(1, parseInt(searchParams.get("limit") || "1000", 10)));
    const skip = (page - 1) * limit;

    const where: any = {};

    if (stage) {
      where.internalStage = stage;
    } else if (scope === "active") {
      // Active factory fulfillment pipeline: exclude terminal states (cancelled, returned, delivered)
      where.internalStage = { notIn: ["CANCELLED", "RETURNED", "DELIVERED"] };
    }

    if (channel) {
      where.channel = channel;
    }

    if (isOverdue) {
      where.fulfillmentDeadline = { lt: new Date() };
      where.internalStage = { notIn: ["DELIVERY", "DELIVERED", "CANCELLED", "RETURNED"] };
    }

    if (search) {
      where.OR = [
        { uniwareOrderCode: { contains: search, mode: "insensitive" } },
        { displayOrderCode: { contains: search, mode: "insensitive" } },
        { shippingAddressCity: { contains: search, mode: "insensitive" } },
        { lines: { some: { sku: { code: { contains: search, mode: "insensitive" } } } } },
        { lines: { some: { sku: { name: { contains: search, mode: "insensitive" } } } } },
      ];
    }

    const isPrioritySort = !sortBy || sortBy === "priority";
    let orderBy: any = [{ priorityScore: "desc" }, { createdAt: "desc" }];
    if (sortBy === "orderDate") {
      orderBy = [{ displayOrderDateTime: sortOrder }, { createdAt: sortOrder }];
    } else if (sortBy === "fulfillmentDeadline") {
      orderBy = [{ fulfillmentDeadline: sortOrder }];
    } else if (sortBy === "createdAt") {
      orderBy = [{ createdAt: sortOrder }];
    }

    const requestNow = new Date();
    const orderSelect = {
      id: true,
      uniwareOrderCode: true,
      displayOrderCode: true,
      channel: true,
      uniwareStatus: true,
      internalStage: true,
      packagingType: true,
      destinationCountry: true,
      shippingAddressCity: true,
      totalAmount: true,
      currency: true,
      isCod: true,
      fulfillmentDeadline: true,
      priorityScore: true,
      priorityLabel: true,
      blockerReason: true,
      nextAction: true,
      createdAt: true,
      displayOrderDateTime: true,
      lines: {
        select: {
          id: true,
          quantity: true,
          allocatedPackedQty: true,
          allocatedUnpackedQty: true,
          requiredProductionQty: true,
          requiredRawMaterialQty: true,
          packedCompletedQty: true,
          unitPrice: true,
          sku: {
            select: {
              code: true,
              name: true,
            },
          },
        },
      },
      shipments: {
        take: 1,
        select: {
          awbWaybill: true,
          normalizedStatus: true,
        },
      },
    };

    const [total, orders] = isPrioritySort
      ? await prisma.order
          .findMany({
            where,
            select: orderSelect,
          })
          .then((rows) => [rows.length, rows] as const)
      : await Promise.all([
          prisma.order.count({ where }),
          prisma.order.findMany({
            where,
            skip,
            take: limit,
            orderBy,
            select: orderSelect,
          }),
        ]);

    const mappedOrders = orders.map((o) => {
      const priorityInfo = calculateOrderPriority({
        fulfillmentDeadline: o.fulfillmentDeadline,
        internalStage: o.internalStage,
        blockerReason: o.blockerReason,
        createdAt: o.createdAt,
        now: requestNow,
      });

      return {
        id: o.id,
        uniwareOrderCode: o.uniwareOrderCode,
        displayOrderCode: o.displayOrderCode,
        channel: o.channel,
        uniwareStatus: o.uniwareStatus,
        internalStage: o.internalStage,
        packagingType: o.packagingType,
        destinationCountry: o.destinationCountry,
        shippingAddressCity: o.shippingAddressCity,
        totalAmount: Number(o.totalAmount),
        currency: o.currency,
        isCod: o.isCod,
        fulfillmentDeadline: o.fulfillmentDeadline,
        priorityScore: priorityInfo.score,
        priorityLabel: priorityInfo.label,
        priorityReason: priorityInfo.reason,
        blockerReason: o.blockerReason,
        nextAction: o.nextAction,
        createdAt: o.createdAt,
        orderDate: o.displayOrderDateTime || o.createdAt,
        totalItems: o.lines.reduce((sum, l) => sum + l.quantity, 0),
        items: o.lines.map((l) => ({
          id: l.id,
          skuCode: l.sku.code,
          skuName: l.sku.name,
          quantity: l.quantity,
          allocatedPackedQty: l.allocatedPackedQty,
          allocatedUnpackedQty: l.allocatedUnpackedQty,
          requiredProductionQty: l.requiredProductionQty,
          requiredRawMaterialQty: l.requiredRawMaterialQty,
          packedCompletedQty: l.packedCompletedQty,
          unitPrice: Number(l.unitPrice),
        })),
        primarySku: o.lines[0]?.sku.code || "N/A",
        primaryProductName: o.lines[0]?.sku.name || "N/A",
        awb: o.shipments[0]?.awbWaybill,
        shipmentStatus: o.shipments[0]?.normalizedStatus,
      };
    });

    const finalOrders = isPrioritySort
      ? mappedOrders.sort(compareOrdersByPriority).slice(skip, skip + limit)
      : mappedOrders;

    return NextResponse.json({
      orders: finalOrders,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const body = await req.json();

    const {
      orderCode: customOrderCode,
      displayOrderCode: customDisplayCode,
      skuId,
      skuCode,
      quantity,
      lines: rawLines,
      channel,
      destinationCountry,
      city,
      state,
      isCod,
      totalAmount: customTotalAmount,
      rawMaterialDecision,
      remark,
      daysUntilDeadline,
      fulfillmentDeadline: customDeadline,
    } = body;

    // Build normalized lines array (supports both multi-line `lines` and legacy single `skuId`/`quantity`)
    const lineInputs: { skuId?: string; skuCode?: string; quantity: number; unitPrice?: number }[] =
      Array.isArray(rawLines) && rawLines.length > 0
        ? rawLines.map((l: any) => ({
            skuId: l.skuId,
            skuCode: l.skuCode,
            quantity: parseInt(l.quantity || "1", 10),
            unitPrice: l.unitPrice !== undefined ? Number(l.unitPrice) : undefined,
          }))
        : [{ skuId, skuCode, quantity: parseInt(quantity || "1", 10) }];

    if (lineInputs.length === 0 || lineInputs.some((l) => !l.quantity || l.quantity <= 0)) {
      return NextResponse.json({ error: "All order lines must have quantity greater than zero" }, { status: 400 });
    }

    const resolvedLines: { sku: any; quantity: number; unitPrice: number }[] = [];
    for (const item of lineInputs) {
      let targetSku = null;
      if (item.skuId) {
        targetSku = await prisma.sKU.findUnique({ where: { id: item.skuId } });
      } else if (item.skuCode) {
        targetSku = await prisma.sKU.findUnique({ where: { code: item.skuCode.trim().toUpperCase() } });
      } else if (lineInputs.length === 1) {
        targetSku = await prisma.sKU.findFirst({ where: { isActive: true } });
      }
      if (!targetSku) {
        return NextResponse.json({ error: `Product SKU not found${item.skuCode ? `: ${item.skuCode}` : ""}` }, { status: 404 });
      }
      const uPrice =
        item.unitPrice !== undefined && Number.isFinite(item.unitPrice) && item.unitPrice >= 0
          ? item.unitPrice
          : Number(targetSku.unitPrice || 45000);
      resolvedLines.push({ sku: targetSku, quantity: item.quantity, unitPrice: uPrice });
    }

    const country = (destinationCountry || "IN").toUpperCase();
    const isExport = country !== "IN";
    const deadlineDays = parseInt(daysUntilDeadline || "4", 10);
    const fulfillmentDeadline = customDeadline
      ? new Date(customDeadline)
      : new Date(Date.now() + deadlineDays * 24 * 3600 * 1000);

    const randomSuffix = Math.floor(1000 + Math.random() * 9000);
    const orderCode = customOrderCode?.trim() || `KL-${Date.now().toString().slice(-4)}${randomSuffix}`;
    const displayCode =
      customDisplayCode?.trim() || `${(channel || "WEB").slice(0, 3).toUpperCase()}-${Date.now().toString().slice(-6)}`;

    const existingOrder = await prisma.order.findUnique({ where: { uniwareOrderCode: orderCode } });
    if (existingOrder) {
      return NextResponse.json({ error: `Order code "${orderCode}" already exists` }, { status: 409 });
    }

    const computedTotal = resolvedLines.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);
    const totalAmount =
      customTotalAmount !== undefined && Number.isFinite(Number(customTotalAmount))
        ? Number(customTotalAmount)
        : computedTotal;

    if (rawMaterialDecision === "UNAVAILABLE" && (!remark || !remark.trim())) {
      return NextResponse.json(
        { error: "A meaningful remark is required when marking raw material unavailable" },
        { status: 400 }
      );
    }

    const order = await prisma.$transaction(async (tx) => {
      const newOrder = await tx.order.create({
        data: {
          uniwareOrderCode: orderCode,
          displayOrderCode: displayCode,
          channel: (channel || "CUSTOM").toUpperCase(),
          source: "MANUAL_ENTRY",
          uniwareStatus: "PROCESSING",
          internalStage: "RAW_MATERIAL",
          packagingType: isExport ? "EXPORT" : "DOMESTIC",
          destinationCountry: country,
          shippingAddressCity: city?.trim() || (country === "IN" ? "Mumbai" : "New York"),
          shippingAddressState: state?.trim() || (country === "IN" ? "Maharashtra" : "NY"),
          currency: country === "IN" ? "INR" : "USD",
          totalAmount,
          isCod: Boolean(isCod),
          displayOrderDateTime: new Date(),
          fulfillmentDeadline,
          rawMaterialDecision: rawMaterialDecision || undefined,
          staffRemark: remark?.trim() || undefined,
        },
      });

      for (const line of resolvedLines) {
        await tx.orderLine.create({
          data: {
            orderId: newOrder.id,
            skuId: line.sku.id,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            status: "CREATED",
          },
        });
      }

      return newOrder;
    });

    // Run deterministic next-action engine
    const evaluation = await workflowService.allocateOrder(order.id, user?.id);

    return NextResponse.json({
      success: true,
      orderId: order.id,
      orderCode: order.uniwareOrderCode,
      evaluation,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
