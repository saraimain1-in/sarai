"use client";

import type { FounderIntercomTripwireProof } from "@sarai/shared";
import { formatAlertTypeLabel } from "@/lib/founder-helpers";

export function IntercomTripwirePanel({
  data,
}: {
  data: FounderIntercomTripwireProof;
}) {
  const { intercom, tripwires, by_hotel } = data;
  const totalDeptOrders = intercom.kitchen_orders + intercom.room_service_orders;
  const kitchenPct =
    totalDeptOrders > 0 ? Math.round((intercom.kitchen_orders * 100) / totalDeptOrders) : 0;
  const rmPct = totalDeptOrders > 0 ? 100 - kitchenPct : 0;

  return (
    <section className="space-y-6">
      <div className="border-b border-[#EBEBEB] pb-4">
        <p className="font-mono-tabular text-[10px] font-bold uppercase tracking-[0.16em] text-[#71717A]">
          AGGREGATE VALUE &amp; ANTI-PILFERAGE PROOF
        </p>
        <h2 className="text-[22px] font-extrabold tracking-[-0.025em] text-[#0D0D0D]">
          Intercom Conversion &amp; Tripwire Proof
        </h2>
      </div>

      {/* Intercom Proof Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="border border-[#0D0D0D] p-4 bg-white">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            QR SCAN → ORDER RATE
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {intercom.scan_to_order_conversion_pct.toFixed(1)}%
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {intercom.total_orders} orders / {intercom.total_qr_scans} scans
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            KITCHEN ORDERS
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {intercom.kitchen_orders}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {kitchenPct}% of total orders
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            ROOM SERVICE &amp; WAITER
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {intercom.room_service_orders}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {rmPct}% of total orders
          </p>
        </div>
        <div className="border border-[#E4E4E7] p-4 bg-[#FAFAFA]">
          <p className="font-mono-tabular text-[10px] uppercase tracking-[0.14em] text-[#71717A]">
            LIVE / MORNING SPLIT
          </p>
          <p className="font-mono-tabular text-[26px] font-bold text-[#0D0D0D] mt-1">
            {intercom.live_orders} / {intercom.morning_scheduled_orders}
          </p>
          <p className="font-mono-tabular text-[10px] text-[#71717A] mt-1">
            {intercom.stays_with_qr_activity} of {intercom.total_stays} stays scanned QR
          </p>
        </div>
      </div>

      {/* Department Split Bar */}
      <div className="border border-[#E4E4E7] p-4 bg-white">
        <div className="flex justify-between font-mono-tabular text-[10px] font-bold uppercase tracking-[0.12em] text-[#0D0D0D] mb-2">
          <span>KITCHEN ({kitchenPct}%)</span>
          <span>ROOM SERVICE / WAITER ({rmPct}%)</span>
        </div>
        <div className="w-full h-4 flex bg-[#F4F4F5] border border-[#0D0D0D]">
          <div style={{ width: `${kitchenPct}%` }} className="h-full bg-[#0A0A0A]" />
          <div style={{ width: `${rmPct}%` }} className="h-full bg-[#71717A]" />
        </div>
      </div>

      {/* Tripwire Alerts Caught by Type */}
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-[16px] font-extrabold text-[#0D0D0D]">
            Anti-Pilferage Alerts Caught ({tripwires.total_alerts})
          </h3>
          <p className="font-mono-tabular text-[11px] text-[#52525B]">
            <span className="text-[#991B1B] font-bold">
              {tripwires.crimson_alerts} CRIMSON
            </span>{" "}
            · {tripwires.amber_alerts} AMBER · {tripwires.open_or_grace_alerts} OPEN ·{" "}
            {tripwires.resolved_alerts} RESOLVED
          </p>
        </div>

        <div className="overflow-x-auto border border-[#EBEBEB]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#0D0D0D] bg-[#FAFAFA] font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
                <th className="p-3">Alert Type</th>
                <th className="p-3 text-right">Total</th>
                <th className="p-3 text-right">Open / Grace</th>
                <th className="p-3 text-right">Resolved</th>
                <th className="p-3 text-right">Crimson</th>
                <th className="p-3 text-right">Amber</th>
              </tr>
            </thead>
            <tbody>
              {tripwires.alerts_by_type.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-[13px] text-[#71717A]">
                    No tripwire alerts recorded yet.
                  </td>
                </tr>
              ) : (
                tripwires.alerts_by_type.map((row) => (
                  <tr key={row.alert_type} className="border-b border-[#EBEBEB]">
                    <td className="p-3 font-mono-tabular text-[12px] font-bold text-[#0D0D0D]">
                      {formatAlertTypeLabel(row.alert_type)}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                      {row.total_count}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#991B1B] font-bold">
                      {row.open_count}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#15803D]">
                      {row.resolved_count}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#991B1B]">
                      {row.crimson_count}
                    </td>
                    <td className="p-3 text-right font-mono-tabular text-[13px] text-[#92400E]">
                      {row.amber_count}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Per-Hotel Intercom & Alert Snapshot */}
      <div>
        <h3 className="text-[16px] font-extrabold text-[#0D0D0D] mb-3">
          Property-Level Proof Rollup
        </h3>
        <div className="overflow-x-auto border border-[#EBEBEB]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#0D0D0D] bg-[#FAFAFA] font-mono-tabular text-[10px] uppercase tracking-[0.12em] text-[#52525B]">
                <th className="p-3">Hotel</th>
                <th className="p-3">Corridor</th>
                <th className="p-3 text-right">Orders</th>
                <th className="p-3 text-right">Kitchen</th>
                <th className="p-3 text-right">Room Svc</th>
                <th className="p-3 text-right">Alerts</th>
                <th className="p-3 text-right">Crimson</th>
              </tr>
            </thead>
            <tbody>
              {by_hotel.map((h) => (
                <tr key={h.hotel_id} className="border-b border-[#EBEBEB]">
                  <td className="p-3 font-bold text-[13px] text-[#0D0D0D]">{h.hotel_name}</td>
                  <td className="p-3 font-mono-tabular text-[11px] uppercase text-[#52525B]">
                    {h.corridor_zone}
                  </td>
                  <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#0D0D0D]">
                    {h.total_orders}
                  </td>
                  <td className="p-3 text-right font-mono-tabular text-[13px] text-[#0D0D0D]">
                    {h.kitchen_orders}
                  </td>
                  <td className="p-3 text-right font-mono-tabular text-[13px] text-[#0D0D0D]">
                    {h.room_service_orders}
                  </td>
                  <td className="p-3 text-right font-mono-tabular text-[13px] text-[#0D0D0D]">
                    {h.total_alerts}
                  </td>
                  <td className="p-3 text-right font-mono-tabular text-[13px] font-bold text-[#991B1B]">
                    {h.crimson_alerts}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
