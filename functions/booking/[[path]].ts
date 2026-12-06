import type * as Workers from "@cloudflare/workers-types";

// These globals are provided by the Cloudflare Pages runtime.
declare const fetch: typeof Workers.fetch;
declare const Response: typeof Workers.Response;

// functions/booking/[[path]].ts
// Same-origin proxy for the booking frontend.
// Replaces the pages.dev URL exposed in /ai-agent/demo/.
// All /booking/* requests are forwarded to the upstream booking-frontend Pages project.
export const onRequest: Workers.PagesFunction<Pick<Env, "BOOKING_UPSTREAM">, "path"> = async ({ request, params, env }) => {
  const upstream = env.BOOKING_UPSTREAM;
  if (!upstream) {
    return new Response(JSON.stringify({ error: "booking upstream not configured" }), {
      status: 503, headers: { "content-type": "application/json" }
    });
  }
  // params.path is the catch-all segment(s) after /booking/
  const path = Array.isArray(params.path) ? params.path.join("/") : params.path ?? "";
  const upstreamPath = "/" + path;
  const upstreamUrl = upstream.replace(/\/+$/, "") + upstreamPath;

  // Forward query string if any
  const reqUrl = new URL(request.url);
  const targetUrl = upstreamUrl + (reqUrl.search || "");

  const res = await fetch(targetUrl, {
    method: request.method,
    headers: request.headers,
    body: ["GET", "HEAD"].includes(request.method) ? undefined : request.body,
    redirect: "follow",
  });

  return new Response(res.body, {
    status: res.status,
    headers: res.headers,
  });
};
