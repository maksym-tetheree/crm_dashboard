export function readWidgetUserId(search = typeof window === "undefined" ? "" : window.location.search): string {
  const query = search.startsWith("?") || search.length === 0 ? search : `?${search}`;
  return new URLSearchParams(query).get("user_id")?.trim() ?? "";
}
