import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeOutlineFaq, outlineWritingRules, writeOutlineDraft } from '../deploy/blog-agent/outline-draft.mjs';

test('legacy FAQ aliases keep their text, incomplete entries remain visible to QC', () => {
  assert.deepEqual(normalizeOutlineFaq([
    { q: ' Pertanyaan lama? ', a: ' Jawaban lama. ' },
    { question: 'Pertanyaan baru?', q: 'Lama?', answer: 'Jawaban baru.' },
    { question: null, a: 5 }, null,
  ]), [
    { question: 'Pertanyaan lama?', answer: 'Jawaban lama.' },
    { question: 'Pertanyaan baru?', answer: 'Jawaban baru.' },
    { question: '', answer: '' }, { question: '', answer: '' },
  ]);
});

test('the writer receives the pillar headings, word target and evidence restrictions', () => {
  const url = 'https://example.test/referensi';
  const prompt = outlineWritingRules('Website Hotel vs OTA', {
    min_words: 1500, require_faq: true, forbidden_topics: ['topik lama'],
    required_sections: ['Biaya', 'Contoh penerapan'],
  }, [url]);
  for (const text of ['Website Hotel vs OTA', '1500', '## Biaya', '## Contoh penerapan', 'topik lama', 'three', 'first-hand evidence', url]) {
    assert.ok(prompt.includes(text), text);
  }
  assert.doesNotMatch(outlineWritingRules('topik', { require_faq: false }, []), /three useful FAQ/);
});

const messages = [{ role: 'user', content: 'Approved outline with supporting links' }];
const short = { content_markdown: 'Draf pendek [Sumber](https://example.test/rujukan)' };
const fixed = { content_markdown: short.content_markdown + '\n## Biaya\nUraian praktis.' };
const finding = 'Missing required sections: Biaya';
function exercise(responses) {
  const requests = [];
  const result = writeOutlineDraft({
    messages, maxAttempts: 2,
    async complete(request) {
      requests.push(request);
      const response = responses[requests.length - 1];
      if (response instanceof Error) throw response;
      return response;
    },
    decode: JSON.parse,
    inspect: draft => [{ pass: draft.content_markdown.includes('## Biaya'), message: finding }],
  });
  return { requests, result };
}

test('the outline writer retries the specific QC failure with the original draft and links', async () => {
  const { requests, result } = exercise([JSON.stringify(short), JSON.stringify(fixed)]);
  assert.deepEqual(await result, { draft: fixed, iterations: 2 });
  assert.deepEqual(requests[1][0], messages[0]);
  assert.deepEqual(JSON.parse(requests[1].at(-2).content), short);
  assert.ok(requests[1].at(-1).content.includes(finding));
  assert.deepEqual(await exercise([JSON.stringify(fixed)]).result, { draft: fixed, iterations: 1 });
});

test('a failed correction leaves a complete draft for the final QC to block', async () => {
  for (const retry of ['{', new Error('unavailable'), JSON.stringify(short)]) {
    const { requests, result } = exercise([JSON.stringify(short), retry]);
    assert.deepEqual(await result, { draft: short, iterations: 2 });
    assert.equal(requests.length, 2);
  }
});

test('an incomplete response can recover and two unreadable responses fail', async () => {
  assert.deepEqual(await exercise(['{', JSON.stringify(fixed)]).result, { draft: fixed, iterations: 2 });
  await assert.rejects(exercise(['{', '{']).result, SyntaxError);
});
