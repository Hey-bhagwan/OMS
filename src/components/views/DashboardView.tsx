"use client";

import React, { useMemo, useState } from "react";
import {
  Package,
  Clock,
  AlertTriangle,
  Truck,
  AlertCircle,
  TrendingUp,
  TrendingDown,
  Minus,
  Factory,
  PackageCheck,
  Send,
  ShieldAlert,
  HelpCircle,
  Printer,
  RefreshCw,
  Calendar,
  Filter,
  Boxes,
  ArrowUpDown,
  Info,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  BarChart,
  Bar,
} from "recharts";
import { formatShortDate } from "@/lib/utils";
import { useCachedFetch } from "@/lib/useCachedFetch";
import { PriorityOrderCode } from "@/components/ui/PriorityOrderCode";
import { OrderInspectDrawer } from "@/components/OrderInspectDrawer";

interface DashboardViewProps {
  onNavigateToTab: (tab: any, filter?: any) => void;
  onNavigateToOrder?: (orderId: string) => void;
  searchFilter?: string;
}

const DATE_PRESETS = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last7", label: "Last 7 Days" },
  { value: "last30", label: "Last 30 Days" },
  { value: "this_month", label: "This Month" },
  { value: "last_month", label: "Last Month" },
  { value: "this_quarter", label: "This Quarter" },
  { value: "this_year", label: "This Year" },
  { value: "all_time", label: "All Time" },
  { value: "custom", label: "Custom Range" },
];

const QUEUE_FILTERS = [
  { value: "all", label: "All" },
  { value: "overdue", label: "Overdue" },
  { value: "urgent", label: "Urgent" },
  { value: "exceptions", label: "Delivery Exceptions" },
  { value: "blocked", label: "Blocked Orders" },
  { value: "awaiting_pickup", label: "Awaiting Pickup" },
];

