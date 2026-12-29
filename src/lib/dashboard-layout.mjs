export const dashboardWidgetIds = [
  "messages",
  "bookings",
  "posts",
  "ai_usage",
  "upcoming_bookings",
  "recent_messages",
  "quick_access",
];

export const defaultDashboardWidgets = [...dashboardWidgetIds];

const validWidgetIds = new Set(dashboardWidgetIds);

/** Accept only known widget IDs; these values control presentation, never access. */
export function normalizeDashboardWidgets(value) {
  if (!Array.isArray(value)) return [...defaultDashboardWidgets];
  return value.filter((id, index, ids) =>
    typeof id === "string" && validWidgetIds.has(id) && ids.indexOf(id) === index,
  );
}
