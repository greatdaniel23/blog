// Published replacements for article URLs that have been shared or indexed.
const ARTICLE_ALIASES: Record<string, string> = {
	'/blog/cara-membuat-website-hotel-booking-langsung-en': '/blog/how-to-create-a-hotel-website-for-direct-booking-bali-en',
	'/blog/memilih-digital-agency-di-bali-untuk-hotel-dan-villa-panduan-strategis-2026-en': '/blog/choosing-a-digital-agency-in-bali-for-hotels-and-villas-2026-en',
	'/blog/cara-meningkatkan-direct-booking-untuk-villa-bali-strategi-praktis-memaksimalkan-pendapatan-en': '/blog/how-to-increase-direct-booking-for-bali-villas-en',
	'/blog/digital-marketing-villa-bali-panduan-langkah-demi-langkah-en': '/blog/digital-marketing-for-bali-villas-step-by-step-guide-en',
	'/blog/data-dulu-baru-ads-en': '/blog/data-first-then-ads-lombok-case-study-en',
	'/blog/panduan-strategi-seo-untuk-website-hotel-villa-di-bali-tahun-2026-en': '/blog/seo-strategy-guide-for-hotel-villa-websites-bali-2026-en',
	'/blog/cara-meningkatkan-repeat-guest-hotel-villa-bali-en': '/blog/how-to-increase-repeat-guests-hotels-villas-bali-en',
	'/blog/revpar-adr-occupancy-3-angka-yang-menentukan-revenue-hotel-anda-en': '/blog/revpar-adr-occupancy-3-numbers-that-determine-your-hotel-revenue-en',
	'/blog/roas-iklan-hotel-berapa-yang-sehat-dan-cara-mengukurnya-en': '/blog/hotel-ads-roas-healthy-benchmark-and-how-to-measure-en',
	'/blog/dashboard-analytics-all-in-one-untuk-klien-digital-marketing-bali-en': '/blog/all-in-one-analytics-dashboard-for-digital-marketing-bali-en',
	'/blog/review-online-hotel-cara-kelola-bali-en': '/blog/how-to-manage-online-hotel-reviews-in-bali-en',
	'/blog/rate-parity-adalah-pengaruhnya-ke-strategi-channel-hotel-en': '/blog/what-is-rate-parity-impact-on-hotel-channel-strategy-en',
	'/blog/jasa-digital-marketing-bali-untuk-hotel-villa-cara-memilih-partner-en': '/blog/digital-marketing-services-bali-for-hotels-villas-how-to-choose-en',
	'/blog/cara-meningkatkan-direct-booking-dari-website-sampai-tracking-en': '/blog/how-to-increase-direct-bookings-from-website-to-tracking-en',
	'/blog/seo-untuk-hotel-villa-bali-en': '/blog/seo-for-bali-hotels-and-villas-en',
	'/blog/booking-engine-adalah-en': '/blog/what-is-a-booking-engine-guide-for-bali-hotels-and-villas-en',
	'/blog/google-tag-manager-adalah-en': '/blog/google-tag-manager-for-hotels-booking-tracking-guide-en',
	'/blog/cara-tracking-konversi-booking-villa-bali-en': '/blog/how-to-track-bali-villa-booking-conversions-ga4-gtm-guide-en',
	'/blog/revolusi-reservasi-hotel-ai-agent-booking-engine-en': '/blog/hotel-reservation-revolution-ai-agent-booking-engine-en',
	'/blog/esensi-digital-marketing-dan-strategi-distribusi-informasi-en': '/blog/the-essence-of-digital-marketing-and-information-distribution-strategy-en',
	'/blog/era-baru-google-ads-mengapa-alpha-digital-agency-memilih-integrasi-llm-anthropic-di-2026-en': '/blog/new-era-of-google-ads-ai-hotel-villa-advertising-2026-en',
	'/blog/google-analytics-4-adalah-en': '/blog/what-is-google-analytics-4-ga4-guide-for-hotels-en',
	'/blog/ai-untuk-bisnis-hotel-en': '/blog/ai-for-hotel-business-real-applications-en',
	'/blog/chatbot-untuk-hotel-en': '/blog/hotel-chatbots-ai-booking-assistant-en',
	'/blog/google-ads-untuk-hotel-en': '/blog/google-ads-for-hotels-campaign-guide-en',
	'/blog/cara-meningkatkan-repeat-guest-bali-en': '/blog/how-to-increase-repeat-guests-bali-strategic-guide-en',
	'/blog/cara-increase-repeat-guest-bali': '/blog/cara-meningkatkan-repeat-guest-bali',
	'/blog/cara-increase-repeat-guest-bali-en': '/blog/how-to-increase-repeat-guests-bali-strategic-guide-en',
	'/blog/digital-agency-bali-hotel-vill': '/blog/digital-agency-bali-hotel-villa',
	'/blog/digital-agency-bali-hotel-vill-en': '/blog/digital-agency-bali-hotel-villa-en',
	'/blog/panduan-komprehensif-cara-dapat-tamu-hotel-tanpa-ota-en': '/blog/guide-how-to-get-hotel-guests-without-otas-bali-en',
	'/blog/panduan-google-ads-hotel': '/blog/google-ads-untuk-hotel',
	'/blog/panduan-google-ads-hotel-en': '/blog/google-ads-for-hotels-campaign-guide-en',
	'/blog/pentingnya-google-analytics-google-tag-manager-hotel': '/blog/cara-tracking-konversi-booking-villa-bali',
	'/blog/pentingnya-google-analytics-google-tag-manager-hotel-en': '/blog/how-to-track-bali-villa-booking-conversions-ga4-gtm-guide-en',
	'/blog/booking-engine-hotel-fungsi-cara-kerja-dan-pengaruhnya-ke-direct-booking-en': '/blog/hotel-booking-engine-guide-direct-bookings-en',
	'/blog/local-pack-google-cara-masuk-3-besar-en': '/blog/google-local-pack-rank-top-3-hotels-en',
};

