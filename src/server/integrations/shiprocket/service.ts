import { prisma } from "../../db/prisma";
import { parseShipmentWebhookPayload, shouldUpdateShipmentStatus } from "./parser";
import { NormalizedShipmentEvent } from "./types";
import { uniwareSyncService } from "../uniware/sync";
import { calculateOrderPriority } from "../../services/workflow.service";

export class ShipmentService {
  /**
   * Reset order-line quantities and resolve any raw-material blocks when an
   * order is force-advanced to DISPATCH or DELIVERY via a webhook or sync
   * reconciliation, bypassing the normal inventory-allocation flow.
   *
   * Without this, the dashboard allocation breakdown still shows
   * "Pending RM" or "Blocked RM" even though the order has shipped.
   */
  private async cleanupOrderLinesOnShipmentAdvance(orderId: string): Promise<void> {
    const lines = await prisma.orderLine.findMany({
      where: { orderId },
      select: { id: true, quantity: true },
    });

    for (const line of lines) {
      await prisma.orderLine.update({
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

    // Resolve any active raw-material blocks so the queue no longer flags the order.
    await prisma.rawMaterialBlock.updateMany({
      where: {
        orderId,
        status: { in: ["PENDING_ASSESSMENT", "BLOCKED"] },
      },
      data: {
        status: "RESOLVED",
        resolvedAt: new Date(),
      },
    });
  }

  /**
   * Ingest and process a webhook from Shiprocket or Shiprocket Cargo
   */
  public async handleWebhook(payload: unknown, providerHeader?: string) {
    const rawString = JSON.stringify(payload);
    const parsed: NormalizedShipmentEvent = parseShipmentWebhookPayload(payload, providerHeader);

    // 1. Record WebhookReceipt for durability
    await prisma.webhookReceipt.create({
      data: {
        provider: parsed.provider,
        eventType: parsed.normalizedStatus,
        idempotencyKey: parsed.idempotencyKey,
        payloadJson: rawString,
        status: "PROCESSED",
      },
    }).catch(() => {
      // Ignore duplicate receipt error gracefully
    });

    if (!parsed.awbWaybill) {
      throw new Error("Payload missing required AWB or waybill identifier");
    }

    // 2. Try to find existing shipment or matching Order
    let shipment = await prisma.shipment.findFirst({
      where: {
        provider: parsed.provider,
        awbWaybill: parsed.awbWaybill,
      },
    });

    let matchedOrderId: string | null = shipment?.orderId || null;
    let matchConfidence: string = shipment?.matchConfidence || "PENDING";
    let isUnmatched = false;

    // If existing shipment was previously unmatched, try re-matching with any provided order ID
    if (!matchedOrderId && parsed.providerOrderId) {
      let order = await prisma.order.findFirst({
        where: {
          OR: [
            { uniwareOrderCode: parsed.providerOrderId },
            { displayOrderCode: parsed.providerOrderId },
          ],
        },
        include: {
          shipments: {
            orderBy: { updatedAt: "desc" },
          },
          skippedAwbs: true,
        },
      });

      // If not found locally in DB, search and ingest directly from Unicommerce
      if (!order) {
        try {
          const syncedOrder = await uniwareSyncService.processUniwareOrder(parsed.providerOrderId);
          if (syncedOrder) {
            order = await prisma.order.findUnique({
              where: { id: syncedOrder.id },
              include: {
                shipments: {
                  orderBy: { updatedAt: "desc" },
                },
                skippedAwbs: true,
              },
            });
          }
        } catch (syncErr: unknown) {
          // Unicommerce lookup failed or order does not exist
        }
      }

      if (order) {
        const incomingAwb = parsed.awbWaybill.trim();

        // 1. Check if incoming AWB is in the order's Skip List
        const isSkipped = order.skippedAwbs?.some(
          (skip) => skip.awbWaybill.trim().toLowerCase() === incomingAwb.toLowerCase()
        );

        if (isSkipped) {
          console.log(
            `[ShipmentService] AWB "${incomingAwb}" is in skip list for Order ${order.uniwareOrderCode} (${order.displayOrderCode}). Silently ignoring order update.`
          );
          // Update WebhookReceipt to reflect it was silently skipped
          await prisma.webhookReceipt.updateMany({
            where: { idempotencyKey: parsed.idempotencyKey },
            data: {
              status: "SKIPPED_SILENT",
              errorMessage: `Silently ignored: AWB "${incomingAwb}" is on order skip list.`,
            },
          }).catch(() => {});

          return {
            ignored: true,
            silent: true,
            reason: `AWB ${incomingAwb} is in order skip list`,
            orderCode: order.displayOrderCode || order.uniwareOrderCode,
          };
        }

        // 2. Check current active shipment
        const activeShipment = order.shipments?.find(
          (s) => !/KOAL\d+/i.test(s.awbWaybill)
        ) || order.shipments?.[0];

        const isTemporaryPlaceholder = (awb?: string | null) =>
          Boolean(awb && /KOAL\d+/i.test(awb.trim()));

        // If order already has an active AWB that is different from incoming
        if (
          activeShipment &&
          activeShipment.awbWaybill &&
          activeShipment.awbWaybill.trim().toLowerCase() !== incomingAwb.toLowerCase()
        ) {
          const existingRecordedAwb = activeShipment.awbWaybill.trim();

          // If the recorded AWB is NOT a placeholder (e.g. KOAL), then this is a genuine AWB Mismatch!
          if (!isTemporaryPlaceholder(existingRecordedAwb)) {
            console.warn(
              `[ShipmentService] AWB Mismatch for Order ${order.displayOrderCode || order.uniwareOrderCode}: Recorded AWB="${existingRecordedAwb}", Webhook AWB="${incomingAwb}". Flagging for user attention.`
            );

            // Update receipt status to AWB_MISMATCH
            await prisma.webhookReceipt.updateMany({
              where: { idempotencyKey: parsed.idempotencyKey },
              data: {
                status: "AWB_MISMATCH",
                errorMessage: `AWB Mismatch: Order currently has "${existingRecordedAwb}", webhook has "${incomingAwb}".`,
              },
            }).catch(() => {});

            // Upsert the shipment snapshot marked as unmatched mismatch so it is tracked and can be reconciled
            const conflictDetails = JSON.stringify({
              orderId: order.id,
              orderCode: order.displayOrderCode || order.uniwareOrderCode,
              recordedAwb: existingRecordedAwb,
              recordedCourier: activeShipment.courierName,
              incomingAwb,
              incomingCourier: parsed.courierName,
              incomingStatus: parsed.normalizedStatus,
              activity: parsed.activityDescription,
              location: parsed.scanLocation,
              provider: parsed.provider,
            });

            const existingMismatch = await prisma.shipment.findFirst({
              where: {
                provider: parsed.provider,
                awbWaybill: parsed.awbWaybill,
              },
            });

            if (existingMismatch) {
              await prisma.shipment.update({
                where: { id: existingMismatch.id },
                data: {
                  providerShipmentId: parsed.providerShipmentId || undefined,
                  courierName: parsed.courierName,
                  normalizedStatus: parsed.normalizedStatus,
                  providerStatus: parsed.providerStatus,
                  currentScanLocation: parsed.scanLocation ?? undefined,
                  currentScanActivity: parsed.activityDescription ?? undefined,
                  etdDate: parsed.estimatedDeliveryDate || undefined,
                  isUnmatched: true,
                  isAwbMismatch: true,
                  mismatchDetails: conflictDetails,
                  matchConfidence: "AWB_MISMATCH",
                },
              });
            } else {
              await prisma.shipment.create({
                data: {
                  provider: parsed.provider,
                  awbWaybill: parsed.awbWaybill,
                  providerShipmentId: parsed.providerShipmentId,
                  providerOrderId: parsed.providerOrderId,
                  courierName: parsed.courierName,
                  normalizedStatus: parsed.normalizedStatus,
                  providerStatus: parsed.providerStatus,
                  currentScanLocation: parsed.scanLocation,
                  currentScanActivity: parsed.activityDescription,
                  etdDate: parsed.estimatedDeliveryDate,
                  isUnmatched: true,
                  isAwbMismatch: true,
                  mismatchDetails: conflictDetails,
                  matchConfidence: "AWB_MISMATCH",
                },
              });
            }

            return {
              mismatch: true,
              needsAttention: true,
              orderId: order.id,
              orderCode: order.displayOrderCode || order.uniwareOrderCode,
              recordedAwb: existingRecordedAwb,
              incomingAwb,
            };
          }

          // If it WAS a temporary placeholder (KOAL), we proceed to match and automatically clean up placeholder below!
        }

        matchedOrderId = order.id;
        matchConfidence = "ORDER_CODE_MATCH";
        isUnmatched = false;

        // Clean up any stale placeholder KOAL shipment for this order
        await prisma.shipment.deleteMany({
          where: {
            orderId: matchedOrderId,
            awbWaybill: { contains: "KOAL", mode: "insensitive" },
          },
        }).catch(() => {});
      }
    }

    if (!matchedOrderId) {
      // Attempt match 1: Check if any existing shipment across any provider already has this AWB and an order
      const existingCrossProviderShipment = await prisma.shipment.findFirst({
        where: {
          awbWaybill: parsed.awbWaybill,
          orderId: { not: null },
        },
        include: { order: true },
      });

      if (existingCrossProviderShipment && existingCrossProviderShipment.orderId) {
        matchedOrderId = existingCrossProviderShipment.orderId;
        matchConfidence = "CROSS_PROVIDER_AWB_MATCH";
        isUnmatched = false;

        // Clean up any stale placeholder KOAL shipment for this order
        await prisma.shipment.deleteMany({
          where: {
            orderId: matchedOrderId,
            awbWaybill: { contains: "KOAL", mode: "insensitive" },
          },
        }).catch(() => {});
      }

      // If still unmatched, flag as unmatched
      if (!matchedOrderId) {
        isUnmatched = true;
        matchConfidence = "UNMATCHED";
      }
    }

    // 3. Upsert Shipment snapshot
    const shouldUpdateStatus = shipment
      ? shouldUpdateShipmentStatus(shipment.normalizedStatus, parsed.normalizedStatus)
      : true;

    const currentStatus = shouldUpdateStatus
      ? parsed.normalizedStatus
      : shipment!.normalizedStatus;

    const shipmentData = {
      orderId: matchedOrderId || undefined,
      providerShipmentId: parsed.providerShipmentId || undefined,
      courierName: parsed.courierName,
      normalizedStatus: currentStatus,
      providerStatus: parsed.providerStatus,
      // Always write scan activity/location when status is being updated, to avoid stale display
      currentScanLocation: shouldUpdateStatus ? (parsed.scanLocation ?? undefined) : undefined,
      currentScanActivity: shouldUpdateStatus ? (parsed.activityDescription ?? undefined) : undefined,
      etdDate: parsed.estimatedDeliveryDate || undefined,
      dispatchedAt: parsed.normalizedStatus === "PICKED_UP" || parsed.normalizedStatus === "IN_TRANSIT" ? new Date() : undefined,
      deliveredAt: parsed.normalizedStatus === "DELIVERED" ? new Date() : undefined,
      isUnmatched,
      matchConfidence,
    };

    if (shipment) {
      shipment = await prisma.shipment.update({
        where: { id: shipment.id },
        data: shipmentData,
      });

      // Also sync any other shipments sharing this same AWB across other orders
      await prisma.shipment.updateMany({
        where: {
          awbWaybill: parsed.awbWaybill,
          id: { not: shipment.id },
        },
        data: {
          providerShipmentId: parsed.providerShipmentId || undefined,
          courierName: parsed.courierName,
          normalizedStatus: currentStatus,
          providerStatus: parsed.providerStatus,
          currentScanLocation: shouldUpdateStatus ? (parsed.scanLocation ?? undefined) : undefined,
          currentScanActivity: shouldUpdateStatus ? (parsed.activityDescription ?? undefined) : undefined,
          etdDate: parsed.estimatedDeliveryDate || undefined,
          dispatchedAt: parsed.normalizedStatus === "PICKED_UP" || parsed.normalizedStatus === "IN_TRANSIT" ? new Date() : undefined,
          deliveredAt: parsed.normalizedStatus === "DELIVERED" ? new Date() : undefined,
        },
      });
    } else {
      shipment = await prisma.shipment.create({
        data: {
          ...shipmentData,
          provider: parsed.provider,
          awbWaybill: parsed.awbWaybill,
          providerOrderId: parsed.providerOrderId,
          currentScanLocation: parsed.scanLocation,
          currentScanActivity: parsed.activityDescription,
        },
      });
    }

    // 4. Record ShipmentEvent for append-only tracking history
    await prisma.shipmentEvent.create({
      data: {
        shipmentId: shipment.id,
        provider: parsed.provider,
        awbWaybill: parsed.awbWaybill,
        providerStatus: parsed.providerStatus,
        activity: parsed.activityDescription,
        location: parsed.scanLocation,
        eventTimestamp: parsed.eventTimestamp,
        rawPayloadJson: rawString,
        idempotencyKey: parsed.idempotencyKey,
      },
    }).catch(() => {
      // Idempotency constraint prevents duplicate insert
    });

    // 5. Transition order stage based on shipment status (if matched to an order).
    //
    //    Mapping:
    //      SHIPMENT_CREATED / READY_FOR_PICKUP          â†’ DISPATCH  (guard: only if order is pre-dispatch)
    //      PICKED_UP / IN_TRANSIT / OUT_FOR_DELIVERY
    //        / UNDELIVERED                              â†’ DELIVERY  (guard: only if order is pre-delivery)
    //      DELIVERED                                    â†’ DELIVERY  (existing behaviour, no guard needed)
    //      DELIVERY_EXCEPTION                           â†’ DELIVERY_EXCEPTION (existing behaviour)
    //      RTO / RETURNED                               â†’ RTO (existing behaviour)
    //
    //    Orders already at or beyond the implied target stage are never regressed.
    // Collect all orderIds linked to this AWB (supports multiple orders sharing one AWB)
    const linkedShipments = await prisma.shipment.findMany({
      where: {
        awbWaybill: parsed.awbWaybill,
        orderId: { not: null },
      },
      select: { orderId: true },
    });
    const allOrderIds = Array.from(
      new Set([matchedOrderId, ...linkedShipments.map((s) => s.orderId)].filter(Boolean) as string[])
    );

    for (const targetOrderId of allOrderIds) {
      if (parsed.normalizedStatus === "DELIVERED") {
        // Terminal positive state â€” mark order DELIVERED with priority 0.
        await prisma.order.update({
          where: { id: targetOrderId },
          data: {
            internalStage: "DELIVERED",
            priorityScore: 0,
            priorityLabel: "LOW",
            nextAction: "Delivery confirmed by courier webhook. Order fulfilled.",
            blockerReason: null,
          },
        });

        await prisma.orderStatusHistory.create({
          data: {
            orderId: targetOrderId,
            toStage: "DELIVERED",
            reason: `Shipment #${parsed.awbWaybill} delivered via ${parsed.courierName}`,
          },
        });

        // Fix allocation breakdown so the order lines no longer show
        // "in-production" or "pending RM" quantities after delivery.
        // Without this, a subsequent allocateOrder call could regress the stage.
        await this.cleanupOrderLinesOnShipmentAdvance(targetOrderId);
      } else if (parsed.normalizedStatus === "DELIVERY_EXCEPTION") {
        const order = await prisma.order.findUnique({
          where: { id: targetOrderId },
          select: { fulfillmentDeadline: true, createdAt: true },
        });
        const blocker = parsed.activityDescription || "Delivery exception reported by courier";
        const priority = order
          ? calculateOrderPriority({
              fulfillmentDeadline: order.fulfillmentDeadline,
              internalStage: "DELIVERY_EXCEPTION",
              blockerReason: blocker,
              createdAt: order.createdAt,
            })
          : null;
        await prisma.order.update({
          where: { id: targetOrderId },
          data: {
            internalStage: "DELIVERY_EXCEPTION",
            blockerReason: blocker,
            nextAction: "Coordinate with customer and courier for re-attempt",
            ...(priority ? { priorityScore: priority.score, priorityLabel: priority.label } : {}),
          },
        });
      } else if (parsed.normalizedStatus === "RTO" || parsed.normalizedStatus === "RETURNED") {
        const order = await prisma.order.findUnique({
          where: { id: targetOrderId },
          select: { fulfillmentDeadline: true, createdAt: true },
        });
        const blocker = "Package in Return to Origin workflow";
        const priority = order
          ? calculateOrderPriority({
              fulfillmentDeadline: order.fulfillmentDeadline,
              internalStage: "RTO",
              blockerReason: blocker,
              createdAt: order.createdAt,
            })
          : null;
        await prisma.order.update({
          where: { id: targetOrderId },
          data: {
            internalStage: "RTO",
            blockerReason: blocker,
            nextAction: "Inspect return parcel upon arrival at warehouse",
            ...(priority ? { priorityScore: priority.score, priorityLabel: priority.label } : {}),
          },
        });
      } else if (
        parsed.normalizedStatus === "SHIPMENT_CREATED" ||
        parsed.normalizedStatus === "READY_FOR_PICKUP"
      ) {
        // Shipment created / scheduled for pickup â†’ advance order to DISPATCH.
        // Guard: only move forward if the order is still in a pre-dispatch stage.
        const order = await prisma.order.findUnique({
          where: { id: targetOrderId },
          select: { internalStage: true, fulfillmentDeadline: true, createdAt: true },
        });

        const preDispatchStages = ["RAW_MATERIAL", "PRODUCTION", "PACKING"];
        if (order && preDispatchStages.includes(order.internalStage)) {
          const priority = calculateOrderPriority({
            fulfillmentDeadline: order.fulfillmentDeadline,
            internalStage: "DISPATCH",
            blockerReason: null,
            createdAt: order.createdAt,
          });
          await prisma.order.update({
            where: { id: targetOrderId },
            data: {
              internalStage: "DISPATCH",
              priorityScore: priority.score,
              priorityLabel: priority.label,
              nextAction: `Shipment created via ${parsed.courierName} (AWB: ${parsed.awbWaybill}). Awaiting courier pickup.`,
              blockerReason: null,
            },
          });

          await prisma.orderStatusHistory.create({
            data: {
              orderId: targetOrderId,
              toStage: "DISPATCH",
              reason: `Webhook: ${parsed.normalizedStatus} â€” AWB ${parsed.awbWaybill} via ${parsed.courierName}`,
            },
          });

          // Fix allocation breakdown: clear raw-material quantities since the order has shipped.
          await this.cleanupOrderLinesOnShipmentAdvance(targetOrderId);
        }
      } else if (
        parsed.normalizedStatus === "PICKED_UP" ||
        parsed.normalizedStatus === "IN_TRANSIT" ||
        parsed.normalizedStatus === "OUT_FOR_DELIVERY" ||
        parsed.normalizedStatus === "UNDELIVERED"
      ) {
        // Shipment picked up or actively in motion â†’ advance order to DELIVERY.
        // Guard: only move forward if the order has not yet reached DELIVERY or a terminal state.
        const order = await prisma.order.findUnique({
          where: { id: targetOrderId },
          select: { internalStage: true, fulfillmentDeadline: true, createdAt: true },
        });

        const preDeliveryStages = ["RAW_MATERIAL", "PRODUCTION", "PACKING", "DISPATCH"];
        if (order && preDeliveryStages.includes(order.internalStage)) {
          const priority = calculateOrderPriority({
            fulfillmentDeadline: order.fulfillmentDeadline,
            internalStage: "DELIVERY",
            blockerReason: null,
            createdAt: order.createdAt,
          });
          await prisma.order.update({
            where: { id: targetOrderId },
            data: {
              internalStage: "DELIVERY",
              priorityScore: priority.score,
              priorityLabel: priority.label,
              nextAction: `In transit via ${parsed.courierName} (AWB: ${parsed.awbWaybill}) â€” status: ${parsed.normalizedStatus}`,
              blockerReason: null,
            },
          });

          await prisma.orderStatusHistory.create({
            data: {
              orderId: targetOrderId,
              toStage: "DELIVERY",
              reason: `Webhook: ${parsed.normalizedStatus} â€” AWB ${parsed.awbWaybill} via ${parsed.courierName}`,
            },
          });

          // Fix allocation breakdown: clear raw-material quantities since the order has shipped.
          await this.cleanupOrderLinesOnShipmentAdvance(targetOrderId);
        }
      }
    }

    return {
      success: true,
      shipmentId: shipment.id,
      normalizedStatus: currentStatus,
      isUnmatched,
    };
  }

  /**
   * Reconcile any existing unlinked or unmatched shipments in the database:
   * Looks up Unicommerce for their providerOrderId or awbWaybill and links newly found or existing orders.
   */
  public async reconcileExistingUnmatchedShipments(): Promise<{
    checkedCount: number;
    reconciledCount: number;
    reconciledShipmentIds: string[];
  }> {
    const unlinkedShipments = await prisma.shipment.findMany({
      where: {
        OR: [
          { isUnmatched: true },
          { orderId: null },
        ],
      },
      include: {
        events: {
          take: 1,
          orderBy: { eventTimestamp: "desc" },
        },
      },
    });

    let reconciledCount = 0;
    const reconciledShipmentIds: string[] = [];

    for (const shipment of unlinkedShipments) {
      let targetOrderCode: string | null = shipment.providerOrderId || shipment.uniwareOrderCode || null;

      // Also inspect raw payload for order_id / channel_order_id if providerOrderId is null
      if (!targetOrderCode && shipment.events[0]?.rawPayloadJson) {
        try {
          const raw = JSON.parse(shipment.events[0].rawPayloadJson);
          targetOrderCode = String(raw.order_id || raw.orderId || raw.channel_order_id || "").trim() || null;
        } catch {}
      }

      let matchedOrder = null;

      if (targetOrderCode) {
        // 1. Check local DB
        matchedOrder = await prisma.order.findFirst({
          where: {
            OR: [
              { uniwareOrderCode: targetOrderCode },
              { displayOrderCode: targetOrderCode },
            ],
          },
        });

        // 2. If not in DB, fetch from Unicommerce and insert
        if (!matchedOrder) {
          try {
            const synced = await uniwareSyncService.processUniwareOrder(targetOrderCode);
            if (synced) {
              matchedOrder = synced;
            }
          } catch {
            // Unicommerce didn't have it or request failed
          }
        }
      }

      if (matchedOrder) {
        // Link shipment to order and clear unmatched flags
        await prisma.shipment.update({
          where: { id: shipment.id },
          data: {
            orderId: matchedOrder.id,
            uniwareOrderCode: matchedOrder.uniwareOrderCode,
            isUnmatched: false,
            matchConfidence: "ORDER_CODE_MATCH",
          },
        });

        // Clean up any temporary placeholder KOAL shipments
        await prisma.shipment.deleteMany({
          where: {
            orderId: matchedOrder.id,
            awbWaybill: { startsWith: "KOAL", mode: "insensitive" },
          },
        }).catch(() => {});

        // Advance order stage if appropriate
        if (["PICKED_UP", "IN_TRANSIT", "OUT_FOR_DELIVERY", "DELIVERED"].includes(shipment.normalizedStatus)) {
          const preDeliveryStages = ["RAW_MATERIAL", "PRODUCTION", "PACKING", "DISPATCH"];
          const currentOrder = await prisma.order.findUnique({
            where: { id: matchedOrder.id },
            select: { internalStage: true },
          });

          if (currentOrder && (preDeliveryStages.includes(currentOrder.internalStage) || shipment.normalizedStatus === "DELIVERED")) {
            const nextStage = shipment.normalizedStatus === "DELIVERED" ? "DELIVERED" : "DELIVERY";
            const actionText = shipment.normalizedStatus === "DELIVERED"
              ? "Delivery confirmed by courier. Order fulfilled."
              : `In transit via ${shipment.courierName} (AWB: ${shipment.awbWaybill}) â€” status: ${shipment.normalizedStatus}`;

            await prisma.order.update({
              where: { id: matchedOrder.id },
              data: {
                internalStage: nextStage,
                ...(nextStage === "DELIVERED" ? { priorityScore: 0, priorityLabel: "LOW" } : {}),
                nextAction: actionText,
                blockerReason: null,
              },
            });

            await this.cleanupOrderLinesOnShipmentAdvance(matchedOrder.id);
          }
        }

        reconciledCount++;
        reconciledShipmentIds.push(shipment.id);
      }
    }

    return {
      checkedCount: unlinkedShipments.length,
      reconciledCount,
      reconciledShipmentIds,
    };
  }
}

export const shipmentService = new ShipmentService();
