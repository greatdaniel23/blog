import { legacyArticleTarget } from './blog-redirects';

function articleHref(value: string, locale: 'id' | 'en'): string {
  const internal = /^(https?:\/\/(?:www\.)?alphadigitalagency\.id)?(\/(?:en\/)?blog\/[^?#]*)([?#][\s\S]*)?$/i.exec(value);
  if (internal) {
    const target = legacyArticleTarget(internal[2], locale);
    if (target) return (internal[1] ?? '') + target + (internal[3] ?? '');
  }
  return value.replace(/^(https?:\/\/wa\.me\/)6289536870777(?=[?#]|$)/i, (_match: string, prefix: string) => prefix + '62895368707977');
}

/** Update anchor destinations while preserving code examples, query bytes and fragments. */
export function normalizeArticleHrefs(html: string, locale: 'id' | 'en'): string {
  return html.replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>|<a\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) => {
    if (!/^<a\b/i.test(tag)) return tag;
    return tag.replace(/(\s+)([^\s"'<>/=]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g, (attribute, space, name, equals, double, single, bare) => {
      if (name.toLowerCase() !== 'href') return attribute;
      const value = double ?? single ?? bare;
      const corrected = articleHref(value, locale);
      if (corrected === value) return attribute;
      const quote = double !== undefined ? '"' : single !== undefined ? "'" : '';
      return space + name + equals + quote + corrected + quote;
    });
  });
}