export function legacyArticleTarget(pathname: string, locale?: 'id' | 'en'): string | undefined {
	const path = pathname.replace(/\/+$/, '');
	const englishPrefix = path.startsWith('/en/blog/');
	const articlePath = englishPrefix ? path.slice(3) : path;
	if (!articlePath.startsWith('/blog/')) return;
	if (!articlePath.endsWith('-en') && (englishPrefix || (locale === 'en' && ARTICLE_ALIASES[articlePath]))) {
		return ARTICLE_ALIASES[articlePath + '-en'];
	}
	return ARTICLE_ALIASES[articlePath];
}

// English articles live under /blog/. Resolve a former /en/blog/<slug> only
// when there is a published English article, using the same pairs as hreflang.
export async function publishedEnglishArticle(db: Env['DB'], slug: string): Promise<string | undefined> {
	if (!slug.endsWith('-en')) {
		try {
			const translation = await db.prepare(`
				SELECT CASE WHEN p.language = 'en' THEN p.slug ELSE en.slug END AS slug
				FROM posts p
				LEFT JOIN content_work_items w ON w.id_post_id = p.id
				LEFT JOIN posts en ON en.id = w.en_post_id AND en.is_published = 1
				WHERE p.slug = ? AND p.is_published = 1 AND (p.language = 'en' OR en.id IS NOT NULL)
				LIMIT 1
			`).bind(slug).first<{ slug: string }>();
			if (translation) return '/blog/' + encodeURIComponent(translation.slug);
		} catch (error) {
			// Older databases predate the language column and translation pairs.
			if (!/no such (table|column)/i.test(String(error))) throw error;
		}
	}

	const englishSlug = slug.endsWith('-en') ? slug : slug + '-en';
	const post = await db.prepare('SELECT slug FROM posts WHERE slug = ? AND is_published = 1')
		.bind(englishSlug).first<{ slug: string }>();
	if (post) return '/blog/' + encodeURIComponent(post.slug);
}
