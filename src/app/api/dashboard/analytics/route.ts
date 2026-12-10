import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/server/db/prisma";
import { getSessionUser } from "@/server/auth/session";

export const dynamic = "force-dynamic";

const IST_OFFSET_MS = 330 * 60 * 1000; // +05:30

type DatePreset =
  | "today"
  | "yesterday"
  | "last7"
  | "last30"
  | "this_month"
  | "last_month"
  | "this_quarter"
  | "this_year"
  | "all_time"
  | "custom";

type TrendInterval = "hour" | "day" | "week" | "month";

function toIstDateParts(utcDate: Date) {
  const ist = new Date(utcDate.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(), // 0-indexed
    day: ist.getUTCDate(),
    hour: ist.getUTCHours(),
  };
}

function istMidnightToUtc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

function istEndOfDayToUtc(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS);
}

function resolveDateRange(
  preset: DatePreset,
  customStart?: string | null,
  customEnd?: string | null
): {
  start: Date;
  end: Date;
  prevStart: Date | null;
  prevEnd: Date | null;
  interval: TrendInterval;
  label: string;
} {
  const now = new Date();
  const { year, month, day } = toIstDateParts(now);

  let start: Date;
  let end: Date;
  let prevStart: Date | null = null;
  let prevEnd: Date | null = null;
  let label = "";

  switch (preset) {
    case "today": {
      start = istMidnightToUtc(year, month, day);
      end = istEndOfDayToUtc(year, month, day);
      prevStart = istMidnightToUtc(year, month, day - 1);
      prevEnd = istEndOfDayToUtc(year, month, day - 1);
      label = "Today";
      break;
    }
    case "yesterday": {
      start = istMidnightToUtc(year, month, day - 1);
      end = istEndOfDayToUtc(year, month, day - 1);
      prevStart = istMidnightToUtc(year, month, day - 2);
      prevEnd = istEndOfDayToUtc(year, month, day - 2);
      label = "Yesterday";
      break;
    }
    case "last7": {
      start = istMidnightToUtc(year, month, day - 6);
      end = istEndOfDayToUtc(year, month, day);
      prevStart = istMidnightToUtc(year, month, day - 13);
      prevEnd = istEndOfDayToUtc(year, month, day - 7);
      label = "Last 7 Days";
      break;
    }
    case "last30": {
      start = istMidnightToUtc(year, month, day - 29);
      end = istEndOfDayToUtc(year, month, day);
      prevStart = istMidnightToUtc(year, month, day - 59);
      prevEnd = istEndOfDayToUtc(year, month, day - 30);
      label = "Last 30 Days";
      break;
    }
    case "last_month": {
      start = istMidnightToUtc(year, month - 1, 1);
      end = istEndOfDayToUtc(year, month, 0);
      prevStart = istMidnightToUtc(year, month - 2, 1);
      prevEnd = istEndOfDayToUtc(year, month - 1, 0);
      label = "Last Month";
      break;
    }
    case "this_quarter": {
      const qStartMonth = Math.floor(month / 3) * 3;
      start = istMidnightToUtc(year, qStartMonth, 1);
      end = istEndOfDayToUtc(year, month, day);
      const durationMs = end.getTime() - start.getTime();
      prevStart = istMidnightToUtc(year, qStartMonth - 3, 1);
      prevEnd = new Date(prevStart.getTime() + durationMs);
      label = "This Quarter";
      break;
    }
    case "this_year": {
      start = istMidnightToUtc(year, 0, 1);
      end = istEndOfDayToUtc(year, month, day);
      const durationMs = end.getTime() - start.getTime();
      prevStart = istMidnightToUtc(year - 1, 0, 1);
      prevEnd = new Date(prevStart.getTime() + durationMs);
      label = "This Year";
      break;
    }
    case "all_time": {
      start = new Date(Date.UTC(2020, 0, 1, 0, 0, 0, 0) - IST_OFFSET_MS);
      end = istEndOfDayToUtc(year, month, day);
      prevStart = null;
      prevEnd = null;
      label = "All Time";
      break;
    }
    case "custom": {
      const s = customStart ? new Date(`${customStart}T00:00:00+05:30`) : istMidnightToUtc(year, month, day - 6);
      const e = customEnd ? new Date(`${customEnd}T23:59:59.999+05:30`) : istEndOfDayToUtc(year, month, day);
      start = isNaN(s.getTime()) ? istMidnightToUtc(year, month, day - 6) : s;
      end = isNaN(e.getTime()) ? istEndOfDayToUtc(year, month, day) : e;
      if (end < start) {
        const tmp = start;
        start = end;
        end = tmp;
      }
      const durationMs = end.getTime() - start.getTime() + 1;
      prevEnd = new Date(start.getTime() - 1);
      prevStart = new Date(prevEnd.getTime() - durationMs + 1);
      label = "Custom Range";
      break;
    }
    case "this_month":
    default: {
      start = istMidnightToUtc(year, month, 1);
      end = istEndOfDayToUtc(year, month, day);
      // Equivalent elapsed period of previous month
      prevStart = istMidnightToUtc(year, month - 1, 1);
      const prevMonthLastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const clampedDay = Math.min(day, prevMonthLastDay);
      prevEnd = istEndOfDayToUtc(year, month - 1, clampedDay);
      label = "This Month";
      break;
    }
  }

  const diffDays = Math.max(1, Math.ceil((end.getTime() - start.getTime()) / (24 * 3600 * 1000)));
  let interval: TrendInterval = "day";
  if (diffDays <= 2) interval = "hour";
  else if (diffDays <= 45) interval = "day";
  else if (diffDays <= 180) interval = "week";
  else interval = "month";

  return { start, end, prevStart, prevEnd, interval, label };
}

