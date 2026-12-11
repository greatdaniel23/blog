export function normalizeOutlineFaq(rows) {
  if (!Array.isArray(rows)) return [];
  const field = (value, alias) => [value, alias].find(text => typeof text === "string" && text.trim())?.trim() || "";
  return rows.map(row => ({
    question: field(row?.question, row?.q),
    answer: field(row?.answer, row?.a),
  }));
}

export function outlineWritingRules(keyword, rules, evidenceSources) {
  const minimum = rules.min_words || 1200;
  const sections = rules.required_sections || [];
  return [
    `Use the primary query naturally in the title: ${keyword}.`,
    `Write at least ${minimum} Indonesian words in content_markdown alone. Aim for ${minimum + 200} to ${minimum + 450}. Develop each outline section with practical decisions and clearly labelled illustrative scenarios.`,
    "Write Markdown paragraphs and headings starting with ## or ### on their own lines.",
    ...sections.map(section => `Include this heading verbatim on its own line: ## ${section}`),
    rules.require_faq !== false && 'Supply at least three useful FAQ entries. Each entry must have nonempty string fields "question" and "answer".',
    rules.forbidden_topics?.length && `Exclude these topics: ${rules.forbidden_topics.join(", ")}.`,
    "This is a draft before Daniel Experience. Do not attribute observations, cases, testimonials or results to Daniel or Alpha without supplied first-hand evidence. Label hypothetical examples explicitly.",
    "An editorial directive, outline or CTA can suggest a topic but cannot substantiate a statistic. Avoid unsourced prices, percentages, years and performance figures. Use a number only when the supplied evidence actually supports the claim. In that case cite the specific source beside it with [sumber: URL]. Otherwise explain the decision qualitatively. Never invent a citation or use a service page as proof of results.",
    evidenceSources?.length && `Pillar references available for attribution: ${evidenceSources.join(", ")}.`,
  ].filter(Boolean).join("\n");
}

export async function writeOutlineDraft({ messages, complete, decode, inspect, maxAttempts }) {
  let best;
  let fewestIssues = Infinity;
  let request = messages;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let raw;
    try {
      raw = await complete(request);
    } catch (error) {
      if (best) return { draft: best, iterations: attempt };
      throw error;
    }
    let draft;
    try {
      draft = decode(raw);
    } catch (error) {
      if (attempt === maxAttempts) {
        if (best) return { draft: best, iterations: attempt };
        throw error;
      }
      request = [...messages, { role: "user", content: "The previous response was incomplete. Return a complete JSON object with the full article and the requested fields." }];
      continue;
    }
    const issues = inspect(draft).filter(check => !check.pass).map(check => check.message);
    if (issues.length <= fewestIssues) {
      best = draft;
      fewestIssues = issues.length;
    }
    if (!issues.length || attempt === maxAttempts) return { draft: best, iterations: attempt };
    request = [
      ...messages,
      { role: "assistant", content: JSON.stringify(draft) },
      { role: "user", content: [
        "Revise the article to resolve each QC finding below. Preserve the outline, valid supporting links and substantiated content. Remove unsupported claims and return the complete corrected JSON.",
        ...issues,
      ].join("\n") },
    ];
  }
  throw new Error("An outline writing attempt is required");
}
