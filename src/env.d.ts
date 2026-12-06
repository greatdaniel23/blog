/// <reference path="../.astro/types.d.ts" />

type Runtime = import("@astrojs/cloudflare").Runtime<Env>;

declare namespace App {
    interface Locals extends Runtime {
        locale?: import('./i18n/utils').Locale;
        user?: {
            id: number;
            email: string;
            name: string;
            role: string;
        };
    }
}

interface Env {
    DB: import("@cloudflare/workers-types").D1Database;
    IMAGES: import("@cloudflare/workers-types").R2Bucket;
    AI: import("@cloudflare/workers-types").Ai;
    VECTORIZE: import("@cloudflare/workers-types").VectorizeIndex;
    AI_AGENT_UPSTREAM: string;
    BOOKING_UPSTREAM: string;
    KG_QUERY_TOKEN?: string;
    KG_SYNC_TOKEN?: string;
}
