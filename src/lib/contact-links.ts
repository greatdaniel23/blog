/** Correct only the owner's legacy WhatsApp destination at render time.
 * Preserve article text, code examples, query bytes, fragments and other contacts.
 */
export function normalizeContactHrefs(html: string): string {
  return html.replace(/<(pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>|<a\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, (tag) => {
    if (!/^<a\b/i.test(tag)) return tag;
    return tag.replace(/(\s+)([^\s"'<>/=]+)(\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g, (attribute, space, name, equals, double, single, bare) => {
      if (name.toLowerCase() !== 'href') return attribute;
      const value = double ?? single ?? bare;
      const corrected = value.replace(/^(https?:\/\/wa\.me\/)6289536870777(?=[?#]|$)/i, (_match: string, prefix: string) => prefix + '62895368707977');
      if (corrected === value) return attribute;
      const quote = double !== undefined ? '"' : single !== undefined ? "'" : '';
      return space + name + equals + quote + corrected + quote;
    });
  });
}
