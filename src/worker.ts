import type { SSRManifest } from 'astro';
import { App } from 'astro/app';
import { handle } from '@astrojs/cloudflare/handler';

type IncomingRequest = Parameters<typeof handle>[2];
type WorkerRuntime = import('@astrojs/cloudflare').Runtime<Env>['runtime'];
declare const Request: typeof import('@cloudflare/workers-types').Request;

const CANONICAL_ORIGIN = 'https://alphadigitalagency.id';
const NOINDEX = 'noindex, nofollow';

// Legacy URL → English URL standard (Daniel decision 2026-08-05, KG-SEO v3 Phase A).
// Match only known legacy paths, ignoring trailing slashes. Leave subpaths
// such as /ai-agent/demo and /booking/* to their own routes.
const LEGACY_REDIRECTS: Record<string, string> = {
	// /layanan → /services (Daniel decision 2026-08-05: temporary target, GSC
	// manual update to follow; /services is the service hub index page).
	'/layanan': '/services',
	'/en/layanan': '/en/services',
	'/ai-agent': '/services/ai-agent',
	'/en/ai-agent': '/en/services/ai-agent',
	'/booking-engine': '/services/booking-engine',
	'/en/booking-engine': '/en/services/booking-engine',
	'/growth-data': '/services/seo-data',
	'/id/growth-data': '/services/seo-data',
	'/en/growth-data': '/en/services/seo-data',
	'/services/blog': '/blog',
	'/services/growth/blog': '/blog',
	'/id/blog/digital-agency-bali-hotel-villa': '/blog/digital-agency-bali-hotel-villa',
	'/llm.txt': '/llms.txt',
	'/sitemap-static.xml': '/sitemap.xml',
	'/page-sitemap.xml': '/sitemap.xml',
	'/PAGE-SITEMAP.XML': '/sitemap.xml',
};

function mustRedirectToCanonical(hostname: string): boolean {
	const host = hostname.toLowerCase();
	return (
		host === 'www.alphadigitalagency.id' ||
		host === 'blogtemplate.pages.dev' ||
		host.endsWith('.blogtemplate.pages.dev')
	);
}

/**
 * Preserve /en/* requests for Astro's dedicated English route files and set
 * X-Locale: en so middleware and shared components can select English copy.
 *
 * Architecture (ref src/i18n/utils.ts):
 *   worker.ts preserves /en/* and sets X-Locale: en header
 *   middleware.ts reads the header and sets locals.locale
 *   Pages/components read locals.locale and call t(locale, key)
 */
function markEnglishRequest(request: IncomingRequest): IncomingRequest {
	const localized: IncomingRequest = new Request(request);
	localized.headers.set('X-Locale', 'en');
	return localized;
}

export function createExports(manifest: SSRManifest) {
	const app = new App(manifest);

	return {
		default: {
			async fetch(request: IncomingRequest, env: WorkerRuntime['env'], context: WorkerRuntime['ctx']): Promise<Response> {
				const incoming = new URL(request.url);

				// Resolve the original locale and path before Astro handles the request.
				const pathForRedirect = incoming.pathname.replace(/\/+$/, '') || '/';
				const legacyTarget = LEGACY_REDIRECTS[pathForRedirect];
				if (legacyTarget) {
					return new Response(null, {
						status: 301,
						headers: {
							Location: legacyTarget + incoming.search,
							'Cache-Control': 'public, max-age=3600',
						},
					});
				}

				// Preserve /en/ so Astro matches the dedicated English route files.
				if (incoming.pathname === '/en' || incoming.pathname.startsWith('/en/')) {
					return handle(manifest, app, markEnglishRequest(request), env, context);
				}

				if (mustRedirectToCanonical(incoming.hostname)) {
					const canonical = new URL(incoming.pathname + incoming.search, CANONICAL_ORIGIN);
					return new Response(null, {
						status: 301,
						headers: {
							Location: canonical.toString(),
							'X-Robots-Tag': NOINDEX,
							'Cache-Control': 'public, max-age=3600',
						},
					});
				}

				return handle(manifest, app, request, env, context);
			},
		},
	};
}
