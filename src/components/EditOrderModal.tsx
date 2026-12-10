"use client";

import React, { useEffect, useState } from "react";
import { Plus, Trash2, X, Loader2 } from "lucide-react";

interface SkuOption {
  id: string;
  code: string;
  name: string;
  unitPrice?: number | string | null;
}

interface EditLineInput {
  id?: string;
  skuId: string;
  quantity: number;
  unitPrice: string;
}

interface EditOrderModalProps {
  isOpen: boolean;
  order: any | null;
  onClose: () => void;
  onSuccess: (updatedOrder: any) => void;
}

export const EditOrderModal: React.FC<EditOrderModalProps> = ({
  isOpen,
  order,
  onClose,
  onSuccess,
}) => {
  const [skus, setSkus] = useState<SkuOption[]>([]);
  const [loadingSkus, setLoadingSkus] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [displayOrderCode, setDisplayOrderCode] = useState("");
  const [channel, setChannel] = useState("CUSTOM");
  const [destinationCountry, setDestinationCountry] = useState("IN");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [isCod, setIsCod] = useState(false);
  const [fulfillmentDeadline, setFulfillmentDeadline] = useState("");
  const [staffRemark, setStaffRemark] = useState("");
  const [lines, setLines] = useState<EditLineInput[]>([]);

  useEffect(() => {
    if (!isOpen || !order) return;
    setError(null);
    setDisplayOrderCode(order.displayOrderCode || "");
    setChannel(order.channel || "CUSTOM");
    setDestinationCountry(order.destinationCountry || "IN");
    setCity(order.shippingAddressCity || "");
    setState(order.shippingAddressState || "");
    setIsCod(Boolean(order.isCod));
    setFulfillmentDeadline(
      order.fulfillmentDeadline
        ? new Date(order.fulfillmentDeadline).toISOString().slice(0, 10)
        : ""
    );
    setStaffRemark(order.staffRemark || "");
    setLines(
      (order.lines || []).map((l: any) => ({
        id: l.id,
        skuId: l.skuId || l.sku?.id || "",
        quantity: Number(l.quantity || 1),
        unitPrice: l.unitPrice !== undefined && l.unitPrice !== null ? String(l.unitPrice) : "0",
      }))
    );

    if (skus.length === 0) {
      setLoadingSkus(true);
      fetch("/api/products")
        .then((r) => r.json())
        .then((data) => {
          setSkus(data.products || data.skus || []);
        })
        .catch(() => setError("Failed to load product SKUs"))
        .finally(() => setLoadingSkus(false));
    }
  }, [isOpen, order]);

  if (!isOpen || !order) return null;

  const handleLineChange = (index: number, field: keyof EditLineInput, value: string | number) => {
    setLines((prev) =>
      prev.map((line, i) => {
        if (i !== index) return line;
        if (field === "skuId") {
          const matched = skus.find((s) => s.id === value);
          return {
            ...line,
            skuId: String(value),
            unitPrice: matched?.unitPrice ? String(matched.unitPrice) : line.unitPrice,
          };
        }
        return { ...line, [field]: value };
      })
    );
  };

  const addLine = () => {
    const defaultSku = skus[0];
    setLines((prev) => [
      ...prev,
      {
        skuId: defaultSku?.id || "",
        quantity: 1,
        unitPrice: defaultSku?.unitPrice ? String(defaultSku.unitPrice) : "0",
      },
    ]);
  };

  const removeLine = (index: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (lines.length === 0 || lines.some((l) => !l.skuId || l.quantity <= 0)) {
      setError("Please select a valid SKU and quantity > 0 for every line.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/orders/${order.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          displayOrderCode: displayOrderCode.trim() || null,
          channel,
          destinationCountry,
          shippingAddressCity: city.trim() || null,
          shippingAddressState: state.trim() || null,
          isCod,
          fulfillmentDeadline: fulfillmentDeadline || undefined,
          staffRemark: staffRemark.trim() || null,
          lines: lines.map((l) => ({
            id: l.id,
            skuId: l.skuId,
            quantity: Number(l.quantity),
            unitPrice: l.unitPrice !== "" ? Number(l.unitPrice) : 0,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update order");
        return;
      }
      onSuccess(data.order);
      onClose();
    } catch {
      setError("Network error while updating order.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white rounded-xl shadow-xl border border-stone-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200">
          <div>
            <h3 className="text-base font-semibold text-stone-900">
              Edit Order — {order.uniwareOrderCode}
            </h3>
            <p className="text-xs text-stone-500">Update order details, quantities, and items</p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-stone-400 hover:text-stone-700 rounded-md hover:bg-stone-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
          {error && (
            <div className="p-3 bg-red-50 border border-red-200 text-red-800 text-xs rounded-lg">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Display / Marketplace ID
              </label>
              <input
                type="text"
                value={displayOrderCode}
                onChange={(e) => setDisplayOrderCode(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">Channel</label>
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900 bg-white"
              >
                <option value="CUSTOM">CUSTOM</option>
                <option value="SHOPIFY">SHOPIFY</option>
                <option value="AMAZON">AMAZON</option>
                <option value="WHOLESALE">WHOLESALE</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Destination Country
              </label>
              <input
                type="text"
                value={destinationCountry}
                onChange={(e) => setDestinationCountry(e.target.value.toUpperCase())}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">State</label>
              <input
                type="text"
                value={state}
                onChange={(e) => setState(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-700 mb-1">
                Fulfillment Deadline
              </label>
              <input
                type="date"
                value={fulfillmentDeadline}
                onChange={(e) => setFulfillmentDeadline(e.target.value)}
                className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
              />
            </div>
            <div className="flex items-center pt-2">
              <label className="flex items-center space-x-2 text-xs font-medium text-stone-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isCod}
                  onChange={(e) => setIsCod(e.target.checked)}
                  className="rounded border-stone-300"
                />
                <span>Cash on Delivery (COD)</span>
              </label>
            </div>
          </div>

          <div className="border-t border-stone-200 pt-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-stone-800">Order Items</span>
              <button
                type="button"
                onClick={addLine}
                className="flex items-center space-x-1 text-xs font-medium text-stone-700 hover:text-stone-900 bg-stone-100 hover:bg-stone-200 px-2.5 py-1 rounded-md transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Item</span>
              </button>
            </div>

            {loadingSkus ? (
              <div className="text-xs text-stone-500 py-2">Loading SKUs...</div>
            ) : (
              <div className="space-y-2">
                {lines.map((line, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={line.skuId}
                      onChange={(e) => handleLineChange(idx, "skuId", e.target.value)}
                      className="flex-1 px-2.5 py-1.5 text-xs border border-stone-300 rounded-md bg-white"
                      required
                    >
                      <option value="">Select SKU...</option>
                      {skus.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.code} — {s.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={line.quantity}
                      onChange={(e) =>
                        handleLineChange(idx, "quantity", parseInt(e.target.value || "1", 10))
                      }
                      className="w-20 px-2.5 py-1.5 text-xs border border-stone-300 rounded-md"
                      placeholder="Qty"
                      required
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={line.unitPrice}
                      onChange={(e) => handleLineChange(idx, "unitPrice", e.target.value)}
                      className="w-28 px-2.5 py-1.5 text-xs border border-stone-300 rounded-md"
                      placeholder="Unit Price"
                    />
                    {lines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeLine(idx)}
                        className="p-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-stone-700 mb-1">Staff Remark</label>
            <textarea
              rows={2}
              value={staffRemark}
              onChange={(e) => setStaffRemark(e.target.value)}
              className="w-full px-3 py-1.5 text-xs border border-stone-300 rounded-md focus:outline-none focus:ring-1 focus:ring-stone-900"
            />
          </div>

          <div className="flex items-center justify-end space-x-2 pt-3 border-t border-stone-200">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-1.5 text-xs font-medium text-stone-700 bg-stone-100 hover:bg-stone-200 rounded-md transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex items-center space-x-1.5 px-4 py-1.5 text-xs font-medium text-white bg-stone-900 hover:bg-stone-800 rounded-md transition disabled:opacity-50"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submitting ? "Saving..." : "Save Changes"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
