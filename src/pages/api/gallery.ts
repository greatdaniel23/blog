import type { APIRoute } from 'astro';

// Uploads go through the authenticated /api/pembantu/gallery/upload route.
export const POST: APIRoute = () => new Response(null, {
    status: 405,
    headers: { Allow: 'GET, HEAD' },
});

// GET: List all images in gallery
export const GET: APIRoute = async ({ locals }) => {
    const { env } = locals.runtime;

    if (!env || !env.DB) {
        return new Response(JSON.stringify({ error: 'DB binding missing' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        });
    }

    try {
        const { results } = await env.DB.prepare(
            "SELECT * FROM gallery WHERE is_published = 1 ORDER BY display_order ASC"
        ).all();

        return new Response(JSON.stringify({ images: results }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        console.error('Fetch error:', error);
        return new Response(JSON.stringify({ error: 'Failed to fetch images' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        });
    }
};
