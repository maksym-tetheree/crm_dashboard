import { createServer } from "node:http";

const port = Number(process.env.PORT || 8787);
const clientId = process.env.ZOHO_CLIENT_ID || "";
const clientSecret = process.env.ZOHO_CLIENT_SECRET || "";
const refreshToken = process.env.ZOHO_REFRESH_TOKEN || "";
const accountsUrl = (process.env.ZOHO_ACCOUNTS_URL || "https://accounts.zoho.com").replace(/\/$/, "");
const defaultApiUrl = (process.env.ZOHO_API_URL || "https://www.zohoapis.com").replace(/\/$/, "");
const refreshBeforeExpiryMs = 2 * 60 * 1000;
const allowedOrigins = new Set([
  "https://crm-dashboard-dev.apps.condata.com",
  "https://crm-dashboard.apps.condata.com",
  "https://crm.zoho.com",
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:5174",
  "http://localhost:5174",
]);

let accessToken = "";
let accessExpiresAt = 0;
let apiDomain = defaultApiUrl;

function corsHeaders(origin) {
  const allow = origin && allowedOrigins.has(origin) ? origin : "https://crm-dashboard-dev.apps.condata.com";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

async function bearer() {
  if (accessToken && Date.now() < accessExpiresAt - refreshBeforeExpiryMs) return accessToken;
  const response = await fetch(`${accountsUrl}/oauth/v2/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  });
  const body = await response.json();
  if (!body.access_token) {
    throw new Error(body.error || "Zoho did not return an access token");
  }
  accessToken = body.access_token;
  if (body.api_domain) apiDomain = String(body.api_domain).replace(/\/$/, "");
  const expiresIn = Number(body.expires_in) || 3600;
  accessExpiresAt = Date.now() + expiresIn * 1000;
  return accessToken;
}

async function zoho(path, options) {
  const token = await bearer();
  const response = await fetch(`${apiDomain}${path}`, {
    ...options,
    headers: {
      Authorization: `Zoho-oauthtoken ${token}`,
      ...(options.headers || {}),
    },
  });
  const text = await response.text();
  return { status: response.status, text };
}

function send(res, origin, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders(origin) });
  res.end(JSON.stringify(payload));
}

const server = createServer(async (req, res) => {
  const origin = req.headers.origin || "";
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(origin));
    res.end();
    return;
  }
  try {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    if (req.method === "GET" && url.pathname === "/health") {
      send(res, origin, 200, { ok: true });
      return;
    }
    if (req.method === "POST" && url.pathname === "/coql") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const selectQuery = String(body.select_query || "");
      const modules = [...selectQuery.matchAll(/\bfrom\s+([A-Za-z0-9_]+)/gi)].map((match) => match[1]);
      const allowed = new Set(["Deals", "Accounts", "Carriers", "Claim_Stage_History"]);
      if (!/^select\s/i.test(selectQuery) || selectQuery.includes(";") || modules.length === 0 || modules.some((name) => !allowed.has(name))) {
        send(res, origin, 400, { message: "Only a SELECT query is allowed" });
        return;
      }
      const result = await zoho("/crm/v5/coql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ select_query: selectQuery }),
      });
      res.writeHead(result.status, { "Content-Type": "application/json", ...corsHeaders(origin) });
      res.end(result.text);
      return;
    }
    const userMatch = url.pathname.match(/^\/users\/(\d+)$/);
    if (req.method === "GET" && userMatch) {
      const result = await zoho(`/crm/v5/users/${userMatch[1]}`, { method: "GET" });
      res.writeHead(result.status, { "Content-Type": "application/json", ...corsHeaders(origin) });
      res.end(result.text);
      return;
    }
    send(res, origin, 404, { message: "Not found" });
  } catch (error) {
    send(res, origin, 502, { message: error instanceof Error ? error.message : "CRM proxy failed" });
  }
});

if (!clientId || !clientSecret || !refreshToken) {
  console.error("Missing Zoho OAuth environment");
  process.exit(1);
}

server.listen(port, "127.0.0.1", () => {
  console.log(`crm proxy listening on ${port}`);
});
