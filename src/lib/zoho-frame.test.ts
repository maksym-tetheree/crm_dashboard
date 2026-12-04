import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const frameSource = readFileSync(path.resolve(import.meta.dirname, "../../public/zoho-frame.js"), "utf8");
const frameSandbox = { module: { exports: {} as Record<string, unknown> }, URL, decodeURIComponent, JSON, Object };
vm.runInNewContext(frameSource, frameSandbox);
const { sanitizeZohoFrameHref, sdkServiceOrigin, describeParentMessage, acceptsParentContext } = frameSandbox.module.exports as {
  sanitizeZohoFrameHref: (
    href: string,
    context: { framed: boolean; ancestorOrigins?: string[]; referrer?: string },
  ) => string;
  sdkServiceOrigin: (href: string) => string;
  describeParentMessage: (data: unknown) => string;
  acceptsParentContext: (data: unknown) => boolean;
};

const page = "https://crm-dashboard-dev.apps.condata.com/app/widget.html";

test("an unencoded serviceOrigin is kept when the SDK can already read it", () => {
  const href = `${page}?serviceOrigin=https://crm.zoho.com&frameorigin=https://crm.zoho.com&user_id=55406540000001110001`;
  assert.equal(sdkServiceOrigin(href), "https://crm.zoho.com");
  assert.equal(sanitizeZohoFrameHref(href, { framed: true }), href);
});

test("an unencoded serviceOrigin is rewritten so the SDK sees the CRM origin", () => {
  const href = `${page}?user_id=55406540000001110001&serviceOrigin=https://crm.zoho.com`;
  const next = sanitizeZohoFrameHref(href, { framed: true });
  assert.equal(sdkServiceOrigin(next), "https://crm.zoho.com");
  assert.equal(new URL(next).searchParams.get("frameorigin"), "https://crm.zoho.com");
  assert.equal(new URL(next).searchParams.get("user_id"), "55406540000001110001");
  assert.equal(sanitizeZohoFrameHref(next, { framed: true }), next);
});

test("a hash glued onto serviceOrigin is removed before the SDK reads it", () => {
  const href = `${page}?serviceOrigin=https%3A%2F%2Fcrm.zoho.com#/dashboard`;
  assert.equal(sdkServiceOrigin(href), "https://crm.zoho.com#/dashboard");
  const next = sanitizeZohoFrameHref(href, { framed: true });
  assert.equal(sdkServiceOrigin(next), "https://crm.zoho.com");
  assert.equal(new URL(next).hash, "");
});

test("a Zoho-provided serviceOrigin is kept when the parent origin differs", () => {
  const href = `${page}?serviceOrigin=${encodeURIComponent("https://crm.zoho.com")}&frameorigin=${encodeURIComponent("https://crm.zoho.com")}`;
  assert.equal(sanitizeZohoFrameHref(href, { framed: true, ancestorOrigins: ["https://crm.zoho.eu"] }), href);
});

test("a repaired url does not add an extra query parameter", () => {
  const href = `${page}?serviceOrigin=https://crm.zoho.com#/dashboard`;
  const next = sanitizeZohoFrameHref(href, { framed: true });
  assert.equal(new URL(next).searchParams.get("zsdk"), null);
  assert.equal(sdkServiceOrigin(next), "https://crm.zoho.com");
});

test("a matching parent origin is left in place", () => {
  const href = `${page}?serviceOrigin=${encodeURIComponent("https://crm.zoho.com")}&frameorigin=${encodeURIComponent("https://crm.zoho.com")}`;
  assert.equal(sanitizeZohoFrameHref(href, { framed: true, ancestorOrigins: ["https://crm.zoho.com"] }), href);
});

test("a framed page without serviceOrigin uses the parent Zoho origin", () => {
  const next = sanitizeZohoFrameHref(page, {
    framed: true,
    ancestorOrigins: ["https://crm.zoho.eu"],
    referrer: "https://crm.zoho.com/crm/org1/tab",
  });
  assert.equal(sdkServiceOrigin(next), "https://crm.zoho.eu");
  assert.equal(new URL(next).searchParams.get("frameorigin"), "https://crm.zoho.eu");
});

test("a plain SET_CONTEXT string is still the widget handshake", () => {
  assert.equal(acceptsParentContext("SET_CONTEXT"), true);
  assert.equal(describeParentMessage("SET_CONTEXT"), "string:SET_CONTEXT");
});

test("a framework event is described without dropping its name", () => {
  const message = { type: "FRAMEWORK.EVENT", eventName: "SET_CONTEXT", data: { uniqueID: "1" } };
  assert.equal(acceptsParentContext(message), true);
  assert.equal(describeParentMessage(message), "FRAMEWORK.EVENT/SET_CONTEXT[type,eventName,data]");
});

test("a top-level page is left unchanged", () => {
  const href = `${page}?serviceOrigin=https://crm.zoho.com`;
  assert.equal(sanitizeZohoFrameHref(href, { framed: false }), href);
});

test("the widget source does not contain Zoho client secrets", () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist" || name === "release" || name === ".git") continue;
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(html|js|css|ts|tsx|json|yml|md)$/.test(name) && !name.endsWith(".test.ts")) files.push(full);
    }
  };
  for (const dir of ["src", "public", ".github"]) {
    const full = path.join(root, dir);
    if (statSync(full, { throwIfNoEntry: false })?.isDirectory()) walk(full);
  }
  files.push(path.join(root, "index.html"), path.join(root, "plugin-manifest.json"));
  const forbidden = ["client_secret", "refresh_token", "ZOHO_CLIENT_SECRET", "ZOHO_REFRESH_TOKEN"];
  const hits: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const word of forbidden) {
      if (text.includes(word)) hits.push(`${path.relative(root, file)}:${word}`);
    }
  }
  assert.deepEqual(hits, []);
});
