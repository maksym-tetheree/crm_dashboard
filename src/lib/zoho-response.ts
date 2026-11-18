export interface CoqlPayload {
  data?: unknown[];
  info?: { more_records?: boolean };
  code?: string;
  message?: string;
  users?: unknown[];
  details?: { limit?: number };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function coerceJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function unwrap(value: unknown, depth = 0): CoqlPayload | null {
  if (value == null || depth > 8) return null;
  const coerced = coerceJson(value);
  if (typeof coerced === "string") return null;
  if (Array.isArray(coerced)) return { data: coerced };
  const record = asRecord(coerced);
  if (!record) return null;
  const dataValue = coerceJson(record.data);
  if (Array.isArray(dataValue) || Array.isArray(record.users) || record.ok === true) {
    return { ...record, data: Array.isArray(dataValue) ? dataValue : record.data } as CoqlPayload;
  }
  const nestedData = asRecord(record.data);
  if (nestedData && Array.isArray(nestedData.data)) return nestedData as CoqlPayload;
  for (const key of ["statusMessage", "statusInfo", "body", "response", "output", "details", "Details"]) {
    if (record[key] == null) continue;
    const nested = unwrap(record[key], depth + 1);
    if (
      nested &&
      (Array.isArray(nested.data) || Array.isArray(nested.users) || nested.code || nested.message)
    ) {
      return nested;
    }
  }
  const code = typeof record.code === "string" ? record.code : "";
  if (code && code !== "SUCCESS") return record as CoqlPayload;
  return null;
}

export function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message.trim() : errorText(error);
  if (text && text !== "[object Object]") return text;
  if (error instanceof Error) {
    const cause = errorText((error as { cause?: unknown }).cause);
    if (cause && cause !== "[object Object]") return cause;
  }
  try {
    const json = JSON.stringify(error);
    if (json && json !== "{}" && !json.includes("[object Object]")) return json.slice(0, 300);
  } catch {
    // Fall through to the generic message.
  }
  return "Zoho refresh failed";
}

export function errorText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const record = asRecord(value);
  if (!record) return "";
  for (const key of ["message", "Message", "statusMessage", "error"]) {
    const nested = errorText(record[key]);
    if (nested && nested !== "[object Object]") return nested;
  }
  if (typeof record.code === "string" && record.code !== "SUCCESS") return record.code;
  try {
    return JSON.stringify(value).slice(0, 220);
  } catch {
    return "";
  }
}

/** Unwrap a ZOHO.CRM.CONNECTION.invoke or CRM.API.coql payload the same way the revenue widget does. */
export function parseConnectionResponse(raw: unknown): CoqlPayload {
  const root = asRecord(coerceJson(raw)) ?? {};
  const details = asRecord(root.details) ?? asRecord(root.Details) ?? {};
  const statusCode = Number(details.CODE ?? details.code ?? details.statusCode ?? 0);
  const payload = unwrap(raw) ?? {};
  const status = String(root.status ?? "").toLowerCase();

  if (statusCode === 204 || payload.code === "NO_DATA" || root.code === "NO_DATA") return { data: [] };

  const failed =
    root.status === "error" ||
    status === "false" ||
    statusCode >= 400 ||
    (Boolean(payload.code) &&
      payload.code !== "SUCCESS" &&
      !Array.isArray(payload.data) &&
      !Array.isArray(payload.users));

  if (failed) {
    const message =
      errorText(payload.message) ||
      errorText(payload.code) ||
      errorText(details.statusMessage) ||
      errorText(root.message) ||
      "Zoho connection request failed";
    throw new Error(message);
  }

  if (!Array.isArray(payload.data) && !Array.isArray(payload.users)) {
    throw new Error(`COQL response had no data array: ${preview(raw)}`);
  }

  return payload;
}

const RECORD_LIST_KEYS = ["data", "related_lists", "fields", "users"] as const;

function findConnectionRecord(value: unknown, depth: number): Record<string, unknown> | null {
  if (value == null || depth > 8) return null;
  const coerced = coerceJson(value);
  const record = asRecord(coerced);
  if (!record) return null;
  if (RECORD_LIST_KEYS.some((key) => Array.isArray(record[key]))) return record;
  const code = typeof record.code === "string" ? record.code : "";
  if (code && code !== "SUCCESS") return record;
  for (const key of ["statusMessage", "statusInfo", "body", "response", "output", "details", "Details"]) {
    if (record[key] == null) continue;
    const nested = findConnectionRecord(record[key], depth + 1);
    if (nested) return nested;
  }
  return null;
}

/** Unwrap a connection reply, including settings payloads such as related_lists and fields. */
export function readConnectionRecord(raw: unknown): Record<string, unknown> {
  const found = findConnectionRecord(raw, 0);
  if (!found) throw new Error(`Zoho response had no records: ${preview(raw)}`);
  const code = typeof found.code === "string" ? found.code : "";
  const hasList = RECORD_LIST_KEYS.some((key) => Array.isArray(found[key]));
  if (code && code !== "SUCCESS" && !hasList) {
    throw new Error(errorText(found.message) || errorText(found) || code);
  }
  return found;
}

function preview(raw: unknown): string {
  try {
    const text = typeof raw === "string" ? raw : JSON.stringify(raw);
    return text.slice(0, 220);
  } catch {
    return "unreadable response";
  }
}
