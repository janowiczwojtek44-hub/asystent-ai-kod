export type DashboardWidgetId =
  | "messages"
  | "bookings"
  | "posts"
  | "ai_usage"
  | "upcoming_bookings"
  | "recent_messages"
  | "quick_access";

export declare const dashboardWidgetIds: readonly DashboardWidgetId[];
export declare const defaultDashboardWidgets: DashboardWidgetId[];
export declare function normalizeDashboardWidgets(value: unknown): DashboardWidgetId[];