function calcDeltaPct(current: number, previous: number | null): number | null {
  if (previous === null) return null;
  if (previous === 0) return current === 0 ? 0 : null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

function buildTrendBuckets(start: Date, end: Date, interval: TrendInterval): string[] {
  const buckets: string[] = [];
  const cursor = new Date(start.getTime() + IST_OFFSET_MS);
  const endIst = new Date(end.getTime() + IST_OFFSET_MS);

  if (interval === "hour") {
    cursor.setUTCMinutes(0, 0, 0);
    while (cursor <= endIst) {
      buckets.push(cursor.toISOString().slice(0, 13) + ":00");
      cursor.setUTCHours(cursor.getUTCHours() + 1);
    }
  } else if (interval === "day") {
    cursor.setUTCHours(0, 0, 0, 0);
    while (cursor <= endIst) {
      buckets.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  } else if (interval === "week") {
    cursor.setUTCHours(0, 0, 0, 0);
    const dayOfWeek = cursor.getUTCDay();
    const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    cursor.setUTCDate(cursor.getUTCDate() + diffToMon);
    while (cursor <= endIst) {
      buckets.push(cursor.toISOString().slice(0, 10));
      cursor.setUTCDate(cursor.getUTCDate() + 7);
    }
  } else {
    cursor.setUTCDate(1);
    cursor.setUTCHours(0, 0, 0, 0);
    while (cursor <= endIst) {
      buckets.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    }
  }
  return buckets;
}

export async function GET(req: NextRequest) {
  try {
    const user = await getSessionUser();
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const { searchParams } = new URL(req.url);
    const preset = (searchParams.get("preset") || "this_month") as DatePreset;
    const channelParam = searchParams.get("channel")?.trim() || "ALL";
    const customStart = searchParams.get("startDate");
    const customEnd = searchParams.get("endDate");

    const { start, end, prevStart, prevEnd, interval, label } = resolveDateRange(
      preset,
      customStart,
      customEnd
    );

    const channelFilter =
      channelParam && channelParam !== "ALL"
        ? Prisma.sql`AND o."channel" = ${channelParam}`
        : Prisma.empty;

    // 1. Available channels
    const channelsRaw = await prisma.$queryRaw<Array<{ channel: string }>>`
      SELECT DISTINCT "channel" FROM "Order" ORDER BY "channel" ASC
    `;
    const availableChannels = channelsRaw.map((c) => c.channel).filter(Boolean);

    // Helper to compute period KPIs using DB-level aggregation
    const computePeriodKpis = async (pStart: Date, pEnd: Date) => {
      const [orderCohort] = await prisma.$queryRaw<
        Array<{
          totalOrders: bigint;
          totalUnits: bigint;
          cancelledCohort: bigint;
          rtoCohort: bigint;
        }>
      >`
        SELECT
          COUNT(DISTINCT o."id") AS "totalOrders",
          COALESCE(SUM(ol."quantity"), 0) AS "totalUnits",
          COUNT(DISTINCT CASE WHEN o."internalStage" = 'CANCELLED' THEN o."id" END) AS "cancelledCohort",
          COUNT(DISTINCT CASE WHEN o."internalStage" IN ('RTO', 'RETURNED') THEN o."id" END) AS "rtoCohort"
        FROM "Order" o
        LEFT JOIN "OrderLine" ol ON ol."orderId" = o."id"
        WHERE COALESCE(o."displayOrderDateTime", o."createdAt") >= ${pStart}
          AND COALESCE(o."displayOrderDateTime", o."createdAt") <= ${pEnd}
          ${channelFilter}
      `;

      const [dispatchStats] = await prisma.$queryRaw<
        Array<{
          dispatchedOrders: bigint;
          onTimeEligible: bigint;
          onTimeCount: bigint;
          avgOrderToDispatchHours: number | null;
        }>
      >`
        SELECT
          COUNT(DISTINCT s."orderId") AS "dispatchedOrders",
          COUNT(DISTINCT CASE WHEN o."fulfillmentDeadline" IS NOT NULL THEN s."orderId" END) AS "onTimeEligible",
          COUNT(DISTINCT CASE WHEN o."fulfillmentDeadline" IS NOT NULL AND s."dispatchedAt" <= o."fulfillmentDeadline" THEN s."orderId" END) AS "onTimeCount",
          AVG(
            CASE WHEN s."dispatchedAt" >= COALESCE(o."displayOrderDateTime", o."createdAt")
            THEN EXTRACT(EPOCH FROM (s."dispatchedAt" - COALESCE(o."displayOrderDateTime", o."createdAt"))) / 3600.0
            END
          ) AS "avgOrderToDispatchHours"
        FROM "Shipment" s
        INNER JOIN "Order" o ON o."id" = s."orderId"
        WHERE s."dispatchedAt" >= ${pStart}
          AND s."dispatchedAt" <= ${pEnd}
          ${channelFilter}
      `;

      const [deliveryStats] = await prisma.$queryRaw<
        Array<{
          deliveredOrders: bigint;
          avgFulfillmentHours: number | null;
          avgTransitHours: number | null;
        }>
      >`
        SELECT
          COUNT(DISTINCT s."orderId") AS "deliveredOrders",
          AVG(
            CASE WHEN s."deliveredAt" >= COALESCE(o."displayOrderDateTime", o."createdAt")
            THEN EXTRACT(EPOCH FROM (s."deliveredAt" - COALESCE(o."displayOrderDateTime", o."createdAt"))) / 3600.0
            END
          ) AS "avgFulfillmentHours",
          AVG(
            CASE WHEN s."dispatchedAt" IS NOT NULL AND s."deliveredAt" >= s."dispatchedAt"
            THEN EXTRACT(EPOCH FROM (s."deliveredAt" - s."dispatchedAt")) / 3600.0
            END
          ) AS "avgTransitHours"
        FROM "Shipment" s
        INNER JOIN "Order" o ON o."id" = s."orderId"
        WHERE s."deliveredAt" >= ${pStart}
          AND s."deliveredAt" <= ${pEnd}
          ${channelFilter}
      `;

      const [cancelEventStats] = await prisma.$queryRaw<Array<{ cancelledEvents: bigint }>>`
        SELECT COUNT(DISTINCT h."orderId") AS "cancelledEvents"
        FROM "OrderStatusHistory" h
        INNER JOIN "Order" o ON o."id" = h."orderId"
        WHERE h."toStage" = 'CANCELLED'
          AND h."timestamp" >= ${pStart}
          AND h."timestamp" <= ${pEnd}
          ${channelFilter}
      `;

      const [rtoEventStats] = await prisma.$queryRaw<Array<{ rtoEvents: bigint }>>`
        SELECT COUNT(DISTINCT s."orderId") AS "rtoEvents"
        FROM "Shipment" s
        INNER JOIN "Order" o ON o."id" = s."orderId"
        WHERE s."normalizedStatus" IN ('RTO', 'RETURNED')
          AND s."updatedAt" >= ${pStart}
          AND s."updatedAt" <= ${pEnd}
          ${channelFilter}
      `;

      const totalOrders = Number(orderCohort?.totalOrders ?? 0);
      const totalUnits = Number(orderCohort?.totalUnits ?? 0);
      const dispatchedOrders = Number(dispatchStats?.dispatchedOrders ?? 0);
      const deliveredOrders = Number(deliveryStats?.deliveredOrders ?? 0);
      const cancelledOrders = Number(cancelEventStats?.cancelledEvents ?? 0) || Number(orderCohort?.cancelledCohort ?? 0);
      const rtoOrders = Number(rtoEventStats?.rtoEvents ?? 0) || Number(orderCohort?.rtoCohort ?? 0);

      const onTimeEligible = Number(dispatchStats?.onTimeEligible ?? 0);
      const onTimeCount = Number(dispatchStats?.onTimeCount ?? 0);
      const onTimeDispatchRate =
        onTimeEligible > 0 ? Number(((onTimeCount / onTimeEligible) * 100).toFixed(1)) : null;

      return {
        totalOrders,
        totalUnits,
        dispatchedOrders,
        deliveredOrders,
        cancelledOrders,
        rtoOrders,
        onTimeDispatchRate,
        avgFulfillmentHours:
          deliveryStats?.avgFulfillmentHours != null
            ? Number(Number(deliveryStats.avgFulfillmentHours).toFixed(1))
            : null,
        avgOrderToDispatchHours:
          dispatchStats?.avgOrderToDispatchHours != null
            ? Number(Number(dispatchStats.avgOrderToDispatchHours).toFixed(1))
            : null,
        avgTransitHours:
          deliveryStats?.avgTransitHours != null
            ? Number(Number(deliveryStats.avgTransitHours).toFixed(1))
            : null,
      };
    }

    const currentKpis = await computePeriodKpis(start, end);
    const previousKpis = prevStart && prevEnd ? await computePeriodKpis(prevStart, prevEnd) : null;

    // 2. Order Trend Analytics
    const truncFmt =
      interval === "hour"
        ? "YYYY-MM-DD HH24:00"
        : interval === "day"
        ? "YYYY-MM-DD"
        : interval === "week"
        ? "YYYY-MM-DD"
        : "YYYY-MM";

    const truncUnit = interval;

    const [receivedTrend, dispatchedTrend, deliveredTrend, cancelledTrend] = await Promise.all([
      prisma.$queryRaw<Array<{ bucket: string; count: bigint }>>`
        SELECT TO_CHAR(DATE_TRUNC(${truncUnit}, COALESCE(o."displayOrderDateTime", o."createdAt") AT TIME ZONE 'Asia/Kolkata'), ${truncFmt}) AS "bucket",
               COUNT(DISTINCT o."id") AS "count"
        FROM "Order" o
        WHERE COALESCE(o."displayOrderDateTime", o."createdAt") >= ${start}
          AND COALESCE(o."displayOrderDateTime", o."createdAt") <= ${end}
          ${channelFilter}
        GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ bucket: string; count: bigint }>>`
        SELECT TO_CHAR(DATE_TRUNC(${truncUnit}, s."dispatchedAt" AT TIME ZONE 'Asia/Kolkata'), ${truncFmt}) AS "bucket",
               COUNT(DISTINCT s."orderId") AS "count"
        FROM "Shipment" s
        INNER JOIN "Order" o ON o."id" = s."orderId"
        WHERE s."dispatchedAt" >= ${start}
          AND s."dispatchedAt" <= ${end}
          ${channelFilter}
        GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ bucket: string; count: bigint }>>`
        SELECT TO_CHAR(DATE_TRUNC(${truncUnit}, s."deliveredAt" AT TIME ZONE 'Asia/Kolkata'), ${truncFmt}) AS "bucket",
               COUNT(DISTINCT s."orderId") AS "count"
        FROM "Shipment" s
        INNER JOIN "Order" o ON o."id" = s."orderId"
        WHERE s."deliveredAt" >= ${start}
          AND s."deliveredAt" <= ${end}
          ${channelFilter}
        GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ bucket: string; count: bigint }>>`
        SELECT TO_CHAR(DATE_TRUNC(${truncUnit}, h."timestamp" AT TIME ZONE 'Asia/Kolkata'), ${truncFmt}) AS "bucket",
               COUNT(DISTINCT h."orderId") AS "count"
        FROM "OrderStatusHistory" h
        INNER JOIN "Order" o ON o."id" = h."orderId"
        WHERE h."toStage" = 'CANCELLED'
          AND h."timestamp" >= ${start}
          AND h."timestamp" <= ${end}
          ${channelFilter}
        GROUP BY 1
      `,
    ]);

    const toMap = (rows: Array<{ bucket: string; count: bigint }>) =>
      new Map(rows.map((r) => [r.bucket, Number(r.count)]));

    const recMap = toMap(receivedTrend);
    const dispMap = toMap(dispatchedTrend);
    const delMap = toMap(deliveredTrend);
    const cancMap = toMap(cancelledTrend);

    const trendBuckets = buildTrendBuckets(start, end, interval);
    const trends = trendBuckets.map((bucket) => ({
      bucket,
      received: recMap.get(bucket) ?? 0,
      dispatched: dispMap.get(bucket) ?? 0,
      delivered: delMap.get(bucket) ?? 0,
      cancelled: cancMap.get(bucket) ?? 0,
    }));

    // 3. Marketplace Performance (Order Cohort in selected period)
    const marketplaceRows = await prisma.$queryRaw<
      Array<{
        channel: string;
        totalOrders: bigint;
        totalUnits: bigint;
        dispatchedOrders: bigint;
        deliveredOrders: bigint;
        cancelledOrders: bigint;
        overdueOrders: bigint;
        rtoOrders: bigint;
        onTimeEligible: bigint;
        onTimeCount: bigint;
      }>
    >`
      SELECT
        o."channel" AS "channel",
        COUNT(DISTINCT o."id") AS "totalOrders",
        COALESCE(SUM(ol."quantity"), 0) AS "totalUnits",
        COUNT(DISTINCT CASE WHEN s."dispatchedAt" IS NOT NULL THEN o."id" END) AS "dispatchedOrders",
        COUNT(DISTINCT CASE WHEN o."internalStage" = 'DELIVERED' OR s."deliveredAt" IS NOT NULL THEN o."id" END) AS "deliveredOrders",
        COUNT(DISTINCT CASE WHEN o."internalStage" = 'CANCELLED' THEN o."id" END) AS "cancelledOrders",
        COUNT(DISTINCT CASE WHEN o."fulfillmentDeadline" IS NOT NULL AND o."fulfillmentDeadline" < NOW() AND o."internalStage" NOT IN ('DELIVERED', 'DELIVERY', 'CANCELLED', 'RETURNED') THEN o."id" END) AS "overdueOrders",
        COUNT(DISTINCT CASE WHEN o."internalStage" IN ('RTO', 'RETURNED') OR s."normalizedStatus" IN ('RTO', 'RETURNED') THEN o."id" END) AS "rtoOrders",
        COUNT(DISTINCT CASE WHEN o."fulfillmentDeadline" IS NOT NULL AND s."dispatchedAt" IS NOT NULL THEN o."id" END) AS "onTimeEligible",
        COUNT(DISTINCT CASE WHEN o."fulfillmentDeadline" IS NOT NULL AND s."dispatchedAt" IS NOT NULL AND s."dispatchedAt" <= o."fulfillmentDeadline" THEN o."id" END) AS "onTimeCount"
      FROM "Order" o
      LEFT JOIN "OrderLine" ol ON ol."orderId" = o."id"
      LEFT JOIN "Shipment" s ON s."orderId" = o."id"
      WHERE COALESCE(o."displayOrderDateTime", o."createdAt") >= ${start}
        AND COALESCE(o."displayOrderDateTime", o."createdAt") <= ${end}
        ${channelFilter}
      GROUP BY o."channel"
      ORDER BY COUNT(DISTINCT o."id") DESC
    `;

    const cohortTotalOrders = marketplaceRows.reduce((sum, r) => sum + Number(r.totalOrders), 0);
    const marketplacePerformance = marketplaceRows.map((r) => {
      const totalOrders = Number(r.totalOrders);
      const onTimeEligible = Number(r.onTimeEligible);
      const onTimeCount = Number(r.onTimeCount);
      return {
        channel: r.channel,
        totalOrders,
        totalUnits: Number(r.totalUnits),
        dispatchedOrders: Number(r.dispatchedOrders),
        deliveredOrders: Number(r.deliveredOrders),
        cancelledOrders: Number(r.cancelledOrders),
        overdueOrders: Number(r.overdueOrders),
        rtoOrders: Number(r.rtoOrders),
        contributionPct: cohortTotalOrders > 0 ? Number(((totalOrders / cohortTotalOrders) * 100).toFixed(1)) : 0,
        onTimeDispatchRate: onTimeEligible > 0 ? Number(((onTimeCount / onTimeEligible) * 100).toFixed(1)) : null,
      };
    });

    // 4. Stage Durations (from OrderStatusHistory transitions)
    const stageDurationRows = await prisma.$queryRaw<
      Array<{ stage: string; avgHours: number | null; sampleCount: bigint }>
    >`
      WITH ordered_history AS (
        SELECT
          h."orderId",
          h."toStage"::text AS "stage",
          h."timestamp" AS "enteredAt",
          LEAD(h."timestamp") OVER (PARTITION BY h."orderId" ORDER BY h."timestamp" ASC) AS "exitedAt"
        FROM "OrderStatusHistory" h
        INNER JOIN "Order" o ON o."id" = h."orderId"
        WHERE COALESCE(o."displayOrderDateTime", o."createdAt") >= ${start}
          AND COALESCE(o."displayOrderDateTime", o."createdAt") <= ${end}
          ${channelFilter}
      )
      SELECT
        "stage",
        AVG(EXTRACT(EPOCH FROM ("exitedAt" - "enteredAt")) / 3600.0) AS "avgHours",
        COUNT(*) AS "sampleCount"
      FROM ordered_history
      WHERE "exitedAt" IS NOT NULL
        AND "stage" IN ('RAW_MATERIAL', 'PRODUCTION', 'PACKING', 'DISPATCH', 'DELIVERY')
      GROUP BY "stage"
    `;

    const stageDurationMap = new Map(
      stageDurationRows.map((r) => [
        r.stage,
        {
          avgHours: r.avgHours != null ? Number(Number(r.avgHours).toFixed(1)) : null,
          sampleCount: Number(r.sampleCount),
        },
      ])
    );

    const stageDurations = ["RAW_MATERIAL", "PRODUCTION", "PACKING", "DISPATCH", "DELIVERY"].map((stage) => ({
      stage,
      avgHours: stageDurationMap.get(stage)?.avgHours ?? null,
      sampleCount: stageDurationMap.get(stage)?.sampleCount ?? 0,
    }));

    // 5. Top-Selling Products
    const topProductsRows = await prisma.$queryRaw<
      Array<{
        skuId: string;
        skuCode: string;
        productName: string;
        totalUnits: bigint;
        orderCount: bigint;
      }>
    >`
      SELECT
        s."id" AS "skuId",
        s."code" AS "skuCode",
        s."name" AS "productName",
        COALESCE(SUM(ol."quantity"), 0) AS "totalUnits",
        COUNT(DISTINCT o."id") AS "orderCount"
      FROM "OrderLine" ol
      INNER JOIN "Order" o ON o."id" = ol."orderId"
      INNER JOIN "SKU" s ON s."id" = ol."skuId"
      WHERE COALESCE(o."displayOrderDateTime", o."createdAt") >= ${start}
        AND COALESCE(o."displayOrderDateTime", o."createdAt") <= ${end}
        AND o."internalStage" != 'CANCELLED'
        ${channelFilter}
      GROUP BY s."id", s."code", s."name"
      ORDER BY COALESCE(SUM(ol."quantity"), 0) DESC
      LIMIT 10
    `;

    const topProducts = topProductsRows.map((p) => ({
      skuId: p.skuId,
      skuCode: p.skuCode,
      productName: p.productName,
      totalUnits: Number(p.totalUnits),
      orderCount: Number(p.orderCount),
    }));

    // 6. Live Inventory Insights (independent of date filter)
    const [stockSummary] = await prisma.$queryRaw<
      Array<{
        totalPackedStock: bigint;
        totalUnpackedStock: bigint;
        skusWithPacked: bigint;
        skusWithUnpacked: bigint;
      }>
    >`
      SELECT
        COALESCE(SUM(CASE WHEN "bucket" = 'PACKED' THEN "quantityOnHand" ELSE 0 END), 0) AS "totalPackedStock",
        COALESCE(SUM(CASE WHEN "bucket" = 'UNPACKED' THEN "quantityOnHand" ELSE 0 END), 0) AS "totalUnpackedStock",
        COUNT(DISTINCT CASE WHEN "bucket" = 'PACKED' AND "quantityAvailable" > 0 THEN "skuId" END) AS "skusWithPacked",
        COUNT(DISTINCT CASE WHEN "bucket" = 'UNPACKED' AND "quantityAvailable" > 0 THEN "skuId" END) AS "skusWithUnpacked"
      FROM "FinishedGoodsStock"
    `;

    const [outOfStockRow] = await prisma.$queryRaw<Array<{ outOfStockSkus: bigint }>>`
      SELECT COUNT(*) AS "outOfStockSkus"
      FROM "SKU" s
      WHERE NOT EXISTS (
        SELECT 1 FROM "FinishedGoodsStock" fg
        WHERE fg."skuId" = s."id" AND fg."quantityAvailable" > 0
      )
    `;

    const [pendingDemand] = await prisma.$queryRaw<
      Array<{ unitsRequired: bigint; ordersAwaiting: bigint }>
    >`
      SELECT
        COALESCE(SUM(ol."requiredProductionQty" + ol."blockedRawMaterialQty" + ol."pendingAssessmentQty" + ol."allocatedUnpackedQty"), 0) AS "unitsRequired",
        COUNT(DISTINCT CASE WHEN o."internalStage" IN ('RAW_MATERIAL', 'PRODUCTION', 'PACKING') THEN o."id" END) AS "ordersAwaiting"
      FROM "OrderLine" ol
      INNER JOIN "Order" o ON o."id" = ol."orderId"
      WHERE o."internalStage" NOT IN ('DELIVERED', 'CANCELLED', 'RETURNED')
    `;

    const inventoryInsights = {
      totalPackedStock: Number(stockSummary?.totalPackedStock ?? 0),
      totalUnpackedStock: Number(stockSummary?.totalUnpackedStock ?? 0),
      skusWithPackedStock: Number(stockSummary?.skusWithPacked ?? 0),
      skusWithUnpackedStock: Number(stockSummary?.skusWithUnpacked ?? 0),
      outOfStockSkus: Number(outOfStockRow?.outOfStockSkus ?? 0),
      unitsRequiredForPendingOrders: Number(pendingDemand?.unitsRequired ?? 0),
      ordersAwaitingStockOrManufacturing: Number(pendingDemand?.ordersAwaiting ?? 0),
    };

    // 7. Courier Performance (normalized courier names)
    const courierRows = await prisma.$queryRaw<
      Array<{
        courierGroup: string;
        totalShipments: bigint;
        deliveredShipments: bigint;
        inTransitShipments: bigint;
        deliveryExceptions: bigint;
        rtoShipments: bigint;
        avgTransitHours: number | null;
      }>
    >`
      SELECT
        INITCAP(TRIM(s."courierName")) AS "courierGroup",
        COUNT(*) AS "totalShipments",
        COUNT(CASE WHEN s."normalizedStatus" = 'DELIVERED' THEN 1 END) AS "deliveredShipments",
        COUNT(CASE WHEN s."normalizedStatus" IN ('PICKED_UP', 'IN_TRANSIT', 'OUT_FOR_DELIVERY') THEN 1 END) AS "inTransitShipments",
        COUNT(CASE WHEN s."normalizedStatus" = 'DELIVERY_EXCEPTION' THEN 1 END) AS "deliveryExceptions",
        COUNT(CASE WHEN s."normalizedStatus" IN ('RTO', 'RETURNED') THEN 1 END) AS "rtoShipments",
        AVG(
          CASE WHEN s."dispatchedAt" IS NOT NULL AND s."deliveredAt" IS NOT NULL AND s."deliveredAt" >= s."dispatchedAt"
          THEN EXTRACT(EPOCH FROM (s."deliveredAt" - s."dispatchedAt")) / 3600.0
          END
        ) AS "avgTransitHours"
      FROM "Shipment" s
      LEFT JOIN "Order" o ON o."id" = s."orderId"
      WHERE s."createdAt" >= ${start}
        AND s."createdAt" <= ${end}
        ${channelFilter}
      GROUP BY INITCAP(TRIM(s."courierName"))
      ORDER BY COUNT(*) DESC
    `;

    const courierPerformance = courierRows.map((c) => {
      const total = Number(c.totalShipments);
      const delivered = Number(c.deliveredShipments);
      const rto = Number(c.rtoShipments);
      const completed = delivered + rto;
      return {
        courierName: c.courierGroup || "Unknown",
        totalShipments: total,
        deliveredShipments: delivered,
        inTransitShipments: Number(c.inTransitShipments),
        deliveryExceptions: Number(c.deliveryExceptions),
        rtoShipments: rto,
        avgTransitHours: c.avgTransitHours != null ? Number(Number(c.avgTransitHours).toFixed(1)) : null,
        deliverySuccessRate: completed > 0 ? Number(((delivered / completed) * 100).toFixed(1)) : null,
      };
    });

    const totalCompletedShipments = currentKpis.deliveredOrders + currentKpis.rtoOrders;
    const deliverySuccessRate =
      totalCompletedShipments > 0
        ? Number(((currentKpis.deliveredOrders / totalCompletedShipments) * 100).toFixed(1))
        : null;
    const cancellationRate =
      currentKpis.totalOrders > 0
        ? Number(((currentKpis.cancelledOrders / currentKpis.totalOrders) * 100).toFixed(1))
        : 0;
    const rtoRate =
      currentKpis.dispatchedOrders > 0
        ? Number(((currentKpis.rtoOrders / currentKpis.dispatchedOrders) * 100).toFixed(1))
        : null;

    return NextResponse.json({
      success: true,
      filters: {
        preset,
        label,
        channel: channelParam,
        interval,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        prevStartDate: prevStart?.toISOString() ?? null,
        prevEndDate: prevEnd?.toISOString() ?? null,
        availableChannels,
      },
      kpis: {
        totalOrders: {
          current: currentKpis.totalOrders,
          previous: previousKpis?.totalOrders ?? null,
          deltaPct: calcDeltaPct(currentKpis.totalOrders, previousKpis?.totalOrders ?? null),
        },
        totalUnits: {
          current: currentKpis.totalUnits,
          previous: previousKpis?.totalUnits ?? null,
          deltaPct: calcDeltaPct(currentKpis.totalUnits, previousKpis?.totalUnits ?? null),
        },
        dispatchedOrders: {
          current: currentKpis.dispatchedOrders,
          previous: previousKpis?.dispatchedOrders ?? null,
          deltaPct: calcDeltaPct(currentKpis.dispatchedOrders, previousKpis?.dispatchedOrders ?? null),
        },
        deliveredOrders: {
          current: currentKpis.deliveredOrders,
          previous: previousKpis?.deliveredOrders ?? null,
          deltaPct: calcDeltaPct(currentKpis.deliveredOrders, previousKpis?.deliveredOrders ?? null),
        },
        cancelledOrders: {
          current: currentKpis.cancelledOrders,
          previous: previousKpis?.cancelledOrders ?? null,
          deltaPct: calcDeltaPct(currentKpis.cancelledOrders, previousKpis?.cancelledOrders ?? null),
        },
        rtoOrders: {
          current: currentKpis.rtoOrders,
          previous: previousKpis?.rtoOrders ?? null,
          deltaPct: calcDeltaPct(currentKpis.rtoOrders, previousKpis?.rtoOrders ?? null),
        },
        onTimeDispatchRate: {
          current: currentKpis.onTimeDispatchRate,
          previous: previousKpis?.onTimeDispatchRate ?? null,
          deltaPct:
            currentKpis.onTimeDispatchRate != null && previousKpis?.onTimeDispatchRate != null
              ? Number((currentKpis.onTimeDispatchRate - previousKpis.onTimeDispatchRate).toFixed(1))
              : null,
        },
        avgFulfillmentHours: {
          current: currentKpis.avgFulfillmentHours,
          previous: previousKpis?.avgFulfillmentHours ?? null,
          deltaPct:
            currentKpis.avgFulfillmentHours != null && previousKpis?.avgFulfillmentHours != null
              ? calcDeltaPct(currentKpis.avgFulfillmentHours, previousKpis.avgFulfillmentHours)
              : null,
        },
      },
      trends,
      marketplacePerformance,
      fulfillmentPerformance: {
        onTimeDispatchRate: currentKpis.onTimeDispatchRate,
        avgOrderToDispatchHours: currentKpis.avgOrderToDispatchHours,
        avgTransitHours: currentKpis.avgTransitHours,
        avgOrderToDeliveryHours: currentKpis.avgFulfillmentHours,
        deliverySuccessRate,
        cancellationRate,
        rtoRate,
        stageDurations,
      },
      topProducts,
      inventoryInsights,
      courierPerformance,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Dashboard Analytics Error]", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