function formatHours(hours: number | null | undefined): string {
  if (hours == null) return "Insufficient data";
  if (hours < 24) return `${hours.toFixed(1)}h`;
  const days = hours / 24;
  return `${days.toFixed(1)}d`;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  onNavigateToTab,
  searchFilter,
}) => {
  const [preset, setPreset] = useState<string>("this_month");
  const [channel, setChannel] = useState<string>("ALL");
  const [customStart, setCustomStart] = useState<string>("");
  const [customEnd, setCustomEnd] = useState<string>("");
  const [queueFilter, setQueueFilter] = useState<string>("all");
  const [visibleSeries, setVisibleSeries] = useState({
    received: true,
    dispatched: true,
    delivered: true,
    cancelled: true,
  });
  const [productSort, setProductSort] = useState<"units" | "orders">("units");
  const [selectedOrder, setSelectedOrder] = useState<any | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [loadingOrderId, setLoadingOrderId] = useState<string | null>(null);

  const analyticsUrl = useMemo(() => {
    const params = new URLSearchParams({ preset, channel });
    if (preset === "custom" && customStart) params.set("startDate", customStart);
    if (preset === "custom" && customEnd) params.set("endDate", customEnd);
    return `/api/dashboard/analytics?${params.toString()}`;
  }, [preset, channel, customStart, customEnd]);

  const statsUrl = useMemo(
    () => `/api/dashboard/stats?queueFilter=${encodeURIComponent(queueFilter)}`,
    [queueFilter]
  );

  const {
    data: statsData,
    loading: statsLoading,
    error: statsError,
    isBackgroundFetching: statsRefreshing,
    refetch: refetchStats,
    mutate: mutateStats,
  } = useCachedFetch<any>(statsUrl);

  const {
    data: analyticsData,
    loading: analyticsLoading,
    error: analyticsError,
    isBackgroundFetching: analyticsRefreshing,
    refetch: refetchAnalytics,
  } = useCachedFetch<any>(analyticsUrl);

  const viewOrderDetails = async (orderId: string) => {
    setInspectLoading(true);
    setLoadingOrderId(orderId);
    try {
      const res = await fetch(`/api/orders/${orderId}`);
      const orderData = await res.json();
      if (orderData.order) setSelectedOrder(orderData.order);
    } catch (err) {
      console.error(err);
    } finally {
      setInspectLoading(false);
      setLoadingOrderId(null);
    }
  };

  const kpis = statsData?.kpis || {};
  const priorityOrders = (statsData?.priorityOrders || []).filter((o: any) => {
    if (!searchFilter) return true;
    const q = searchFilter.toLowerCase();
    return (
      o.orderCode?.toLowerCase().includes(q) ||
      o.displayOrderCode?.toLowerCase().includes(q) ||
      o.sku?.toLowerCase().includes(q) ||
      o.productName?.toLowerCase().includes(q)
    );
  });

  const liveCards = [
    { label: "Active Orders", value: kpis.totalActiveOrders, icon: Package, color: "text-blue-700 bg-blue-50 border-blue-200", tab: "orders" },
    { label: "New Today", value: kpis.newOrdersToday, icon: Clock, color: "text-indigo-700 bg-indigo-50 border-indigo-200", tab: "orders" },
    { label: "Awaiting RM Assessment", value: kpis.awaitingRawAssessment, icon: HelpCircle, color: "text-amber-800 bg-amber-50 border-amber-200", tab: "raw_material" },
    { label: "Blocked by RM", value: kpis.blockedRawMaterial, icon: ShieldAlert, color: "text-red-700 bg-red-50 border-red-200", tab: "raw_material" },
    { label: "In Production", value: kpis.inProduction, icon: Factory, color: "text-stone-700 bg-stone-100 border-stone-200", tab: "production" },
    { label: "Awaiting Packing", value: kpis.awaitingPacking, icon: PackageCheck, color: "text-orange-700 bg-orange-50 border-orange-200", tab: "packing" },
    { label: "Awaiting Dispatch", value: kpis.awaitingDispatch, icon: Send, color: "text-purple-700 bg-purple-50 border-purple-200", tab: "dispatch" },
    { label: "In Transit", value: kpis.inTransit, icon: Truck, color: "text-teal-700 bg-teal-50 border-teal-200", tab: "delivery" },
    { label: "Delayed / Overdue", value: kpis.delayedOrders, icon: AlertTriangle, color: "text-rose-700 bg-rose-50 border-rose-200 font-bold", tab: "orders" },
    { label: "Orders On Hold", value: kpis.onHoldOrders, icon: AlertCircle, color: "text-yellow-800 bg-yellow-50 border-yellow-200", tab: "orders" },
    { label: "Delivery Exceptions", value: kpis.deliveryExceptions, icon: AlertTriangle, color: "text-pink-700 bg-pink-50 border-pink-200", tab: "delivery" },
  ];

  const histKpis = analyticsData?.kpis || {};
  const historicalKpiCards = [
    {
      key: "totalOrders",
      label: "Total Orders",
      metric: histKpis.totalOrders,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Distinct orders received during the selected period (by order date / creation date).",
    },
    {
      key: "totalUnits",
      label: "Total Units Ordered",
      metric: histKpis.totalUnits,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Total unit quantity across all order lines for orders received in the selected period.",
    },
    {
      key: "dispatchedOrders",
      label: "Dispatched Orders",
      metric: histKpis.dispatchedOrders,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Distinct orders with a shipment dispatchedAt timestamp within the selected period.",
    },
    {
      key: "deliveredOrders",
      label: "Delivered Orders",
      metric: histKpis.deliveredOrders,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Distinct orders with a shipment deliveredAt timestamp within the selected period.",
    },
    {
      key: "cancelledOrders",
      label: "Cancelled Orders",
      metric: histKpis.cancelledOrders,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Distinct orders transitioned to CANCELLED within the selected period.",
    },
    {
      key: "rtoOrders",
      label: "Returned / RTO Orders",
      metric: histKpis.rtoOrders,
      format: (v: number | null) => (v == null ? "—" : v.toLocaleString()),
      tooltip: "Distinct orders with shipments in RTO or RETURNED status updated in the selected period.",
    },
    {
      key: "onTimeDispatchRate",
      label: "On-Time Dispatch Rate",
      metric: histKpis.onTimeDispatchRate,
      format: (v: number | null) => (v == null ? "Insufficient data" : `${v}%`),
      suffix: "pts",
      tooltip: "Percentage of dispatched orders with a fulfillment deadline where dispatchedAt <= fulfillmentDeadline.",
    },
    {
      key: "avgFulfillmentHours",
      label: "Avg Fulfillment Time",
      metric: histKpis.avgFulfillmentHours,
      format: (v: number | null) => formatHours(v),
      invertTrend: true,
      tooltip: "Average time from order creation to delivery (deliveredAt) for orders delivered in the selected period.",
    },
  ];

  const sortedTopProducts = useMemo(() => {
    const list = [...(analyticsData?.topProducts || [])];
    return list.sort((a, b) =>
      productSort === "units" ? b.totalUnits - a.totalUnits : b.orderCount - a.orderCount
    );
  }, [analyticsData?.topProducts, productSort]);

  const stageLabelMap: Record<string, string> = {
    RAW_MATERIAL: "Raw Material Assessment",
    PRODUCTION: "Production",
    PACKING: "Packing",
    DISPATCH: "Dispatch",
    DELIVERY: "Delivery",
  };

  return (
    <div className="space-y-6">
      {/* 1. Dashboard Header & Historical Analytics Filters */}
      <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs no-print">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div>
            <h1 className="text-base font-bold text-stone-900">Koa Living Operations & Business Analytics</h1>
            <p className="text-xs text-stone-500 mt-0.5">
              {analyticsData?.filters?.startDate && analyticsData?.filters?.endDate
                ? `Analytics window: ${formatShortDate(analyticsData.filters.startDate)} – ${formatShortDate(analyticsData.filters.endDate)} (IST)`
                : "Select a date range and marketplace to analyze historical performance"}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center space-x-1.5 bg-stone-50 border border-stone-200 rounded-lg px-2.5 py-1.5">
              <Calendar className="w-3.5 h-3.5 text-stone-500" />
              <select
                value={preset}
                onChange={(e) => setPreset(e.target.value)}
                className="bg-transparent text-xs font-medium text-stone-800 focus:outline-none"
              >
                {DATE_PRESETS.map((p) => (
                  <option key={p.value} value={p.value}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            {preset === "custom" && (
              <div className="flex items-center space-x-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="text-xs border border-stone-200 rounded-lg px-2 py-1.5 bg-white text-stone-800"
                />
                <span className="text-xs text-stone-400">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="text-xs border border-stone-200 rounded-lg px-2 py-1.5 bg-white text-stone-800"
                />
              </div>
            )}

            <div className="flex items-center space-x-1.5 bg-stone-50 border border-stone-200 rounded-lg px-2.5 py-1.5">
              <Filter className="w-3.5 h-3.5 text-stone-500" />
              <select
                value={channel}
                onChange={(e) => setChannel(e.target.value)}
                className="bg-transparent text-xs font-medium text-stone-800 focus:outline-none"
              >
                <option value="ALL">All Marketplaces</option>
                {(analyticsData?.filters?.availableChannels || []).map((ch: string) => (
                  <option key={ch} value={ch}>
                    {ch}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => {
                refetchAnalytics();
                refetchStats();
              }}
              className="flex items-center space-x-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white hover:bg-stone-50 border border-stone-200 rounded-lg transition"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-stone-500 ${
                  analyticsRefreshing || statsRefreshing ? "animate-spin text-[#a27b5c]" : ""
                }`}
              />
              <span>Refresh</span>
            </button>

            <button
              onClick={() => window.print()}
              className="flex items-center space-x-1.5 px-3 py-1.5 text-xs font-medium text-stone-700 bg-white hover:bg-stone-50 border border-stone-200 rounded-lg transition"
            >
              <Printer className="w-3.5 h-3.5 text-stone-500" />
              <span>Print</span>
            </button>
          </div>
        </div>
      </div>

      {/* 2. Historical Order Analytics KPI Cards */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-xs font-semibold text-stone-700 uppercase tracking-wider">
            Order Analytics Overview ({analyticsData?.filters?.label || "This Month"})
          </h2>
          {channel !== "ALL" && (
            <button
              onClick={() => setChannel("ALL")}
              className="text-xs text-[#8b6649] hover:underline font-medium"
            >
              Clear marketplace filter ({channel})
            </button>
          )}
        </div>

        {analyticsError ? (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center justify-between">
            <span className="text-xs text-rose-700">Failed to load historical analytics: {analyticsError}</span>
            <button
              onClick={() => refetchAnalytics()}
              className="px-3 py-1 text-xs font-medium bg-white border border-rose-200 text-rose-700 rounded-md hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        ) : analyticsLoading && !analyticsData ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Array.from({ length: 8 }).map((_, i) => (
              <div key={i} className="h-24 bg-stone-100 rounded-xl animate-pulse border border-stone-200" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {historicalKpiCards.map((card) => {
              const m = card.metric || { current: null, previous: null, deltaPct: null };
              const delta = m.deltaPct;
              const isPositive = delta != null && delta > 0;
              const isNegative = delta != null && delta < 0;
              const good = card.invertTrend ? isNegative : isPositive;
              const bad = card.invertTrend ? isPositive : isNegative;

              return (
                <div
                  key={card.key}
                  className="bg-white border border-stone-200 rounded-xl p-3.5 shadow-2xs flex flex-col justify-between"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-medium text-stone-600">{card.label}</span>
                    <span title={card.tooltip} className="text-stone-400 hover:text-stone-600 cursor-help">
                      <Info className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="text-xl font-bold text-stone-900">{card.format(m.current)}</span>
                    {delta != null ? (
                      <span
                        className={`inline-flex items-center gap-0.5 text-[11px] font-semibold px-1.5 py-0.5 rounded-full ${
                          good
                            ? "bg-emerald-50 text-emerald-700"
                            : bad
                            ? "bg-rose-50 text-rose-700"
                            : "bg-stone-100 text-stone-600"
                        }`}
                      >
                        {isPositive ? (
                          <TrendingUp className="w-3 h-3" />
                        ) : isNegative ? (
                          <TrendingDown className="w-3 h-3" />
                        ) : (
                          <Minus className="w-3 h-3" />
                        )}
                        {delta > 0 ? `+${delta}` : delta}
                        {card.suffix || "%"}
                      </span>
                    ) : (
                      <span className="text-[11px] text-stone-400">No prior</span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-stone-400">
                    Prev: {m.previous != null ? card.format(m.previous) : "N/A"}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Live Operational Overview */}
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-xs font-semibold text-stone-700 uppercase tracking-wider">
            Live Operational Overview (Current Queue State)
          </h2>
          <span className="text-[11px] text-stone-400">Independent of historical date filters</span>
        </div>

        {statsError ? (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 flex items-center justify-between">
            <span className="text-xs text-rose-700">Failed to load live operational stats: {statsError}</span>
            <button
              onClick={() => refetchStats()}
              className="px-3 py-1 text-xs font-medium bg-white border border-rose-200 text-rose-700 rounded-md hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        ) : statsLoading && !statsData ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {Array.from({ length: 11 }).map((_, i) => (
              <div key={i} className="h-20 bg-stone-100 rounded-xl animate-pulse border border-stone-200" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
            {liveCards.map((card, i) => {
              const Icon = card.icon;
              return (
                <button
                  key={i}
                  onClick={() => onNavigateToTab(card.tab)}
                  className={`p-3 rounded-xl border text-left transition hover:shadow-sm flex flex-col justify-between ${card.color}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium leading-tight">{card.label}</span>
                    <Icon className="w-4 h-4 opacity-75 shrink-0" />
                  </div>
                  <div className="mt-2 text-2xl font-bold">{card.value ?? 0}</div>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 4. Priority Attention Queue */}
      <div className="bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
        <div className="px-4 py-3.5 border-b border-stone-200 bg-stone-50/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-stone-900">Priority Attention Queue</h3>
            <p className="text-xs text-stone-500">
              Top 12 eligible orders requiring immediate action, ordered by calculated priority score
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 no-print">
            {QUEUE_FILTERS.map((f) => (
              <button
                key={f.value}
                onClick={() => setQueueFilter(f.value)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                  queueFilter === f.value
                    ? "bg-[#3f362f] text-white"
                    : "bg-white text-stone-600 border border-stone-200 hover:bg-stone-100"
                }`}
              >
                {f.label}
              </button>
            ))}
            <button
              onClick={() => onNavigateToTab("orders")}
              className="ml-2 text-xs font-medium text-[#8b6649] hover:text-[#6f4e35]"
            >
              View All Orders →
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-stone-200 text-xs font-semibold text-stone-500 bg-stone-50/40">
                <th className="py-2.5 px-4">Order Code</th>
                <th className="py-2.5 px-3">Channel & Status</th>
                <th className="py-2.5 px-3">Product / SKU</th>
                <th className="py-2.5 px-3">Stage</th>
                <th className="py-2.5 px-3">Allocation</th>
                <th className="py-2.5 px-3">Deadline</th>
                <th className="py-2.5 px-3">Recommended Next Action</th>
                <th className="py-2.5 px-3">Latest Activity</th>
                <th className="py-2.5 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {priorityOrders.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-stone-400">
                    No active orders match this priority filter.
                  </td>
                </tr>
              ) : (
                priorityOrders.map((o: any) => (
                  <tr
                    key={o.id}
                    onClick={() => viewOrderDetails(o.id)}
                    className="hover:bg-stone-50/80 transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-semibold text-stone-900">
                      <PriorityOrderCode
                        orderCode={o.orderCode}
                        displayOrderCode={o.displayOrderCode}
                        priorityLabel={o.priorityLabel}
                        priorityScore={o.priorityScore}
                        priorityReason={o.priorityReason}
                        onClick={() => viewOrderDetails(o.id)}
                      />
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-medium bg-stone-100 text-stone-700 border border-stone-200">
                        {o.channel}
                      </span>
                      <div className="text-[11px] text-stone-400 mt-0.5">Uniware: {o.uniwareStatus}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <div className="font-medium text-stone-800">{o.sku}</div>
                      <div className="text-[11px] text-stone-500 max-w-[160px] truncate">{o.productName}</div>
                    </td>
                    <td className="py-2.5 px-3">
                      <span className="inline-flex px-2 py-0.5 rounded text-[11px] font-semibold bg-stone-100 text-stone-800 border border-stone-200">
                        {o.currentStage}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-[11px]">
                      <div className="text-emerald-700 font-medium">
                        Packed: {o.allocatedPackedQty} / {o.quantity}
                      </div>
                      {o.requiredProductionQty > 0 && (
                        <div className="text-stone-600">Prod: {o.requiredProductionQty}</div>
                      )}
                      {o.blockedRawMaterialQty > 0 && (
                        <div className="text-rose-600 font-medium">Blocked RM: {o.blockedRawMaterialQty}</div>
                      )}
                      {o.pendingAssessmentQty > 0 && (
                        <div className="text-amber-600 font-medium">Pending RM: {o.pendingAssessmentQty}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-stone-600">
                      {o.fulfillmentDeadline ? formatShortDate(o.fulfillmentDeadline) : "—"}
                    </td>
                    <td className="py-2.5 px-3 max-w-[220px]">
                      <div className="font-medium text-stone-800 line-clamp-2">{o.nextAction}</div>
                      {o.blocker && o.blocker !== "None" && (
                        <div className="text-[11px] text-rose-600 mt-0.5 truncate">Blocker: {o.blocker}</div>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-[11px] text-stone-500 max-w-[160px] truncate">
                      {o.lastRemark || o.lastActivity || "—"}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          viewOrderDetails(o.id);
                        }}
                        disabled={loadingOrderId === o.id}
                        className="px-2.5 py-1 text-xs font-medium text-[#8b6649] bg-[#f7f4f0] hover:bg-[#efe8df] border border-[#e3d7c8] rounded-md transition"
                      >
                        {loadingOrderId === o.id ? "..." : "Inspect"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Order Trends & Marketplace Distribution */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">Order Trend Analytics</h3>
              <p className="text-xs text-stone-500">
                Event-based timeline ({analyticsData?.filters?.interval || "day"}ly aggregation, IST)
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { key: "received", label: "Received", color: "#3b82f6" },
                { key: "dispatched", label: "Dispatched", color: "#8b5cf6" },
                { key: "delivered", label: "Delivered", color: "#10b981" },
                { key: "cancelled", label: "Cancelled", color: "#ef4444" },
              ].map((s) => {
                const active = visibleSeries[s.key as keyof typeof visibleSeries];
                return (
                  <button
                    key={s.key}
                    onClick={() =>
                      setVisibleSeries((prev) => ({
                        ...prev,
                        [s.key]: !prev[s.key as keyof typeof visibleSeries],
                      }))
                    }
                    className={`inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium rounded-md border transition ${
                      active
                        ? "bg-stone-50 border-stone-300 text-stone-800"
                        : "bg-white border-stone-200 text-stone-400 opacity-60"
                    }`}
                  >
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: s.color }} />
                    {s.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={analyticsData?.trends || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fill: "#78716c" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#78716c" }} />
                <RechartsTooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                {visibleSeries.received && (
                  <Area type="monotone" dataKey="received" name="Received" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.12} strokeWidth={2} />
                )}
                {visibleSeries.dispatched && (
                  <Area type="monotone" dataKey="dispatched" name="Dispatched" stroke="#8b5cf6" fill="#8b5cf6" fillOpacity={0.12} strokeWidth={2} />
                )}
                {visibleSeries.delivered && (
                  <Area type="monotone" dataKey="delivered" name="Delivered" stroke="#10b981" fill="#10b981" fillOpacity={0.12} strokeWidth={2} />
                )}
                {visibleSeries.cancelled && (
                  <Area type="monotone" dataKey="cancelled" name="Cancelled" stroke="#ef4444" fill="#ef4444" fillOpacity={0.1} strokeWidth={2} />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <h3 className="text-sm font-semibold text-stone-900">Marketplace Distribution</h3>
          <p className="text-xs text-stone-500 mb-3">Orders received in selected period</p>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={analyticsData?.marketplacePerformance || []} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#e7e5e4" />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "#78716c" }} />
                <YAxis type="category" dataKey="channel" width={90} tick={{ fontSize: 11, fill: "#44403c" }} />
                <RechartsTooltip contentStyle={{ fontSize: 12, borderRadius: 8 }} />
                <Bar dataKey="totalOrders" name="Orders" fill="#a27b5c" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* 6. Marketplace Performance Table */}
      <div className="bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-200 bg-stone-50/70">
          <h3 className="text-sm font-semibold text-stone-900">Marketplace Performance (Order Cohort)</h3>
          <p className="text-xs text-stone-500">
            Click any marketplace row to filter historical analytics by that channel
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-stone-500 bg-stone-50/40 font-semibold">
                <th className="py-2.5 px-4">Marketplace</th>
                <th className="py-2.5 px-3 text-right">Orders</th>
                <th className="py-2.5 px-3 text-right">Units</th>
                <th className="py-2.5 px-3 text-right">Dispatched</th>
                <th className="py-2.5 px-3 text-right">Delivered</th>
                <th className="py-2.5 px-3 text-right">Cancelled</th>
                <th className="py-2.5 px-3 text-right">Overdue</th>
                <th className="py-2.5 px-3 text-right">RTO</th>
                <th className="py-2.5 px-3 text-right">Share</th>
                <th className="py-2.5 px-4 text-right">On-Time Dispatch</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {(analyticsData?.marketplacePerformance || []).length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-6 text-center text-stone-400">
                    No marketplace orders in selected period.
                  </td>
                </tr>
              ) : (
                (analyticsData?.marketplacePerformance || []).map((m: any) => (
                  <tr
                    key={m.channel}
                    onClick={() => setChannel(m.channel)}
                    className="hover:bg-stone-50 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 px-4 font-semibold text-stone-900">{m.channel}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{m.totalOrders}</td>
                    <td className="py-2.5 px-3 text-right">{m.totalUnits}</td>
                    <td className="py-2.5 px-3 text-right">{m.dispatchedOrders}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-700 font-medium">{m.deliveredOrders}</td>
                    <td className="py-2.5 px-3 text-right text-rose-600">{m.cancelledOrders}</td>
                    <td className="py-2.5 px-3 text-right text-amber-700">{m.overdueOrders}</td>
                    <td className="py-2.5 px-3 text-right">{m.rtoOrders}</td>
                    <td className="py-2.5 px-3 text-right">{m.contributionPct}%</td>
                    <td className="py-2.5 px-4 text-right">
                      {m.onTimeDispatchRate != null ? `${m.onTimeDispatchRate}%` : "Insufficient data"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* 7. Fulfillment Performance & Bottleneck Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <h3 className="text-sm font-semibold text-stone-900">Fulfillment Performance</h3>
          <p className="text-xs text-stone-500 mb-3">Speed & reliability across the selected period</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {[
              { label: "On-Time Dispatch", val: analyticsData?.fulfillmentPerformance?.onTimeDispatchRate != null ? `${analyticsData.fulfillmentPerformance.onTimeDispatchRate}%` : "Insufficient data" },
              { label: "Order → Dispatch", val: formatHours(analyticsData?.fulfillmentPerformance?.avgOrderToDispatchHours) },
              { label: "Avg Courier Transit", val: formatHours(analyticsData?.fulfillmentPerformance?.avgTransitHours) },
              { label: "Order → Delivery", val: formatHours(analyticsData?.fulfillmentPerformance?.avgOrderToDeliveryHours) },
              { label: "Delivery Success", val: analyticsData?.fulfillmentPerformance?.deliverySuccessRate != null ? `${analyticsData.fulfillmentPerformance.deliverySuccessRate}%` : "Insufficient data" },
              { label: "Cancellation / RTO", val: `${analyticsData?.fulfillmentPerformance?.cancellationRate ?? 0}% / ${analyticsData?.fulfillmentPerformance?.rtoRate != null ? `${analyticsData.fulfillmentPerformance.rtoRate}%` : "N/A"}` },
            ].map((item, idx) => (
              <div key={idx} className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
                <div className="text-stone-500 text-[11px]">{item.label}</div>
                <div className="text-sm font-bold text-stone-900 mt-1">{item.val}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">Stage Bottleneck Analysis</h3>
              <p className="text-xs text-stone-500">Average hours spent per stage (from OrderStatusHistory)</p>
            </div>
            <span
              title="Calculated from consecutive OrderStatusHistory transitions. Stages without completed transitions show Insufficient data."
              className="text-stone-400 cursor-help"
            >
              <Info className="w-4 h-4" />
            </span>
          </div>
          <div className="space-y-2.5">
            {(analyticsData?.fulfillmentPerformance?.stageDurations || []).map((s: any) => {
              const maxHours = Math.max(
                1,
                ...(analyticsData?.fulfillmentPerformance?.stageDurations || []).map((x: any) => x.avgHours || 0)
              );
              const pct = s.avgHours != null ? Math.min(100, Math.round((s.avgHours / maxHours) * 100)) : 0;
              return (
                <div key={s.stage} className="text-xs">
                  <div className="flex justify-between mb-1">
                    <span className="font-medium text-stone-700">{stageLabelMap[s.stage] || s.stage}</span>
                    <span className="text-stone-600 font-semibold">
                      {s.avgHours != null ? `${formatHours(s.avgHours)} (${s.sampleCount} transitions)` : "Insufficient data"}
                    </span>
                  </div>
                  <div className="w-full h-2 bg-stone-100 rounded-full overflow-hidden">
                    <div className="h-full bg-[#a27b5c] rounded-full" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* 8. Top-Selling Products & Live Inventory Insights */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">Top-Selling Products</h3>
              <p className="text-xs text-stone-500">Top 10 SKUs in selected period (excl. cancelled)</p>
            </div>
            <button
              onClick={() => setProductSort((s) => (s === "units" ? "orders" : "units"))}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-stone-50 border border-stone-200 rounded-md text-stone-700 hover:bg-stone-100"
            >
              <ArrowUpDown className="w-3 h-3" />
              Sort: {productSort === "units" ? "Units" : "Orders"}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-stone-200 text-stone-500">
                  <th className="py-2 pr-2">SKU</th>
                  <th className="py-2 px-2">Product</th>
                  <th className="py-2 px-2 text-right">Units</th>
                  <th className="py-2 pl-2 text-right">Orders</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {sortedTopProducts.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-6 text-center text-stone-400">
                      No product orders in selected period.
                    </td>
                  </tr>
                ) : (
                  sortedTopProducts.map((p: any) => (
                    <tr key={p.skuId}>
                      <td className="py-2 pr-2 font-mono font-medium text-stone-800">{p.skuCode}</td>
                      <td className="py-2 px-2 text-stone-600 max-w-[200px] truncate">{p.productName}</td>
                      <td className="py-2 px-2 text-right font-semibold text-stone-900">{p.totalUnits}</td>
                      <td className="py-2 pl-2 text-right text-stone-600">{p.orderCount}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white border border-stone-200 rounded-xl p-4 shadow-2xs">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-sm font-semibold text-stone-900">Live Inventory Insights</h3>
              <p className="text-xs text-stone-500">Current finished-goods stock & pending demand</p>
            </div>
            <Boxes className="w-4 h-4 text-[#a27b5c]" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            {[
              { label: "Total Packed Stock", val: analyticsData?.inventoryInsights?.totalPackedStock ?? 0 },
              { label: "Total Unpacked Stock", val: analyticsData?.inventoryInsights?.totalUnpackedStock ?? 0 },
              { label: "SKUs w/ Packed Stock", val: analyticsData?.inventoryInsights?.skusWithPackedStock ?? 0 },
              { label: "SKUs w/ Unpacked Stock", val: analyticsData?.inventoryInsights?.skusWithUnpackedStock ?? 0 },
              { label: "Out-of-Stock SKUs", val: analyticsData?.inventoryInsights?.outOfStockSkus ?? 0 },
              { label: "Units Needed (Pending)", val: analyticsData?.inventoryInsights?.unitsRequiredForPendingOrders ?? 0 },
              { label: "Orders Awaiting Stock/Mfg", val: analyticsData?.inventoryInsights?.ordersAwaitingStockOrManufacturing ?? 0 },
            ].map((item, idx) => (
              <div key={idx} className="p-3 bg-stone-50 border border-stone-200 rounded-lg">
                <div className="text-stone-500 text-[11px]">{item.label}</div>
                <div className="text-lg font-bold text-stone-900 mt-1">{item.val.toLocaleString()}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* 9. Courier Performance Table */}
      <div className="bg-white border border-stone-200 rounded-xl shadow-2xs overflow-hidden">
        <div className="px-4 py-3 border-b border-stone-200 bg-stone-50/70">
          <h3 className="text-sm font-semibold text-stone-900">Courier Performance</h3>
          <p className="text-xs text-stone-500">
            Shipment-level metrics grouped by normalized courier name
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-stone-200 text-stone-500 bg-stone-50/40 font-semibold">
                <th className="py-2.5 px-4">Courier</th>
                <th className="py-2.5 px-3 text-right">Shipments</th>
                <th className="py-2.5 px-3 text-right">Delivered</th>
                <th className="py-2.5 px-3 text-right">In Transit</th>
                <th className="py-2.5 px-3 text-right">Exceptions</th>
                <th className="py-2.5 px-3 text-right">RTO / Returned</th>
                <th className="py-2.5 px-3 text-right">Avg Transit</th>
                <th className="py-2.5 px-4 text-right">Delivery Success</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {(analyticsData?.courierPerformance || []).length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-6 text-center text-stone-400">
                    No shipments recorded in selected period.
                  </td>
                </tr>
              ) : (
                (analyticsData?.courierPerformance || []).map((c: any) => (
                  <tr key={c.courierName} className="hover:bg-stone-50">
                    <td className="py-2.5 px-4 font-semibold text-stone-900">{c.courierName}</td>
                    <td className="py-2.5 px-3 text-right font-medium">{c.totalShipments}</td>
                    <td className="py-2.5 px-3 text-right text-emerald-700 font-medium">{c.deliveredShipments}</td>
                    <td className="py-2.5 px-3 text-right">{c.inTransitShipments}</td>
                    <td className="py-2.5 px-3 text-right text-rose-600">{c.deliveryExceptions}</td>
                    <td className="py-2.5 px-3 text-right">{c.rtoShipments}</td>
                    <td className="py-2.5 px-3 text-right">{formatHours(c.avgTransitHours)}</td>
                    <td className="py-2.5 px-4 text-right">
                      {c.deliverySuccessRate != null ? `${c.deliverySuccessRate}%` : "Insufficient data"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Slide-out Order Inspection Drawer directly on Dashboard */}
      <OrderInspectDrawer
        orderId={selectedOrder?.id || loadingOrderId}
        order={selectedOrder}
        loading={inspectLoading}
        onClose={() => setSelectedOrder(null)}
        onOrderUpdate={(updated) => {
          setSelectedOrder(updated);
          mutateStats((prev: any) => {
            if (!prev || !prev.priorityOrders) return prev;
            return {
              ...prev,
              priorityOrders: prev.priorityOrders.map((o: any) =>
                o.id === updated.id
                  ? {
                      ...o,
                      currentStage: updated.internalStage ?? o.currentStage,
                      priorityLabel: updated.priorityLabel ?? o.priorityLabel,
                      priorityScore: updated.priorityScore ?? o.priorityScore,
                      blocker: updated.blockerReason ?? "None",
                      nextAction: updated.nextAction ?? o.nextAction,
                    }
                  : o
              ),
            };
          });
        }}
        onRefresh={() => {
          refetchStats();
          if (selectedOrder) viewOrderDetails(selectedOrder.id);
        }}
      />
    </div>
  );
};
