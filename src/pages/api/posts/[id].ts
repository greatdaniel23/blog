import { warehouseConflict } from '@/lib/warehouse-publication';
import type { APIRoute } from 'astro';
import { requireMcpToken } from '@/lib/mcp-auth';
import { blogAuthorName } from '@/lib/blog-author';

export const prerender = false;

// Public callers read released articles. The editorial integration can also retrieve drafts.
export const GET: APIRoute = async ({ params, request, locals }) => {
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', 'Vary': 'Authorization' };
    try {
        const env = locals.runtime.env;
        const canReadDraft = request.headers.has('Authorization') && requireMcpToken(request, env) === null;
        const post = await env.DB.prepare(
            'SELECT * FROM posts WHERE id = ? AND (is_published = 1 OR ? = 1)'
        ).bind(params.id, canReadDraft ? 1 : 0).first();

        return post
            ? Response.json({ post }, { headers })
            : Response.json({ error: 'Post not found' }, { status: 404, headers });
    } catch {
        return Response.json({ error: 'Failed to fetch post' }, { status: 500, headers });
    }
};

// PUT /api/posts/[id] - Update post (BEARER-GATED, MCP surface)
export const PUT: APIRoute = async ({ params, request, locals }) => {
    const authFail = requireMcpToken(request, locals.runtime.env);
    if (authFail) return authFail;

    try {
        const db = locals.runtime.env.DB;
        const { id } = params;
        const body = await request.json();

        const { title, slug, description, content, hero_image, author, is_published, pub_date } = body;

        if (!title || !slug || !content || !hero_image || typeof hero_image !== 'string' || !hero_image.trim()) {
            return new Response(JSON.stringify({ error: 'Missing or invalid required fields: title, slug, content, and hero_image are required.' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        // pub_date is authorable and NON-DESTRUCTIVE:
        //  - value supplied  → set it (correct/backdate the publish date)
        //  - omitted/blank   → COALESCE(?, pub_date) keeps the EXISTING value,
        //                      never silently resetting it to now.
        // updated_at always moves.
        const hasPubDate = pub_date !== undefined && pub_date !== null && pub_date !== '';
        const byline = author == null ? null : blogAuthorName(null, author);

        await db.prepare(`
      UPDATE posts
      SET title = ?, slug = ?, description = ?, content = ?,
          hero_image = ?, author = COALESCE(?, author),
          author_id = CASE WHEN ? IS NULL THEN author_id ELSE (SELECT MIN(id) FROM authors WHERE name=? COLLATE NOCASE) END,
          is_published = ?,
          pub_date = COALESCE(?, pub_date), updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).bind(title, slug, description, content, hero_image, byline, byline, byline, is_published ? 1 : 0, hasPubDate ? pub_date : null, id).run();

        return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        const conflict = warehouseConflict(error);
        if (conflict) return conflict;
        return new Response(JSON.stringify({ error: 'Failed to update post' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        });
    }
};

// DELETE /api/posts/[id] - Delete post (BEARER-GATED, MCP surface)
export const DELETE: APIRoute = async ({ params, request, locals }) => {
    const authFail = requireMcpToken(request, locals.runtime.env);
    if (authFail) return authFail;

    try {
        const db = locals.runtime.env.DB;
        const { id } = params;

        await db.prepare(`DELETE FROM posts WHERE id = ?`).bind(id).run();

        return new Response(JSON.stringify({ success: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' }
        });
    } catch (error) {
        return new Response(JSON.stringify({ error: 'Failed to delete post' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' }
        });
    }
};
