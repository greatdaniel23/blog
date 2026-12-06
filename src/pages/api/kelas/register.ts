import type { APIRoute } from 'astro';

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
    try {
        const db = (locals as any)?.runtime?.env?.DB;
        if (!db) {
            return new Response(JSON.stringify({ error: 'Database service unavailable' }), {
                status: 503,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const body = await request.json().catch(() => null);
        if (!body) {
            return new Response(JSON.stringify({ error: 'Invalid JSON payload' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const name = String(body.name || '').trim();
        const rawPhone = String(body.whatsapp || body.phone || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const profession = String(body.profession || '').trim();
        const learningGoal = String(body.learning_goal || '').trim();
        const schedulePref = String(body.schedule_pref || '').trim();
        const notes = String(body.notes || '').trim();
        const courseSlug = String(body.course_slug || 'ai-fundamental').trim();

        if (!name || name.length < 2) {
            return new Response(JSON.stringify({ error: 'Nama lengkap wajib diisi (minimal 2 karakter).' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        // Normalize phone number (convert 08... to 628...)
        let cleanPhone = rawPhone.replace(/[^\d+]/g, '');
        if (cleanPhone.startsWith('0')) {
            cleanPhone = '62' + cleanPhone.slice(1);
        } else if (cleanPhone.startsWith('+')) {
            cleanPhone = cleanPhone.slice(1);
        }

        if (!cleanPhone || cleanPhone.length < 9) {
            return new Response(JSON.stringify({ error: 'Nomor WhatsApp tidak valid (minimal 9 digit).' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        if (!email || !email.includes('@') || !email.includes('.')) {
            return new Response(JSON.stringify({ error: 'Format email tidak valid.' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' },
            });
        }

        const res = await db.prepare(`
            INSERT INTO kelas_leads 
            (course_slug, name, whatsapp, email, profession, learning_goal, schedule_pref, notes, stage, source, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'new', 'website_form', datetime('now'), datetime('now'))
        `).bind(
            courseSlug,
            name,
            cleanPhone,
            email,
            profession || 'Umum',
            learningGoal || '-',
            schedulePref || 'Fleksibel',
            notes || ''
        ).run();

        const leadId = res.meta?.last_row_id;

        // WhatsApp direct prefilled link
        const waText = encodeURIComponent(
            `Halo Mas Daniel, saya baru saja mendaftar Kelas ${courseSlug === 'ai-fundamental' ? 'AI Fundamental' : courseSlug} di alphadigitalagency.id.\n\n` +
            `Nama: ${name}\nEmail: ${email}\nProfesi: ${profession || '-'}\nPreferensi: ${schedulePref || '-'}\n\nMau konfirmasi slot dan jadwal kelasnya. Terima kasih!`
        );
        const waUrl = `https://wa.me/628814802249?text=${waText}`;

        return new Response(JSON.stringify({
            success: true,
            lead_id: leadId,
            message: 'Pendaftaran berhasil diterima! Tim Alpha Digital akan segera menghubungi Anda.',
            wa_url: waUrl,
        }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
        });
    } catch (error: any) {
        return new Response(JSON.stringify({ error: error?.message || 'Gagal memproses pendaftaran' }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
        });
    }
};
