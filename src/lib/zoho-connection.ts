import { describeError, parseConnectionResponse, type CoqlPayload } from "@/lib/zoho-response";

const CONNECTION_NAME = "zdbconnection";
const CRM_API_ROOT = "https://www.zohoapis.com";
const CRM_VERSION = "v5";

const DC_API: Record<string, string> = {
  "crm.zoho.com": "https://www.zohoapis.com",
  "crm.zoho.eu": "https://www.zohoapis.eu",
  "crm.zoho.in": "https://www.zohoapis.in",
  "crm.zoho.com.au": "https://www.zohoapis.com.au",
  "crm.zoho.jp": "https://www.zohoapis.jp",
  "crm.zoho.ca": "https://www.zohoapis.ca",
  "crm.zoho.sa": "https://www.zohoapis.sa",
};

const DC_CRM: Record<string, string> = {
  "crm.zoho.com": "https://crm.zoho.com",
  "crm.zoho.eu": "https://crm.zoho.eu",
  "crm.zoho.in": "https://crm.zoho.in",
  "crm.zoho.com.au": "https://crm.zoho.com.au",
  "crm.zoho.jp": "https://crm.zoho.jp",
  "crm.zoho.ca": "https://crm.zoho.ca",
  "crm.zoho.sa": "https://crm.zoho.sa",
};

const ORG_ID = "796073821";
const CANVAS_ID = "5540654000130215213";
const CRM_PROXY = String(import.meta.env.VITE_CRM_PROXY ?? "").replace(/\/$/, "");

let boot: Promise<void> | null = null;
let parentReady = false;
let watchingParent = false;

function watchParentFrame() {
  if (watchingParent || window.self === window.top) return;
  watchingParent = true;
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    let payload: unknown = event.data;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        return;
      }
    }
    const eventName = payload && typeof payload === "object" && "eventName" in payload ? String((payload as { eventName?: unknown }).eventName) : "";
    if (eventName === "SET_CONTEXT") parentReady = true;
  });
}

function noteParentReady(): void {
  if (window.__zohoParentReady) parentReady = true;
}

export function zohoBridgeStatus(): string {
  const serviceOrigin = new URLSearchParams(window.location.search).get("serviceOrigin") || "missing";
  const parent = window.location.ancestorOrigins?.[0] || "unknown";
  return `serviceOrigin ${serviceOrigin}, parent ${parent}, messages ${window.__zohoParentMessages ?? 0}, last ${window.__zohoParentLast || "none"}`;
}

export function whenZohoReady(): Promise<void> {
  if (!boot) {
    boot = new Promise((resolve) => {
      const zoho = window.ZOHO;
      // A top-level page never receives the CRM parent frame.
      if (!zoho?.embeddedApp || window.self === window.top) {
        resolve();
        return;
      }
      watchParentFrame();
      noteParentReady();
      let resolved = false;
      const finish = () => {
        parentReady = true;
        if (resolved) return;
        resolved = true;
        resolve();
      };
      if (parentReady) {
        finish();
        return;
      }
      zoho.embeddedApp.on("PageLoad", finish);
      try {
        const pending = window.__zohoInit || zoho.embeddedApp.init();
        if (pending && typeof (pending as Promise<void>).then === "function") {
          void (pending as Promise<void>).then(finish).catch(() => undefined);
        }
      } catch {
        // The SDK throws when the parent frame has not answered yet.
      }
      window.setTimeout(() => {
        noteParentReady();
        if (resolved) return;
        resolved = true;
        resolve();
      }, 20000);
    });
  }
  return boot;
}

export function connectionAvailable(): boolean {
  noteParentReady();
  if (window.self === window.top || !parentReady) return false;
  const crm = window.ZOHO?.CRM;
  return typeof crm?.CONNECTION?.invoke === "function" || typeof crm?.API?.coql === "function";
}

export async function probeCrmConnection(): Promise<boolean> {
  await whenZohoReady();
  if (connectionAvailable()) return true;
  if (window.self === window.top) return false;
  const invoke = window.ZOHO?.CRM?.CONNECTION?.invoke;
  if (typeof invoke !== "function") return false;
  try {
    await invoke(CONNECTION_NAME, {
      url: `${CRM_API_ROOT}/crm/${CRM_VERSION}/coql`,
      method: "POST",
      parameters: { select_query: "SELECT id FROM Deals ORDER BY id ASC LIMIT 1" },
      param_type: 2,
    });
    parentReady = true;
    return true;
  } catch (error) {
    if (/Parentwindow reference not found/i.test(describeError(error))) return false;
    parentReady = true;
    return true;
  }
}

function userFromRow(
  userId: string,
  row: {
    id?: string;
    full_name?: string;
    email?: string;
    role?: { name?: string };
    profile?: { name?: string };
  } | undefined,
) {
  if (!row) return null;
  return {
    id: String(row.id ?? userId),
    fullName: String(row.full_name ?? ""),
    email: String(row.email ?? ""),
    role: row.role?.name,
    profile: row.profile?.name,
  };
}

