import type { R2ObjectBody } from "@cloudflare/workers-types";

// Workers' native Response consumes an R2 stream directly and implements Astro's Fetch response.
declare const Response: new (body: R2ObjectBody["body"], init?: ResponseInit) => Response;
declare const Headers: typeof import("@cloudflare/workers-types").Headers;

export function imageResponse(object: R2ObjectBody, headers?: HeadersInit): Response {
    if (!headers) {
        const metadata = new Headers();
        object.writeHttpMetadata(metadata);
        metadata.set("etag", object.httpEtag);
        headers = Array.from(metadata.entries());
    }

    return new Response(object.body, { headers });
}
