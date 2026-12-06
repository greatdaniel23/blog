import type { APIRoute } from 'astro';
import content from '../../public/robots.txt?raw';

// Serve robots.txt dynamically to bypass Cloudflare Pages'
// auto-generated robots.txt with Content-Signal headers (which Lighthouse
// flags as invalid). Standard robots.txt syntax only.
export const prerender = false;

export const GET: APIRoute = () => {

	return new Response(content, {
		status: 200,
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'public, max-age=3600, s-maxage=86400',
		},
	});
};
