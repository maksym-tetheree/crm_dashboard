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
    // Keep the origin Zoho already put on the URL. Replacing it reloads the
    // iframe and the CRM parent then ignores REGISTER.
    var origin = declared || parentOrigin || zohoOrigin(context.referrer || "") || "https://crm.zoho.com";
    var frame = zohoOrigin(url.searchParams.get("frameorigin") || "") || origin;
    if (sdkServiceOrigin(href) === origin && zohoOrigin(url.searchParams.get("frameorigin") || "") === frame && href.indexOf("#") === -1) return href;
    url.searchParams.set("serviceOrigin", origin);
    url.searchParams.set("frameorigin", frame);
    url.hash = "";
    return url.toString();
  }

  function describeParentMessage(data) {
    var payload = data;
    if (typeof data === "string") {
      try {
        payload = JSON.parse(data);
      } catch (error) {
        return "string:" + data.slice(0, 140);
      }
    }
    if (!payload || typeof payload !== "object") return typeof data;
    var name = payload.eventName || payload.event || payload.action || "";
    var type = payload.type || "";
    var keys = [];
    try {
      keys = Object.keys(payload).slice(0, 8);
    } catch (error) {}
    return String(type) + "/" + String(name) + "[" + keys.join(",") + "]";
  }

  function acceptsParentContext(data) {
    var payload = data;
    if (typeof data === "string") {
      if (/SET_CONTEXT|PageLoad|__APP_INIT__/.test(data)) return true;
      try {
        payload = JSON.parse(data);
      } catch (error) {
        return false;
      }
    }
    if (!payload || typeof payload !== "object") return false;
    var name = String(payload.eventName || payload.event || payload.action || "");
    return name === "SET_CONTEXT" || name === "PageLoad" || name === "__APP_INIT__";
  }

  function watchParent(win) {
    if (win.__zohoParentWatch) return;
    win.__zohoParentWatch = true;
    win.__zohoParentMessages = 0;
    win.__zohoParentReady = false;
    win.__zohoParentLast = "";
    win.addEventListener("message", function (event) {
      var fromParent = false;
      try {
        fromParent = event.source === win.parent;
      } catch (error) {}
      var fromZoho = false;
      try {
        var host = new URL(event.origin).hostname;
        fromZoho = /(^|\.)zoho\.(com|eu|in|jp|ca|sa)$/.test(host) || host.endsWith(".zoho.com.au");
      } catch (error) {}
      if (!fromParent && !fromZoho) return;
      if (fromParent) win.__zohoParentMessages += 1;
      win.__zohoParentLast = (fromParent ? "parent " : "frame ") + describeParentMessage(event.data);
      if (acceptsParentContext(event.data)) win.__zohoParentReady = true;
    });
  }

  function install(win) {
    var framed = false;
    try {
      framed = win.parent !== win;
    } catch (error) {
      framed = true;
    }
    if (!framed) return;
    watchParent(win);
    if (!win.history || typeof win.history.replaceState !== "function") return;
    var next = sanitizeZohoFrameHref(win.location.href, {
      framed: true,
      ancestorOrigins: win.location.ancestorOrigins,
      referrer: win.document.referrer,
    });
    if (!next || next === win.location.href) return;
    // replaceState keeps this document. location.replace reloads the iframe and
    // Zoho drops the widget parent reference.
    win.history.replaceState(null, "", next);
  }

  return {
    zohoOrigin: zohoOrigin,
    sdkServiceOrigin: sdkServiceOrigin,
    sanitizeZohoFrameHref: sanitizeZohoFrameHref,
    describeParentMessage: describeParentMessage,
    acceptsParentContext: acceptsParentContext,
    install: install,
  };
});
