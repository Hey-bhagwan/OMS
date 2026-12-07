"use client";

import React from "react";

export interface SkuItemEntry {
  id?: string;
  skuCode?: string | null;
  skuName?: string | null;
  quantity?: number | null;
}

interface ItemsSkuDropdownProps {
  rowId: string;
  items: SkuItemEntry[];
  isOpen: boolean;
  onToggle: (rowId: string | null) => void;
}

/**
 * Renders the compact "N item(s) ▼" button and popover listing each SKU, name, and quantity.
 */
export const ItemsSkuDropdown: React.FC<ItemsSkuDropdownProps> = ({
  rowId,
  items,
  isOpen,
  onToggle,
}) => {
  const totalQty = items.reduce((sum, it) => sum + (it.quantity || 0), 0) || 1;

  return (
    <div className="relative inline-block">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggle(isOpen ? null : rowId);
        }}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition ${
          isOpen
            ? "bg-stone-200 border-stone-400 text-stone-900"
            : "bg-stone-100 hover:bg-stone-200/80 border-stone-200 text-stone-700"
        }`}
      >
        <span>{totalQty} {totalQty === 1 ? "item" : "items"}</span>
        <span className="text-[9px] text-stone-500">{isOpen ? "▲" : "▼"}</span>
      </button>

      {isOpen && (
        <>
          <div
            className="fixed inset-0 z-20"
            onClick={() => onToggle(null)}
          />
          <div className="absolute left-0 top-full mt-1.5 z-30 w-72 bg-white rounded-lg shadow-xl border border-stone-200 p-2.5 space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-stone-400 px-1">
              Order Items ({items.length})
            </div>
            <div className="divide-y divide-stone-100 max-h-60 overflow-y-auto">
              {items.map((item, idx) => (
                <div key={item.id || idx} className="py-1.5 px-1 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-stone-800 truncate" title={item.skuName || undefined}>
                      {item.skuName || item.skuCode}
                    </div>
                    <div className="text-[10px] font-mono text-stone-500">
                      {item.skuCode}
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-stone-700 shrink-0">
                    × {item.quantity || 1}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