export async function fetchCrmUser(userId: string): Promise<{
  id: string;
  fullName: string;
  email: string;
  role?: string;
  profile?: string;
} | null> {
  await whenZohoReady();
  if (!userId) return null;
  if (!connectionAvailable()) {
    if (!crmProxyEnabled()) return null;
    try {
      const response = await fetch(`${CRM_PROXY}/users/${encodeURIComponent(userId)}`);
      if (!response.ok) return null;
      const payload = (await response.json()) as {
        users?: Array<{ id?: string; full_name?: string; email?: string; role?: { name?: string }; profile?: { name?: string } }>;
        data?: Array<{ id?: string; full_name?: string; email?: string; role?: { name?: string }; profile?: { name?: string } }>;
      };
      return userFromRow(userId, payload.users?.[0] ?? payload.data?.[0]);
    } catch {
      return null;
    }
  }
  try {
    const request: ZohoConnectionRequest = {
      url: `${CRM_API_ROOT}/crm/${CRM_VERSION}/users/${encodeURIComponent(userId)}`,
      method: "GET",
      param_type: 1,
    };
    const raw = await window.ZOHO!.CRM.CONNECTION.invoke(CONNECTION_NAME, request);
    const payload = parseConnectionResponse(raw) as {
      users?: Array<{ id?: string; full_name?: string; email?: string; role?: { name?: string }; profile?: { name?: string } }>;
      data?: Array<{ id?: string; full_name?: string; email?: string; role?: { name?: string }; profile?: { name?: string } }>;
    };
    return userFromRow(userId, payload.users?.[0] ?? payload.data?.[0]);
  } catch {
    return null;
  }
}

function hostFromContext(): string | null {
  const sources = [window.location.href, document.referrer];
  for (const source of sources) {
    for (const host of Object.keys(DC_API)) {
      if (source.includes(host)) return host;
    }
  }
  return null;
}

export function crmApiBase(): string {
  const host = hostFromContext();
  return (host && DC_API[host]) || "https://www.zohoapis.com";
}

export function crmWebBase(): string {
  const host = hostFromContext();
  return (host && DC_CRM[host]) || "https://crm.zoho.com";
}

export function dealCanvasUrl(dealId: string): string {
  return `${crmWebBase()}/crm/org${ORG_ID}/tab/Potentials/${dealId}/canvas/${CANVAS_ID}`;
}

export function crmProxyEnabled(): boolean {
  return CRM_PROXY.length > 0;
}

async function coqlViaProxy(selectQuery: string): Promise<CoqlPayload> {
  const response = await fetch(`${CRM_PROXY}/coql`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ select_query: selectQuery }),
  });
  const payload = (await response.json().catch(() => ({}))) as CoqlPayload & { message?: string };
  if (!response.ok && !Array.isArray(payload.data)) {
    throw new Error(payload.message || `CRM proxy returned ${response.status}`);
  }
  return payload;
}

type CoqlMode = "connection" | "sdk";
let coqlMode: CoqlMode = "connection";

function toQueryResult(payload: CoqlPayload): { status: number; body: CoqlPayload } {
  if (!Array.isArray(payload.data) || payload.data.length === 0) return { status: 204, body: payload };
  return { status: 200, body: payload };
}

async function coqlViaConnection(selectQuery: string, paramType: 2 | null, version: string): Promise<CoqlPayload> {
  const request: ZohoConnectionRequest = {
    url: `${CRM_API_ROOT}/crm/${version}/coql`,
    method: "POST",
    parameters: { select_query: selectQuery },
  };
  if (paramType !== null) request.param_type = paramType;
  const raw = await window.ZOHO!.CRM.CONNECTION.invoke(CONNECTION_NAME, request);
  return parseConnectionResponse(raw);
}

async function coqlViaSdk(selectQuery: string): Promise<CoqlPayload> {
  const coqlApi = window.ZOHO?.CRM?.API?.coql;
  if (typeof coqlApi !== "function") throw new Error("ZOHO.CRM.API.coql is not available in this widget");
  return parseConnectionResponse(await coqlApi({ select_query: selectQuery }));
}

async function attempt(work: () => Promise<CoqlPayload>): Promise<{ ok: true; payload: CoqlPayload } | { ok: false; error: string }> {
  try {
    return { ok: true, payload: await work() };
  } catch (error) {
    const message = describeError(error);
    if (/NO_DATA|no records|204/i.test(message)) return { ok: true, payload: { data: [] } };
    return { ok: false, error: message || "COQL response had no data array" };
  }
}

export async function coql(selectQuery: string, version = CRM_VERSION): Promise<{ status: number; body: unknown }> {
  await whenZohoReady();
  if (!connectionAvailable()) {
    if (!crmProxyEnabled()) {
      throw new Error("Zoho connection zdbconnection is unavailable. Open CRM Dashboard from a CRM web tab.");
    }
    return toQueryResult(await coqlViaProxy(selectQuery));
  }

  const viaConnection = async (): Promise<{ ok: true; payload: CoqlPayload } | { ok: false; error: string }> => {
    let lastError = "COQL response had no data array";
    for (const paramType of [2, null] as const) {
      const result = await attempt(() => coqlViaConnection(selectQuery, paramType, version));
      if (result.ok || /limit exceeded/i.test(result.error)) return result;
      lastError = result.error;
    }
    return { ok: false, error: lastError };
  };

  const viaSdk = () => attempt(() => coqlViaSdk(selectQuery));
  const order: CoqlMode[] = coqlMode === "sdk" ? ["sdk", "connection"] : ["connection", "sdk"];
  let lastError = "COQL response had no data array";

  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      (async () => {
        for (const mode of order) {
          const attemptResult = mode === "sdk" ? await viaSdk() : await viaConnection();
          if (attemptResult.ok) {
            coqlMode = mode;
            return toQueryResult(attemptResult.payload);
          }
          lastError = attemptResult.error;
          if (/limit exceeded/i.test(lastError)) break;
        }
        throw new Error(lastError);
      })(),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Zoho COQL timed out")), 60_000);
      }),
    ]);
    return result;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

