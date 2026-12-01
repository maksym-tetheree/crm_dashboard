(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof window !== "undefined" && window.document) api.install(window);
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function zohoOrigin(value) {
    try {
      var url = new URL(value);
      var host = url.hostname;
      if (/(^|\.)zoho\.(com|eu|in|jp|ca|sa)$/.test(host) || host.endsWith(".zoho.com.au")) return url.origin;
    } catch (error) {}
    return "";
  }

  // Zoho SDK 1.2 reads location.href from "?" through the end, including any hash.
  function sdkServiceOrigin(href) {
    var queryAt = href.indexOf("?");
    if (queryAt === -1) return "";
    var parts = href.slice(queryAt + 1).split("&");
    var value = "";
    for (var i = 0; i < parts.length; i++) {
      var bits = parts[i].split("=");
      if (bits[0] === "serviceOrigin") value = bits[1] || "";
    }
    try {
      return decodeURIComponent(value);
    } catch (error) {
      return value;
    }
  }

  function firstZohoOrigin(list) {
    if (!list) return "";
    for (var i = 0; i < list.length; i++) {
      var origin = zohoOrigin(list[i]);
      if (origin) return origin;
    }
    return "";
  }

  function sanitizeZohoFrameHref(href, context) {
    if (!context || !context.framed) return href;
    var url;
    try {
      url = new URL(href);
    } catch (error) {
      return href;
    }
    var declared = zohoOrigin(url.searchParams.get("serviceOrigin") || "");
    var parentOrigin = firstZohoOrigin(context.ancestorOrigins);
    // postMessage only reaches the parent when serviceOrigin is that parent's origin.
    var origin = parentOrigin || declared || zohoOrigin(context.referrer || "") || "https://crm.zoho.com";
    var frame = parentOrigin || zohoOrigin(url.searchParams.get("frameorigin") || "") || origin;
    if (sdkServiceOrigin(href) === origin && zohoOrigin(url.searchParams.get("frameorigin") || "") === frame) return href;
    url.searchParams.set("serviceOrigin", origin);
    url.searchParams.set("frameorigin", frame);
    // Keep serviceOrigin off the end so a hash cannot stick to it.
    url.searchParams.set("zsdk", "1");
    url.hash = "";
    return url.toString();
  }

  function install(win) {
    var framed = false;
    try {
      framed = win.parent !== win;
    } catch (error) {
      framed = true;
    }
    if (!framed) return;
    var next = sanitizeZohoFrameHref(win.location.href, {
      framed: true,
      ancestorOrigins: win.location.ancestorOrigins,
      referrer: win.document.referrer,
    });
    if (!next || next === win.location.href) return;
    win.location.replace(next);
  }

  return {
    zohoOrigin: zohoOrigin,
    sdkServiceOrigin: sdkServiceOrigin,
    sanitizeZohoFrameHref: sanitizeZohoFrameHref,
    install: install,
  };
});
