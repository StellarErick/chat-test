/**
 * Delivery Estimate Service (mock)
 *
 * This is a placeholder implementation to prove the tool wiring.
 * Later you can replace this logic with:
 * - SKU -> lead time mapping (DB / metafields / CSV)
 * - destination-aware shipping methods
 * - business calendars, cutoffs, carrier SLAs, etc.
 */

/**
 * @typedef {Object} DeliveryEstimateInput
 * @property {string} order_id
 * @property {Array<{sku?: string, title?: string, quantity?: number}>} [line_items]
 * @property {{country_code?: string, postal_code?: string}} [destination]
 * @property {string} [base_date] ISO date-time string
 */

/**
 * @param {DeliveryEstimateInput} input
 * @returns {Promise<Object>} mock estimate payload
 */
export async function getDeliveryEstimateForOrder(input) {
  const now = new Date();
  const baseDate = input?.base_date ? new Date(input.base_date) : now;

  // Mock business rule: inbound 15–17 days + last-mile 4–7 days
  const inboundDays = { min: 15, max: 17 };
  const lastMileDays = { min: 4, max: 7 };
  const totalDays = { min: inboundDays.min + lastMileDays.min, max: inboundDays.max + lastMileDays.max };

  const earliest = new Date(baseDate);
  earliest.setDate(earliest.getDate() + totalDays.min);
  const latest = new Date(baseDate);
  latest.setDate(latest.getDate() + totalDays.max);

  return {
    tool: "get_delivery_estimate_for_order",
    order_id: input?.order_id || null,
    destination: input?.destination || null,
    matched_rule: {
      name: "MOCK_RULE_15_17_PLUS_4_7",
      inbound_days: inboundDays,
      last_mile_days: lastMileDays,
    },
    total_days: totalDays,
    window: {
      base_date: baseDate.toISOString(),
      earliest_delivery_at: earliest.toISOString(),
      latest_delivery_at: latest.toISOString(),
    },
    line_items: Array.isArray(input?.line_items) ? input.line_items : [],
    notes: [
      "Mock estimate. Replace getDeliveryEstimateForOrder() with real business logic.",
      "Base date defaults to 'now' unless base_date is provided.",
    ],
  };
}

