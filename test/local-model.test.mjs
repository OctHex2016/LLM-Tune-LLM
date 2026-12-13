import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_MODEL, EMBED_MODEL, createLocalModel } from '../local-model.mjs';

const api = 'http://127.0.0.1:6543/v1/';
const bge = { id: EMBED_MODEL, loaded: true };
const chat = { id: CHAT_MODEL, loaded: true };
const both = { models: [bge, chat] };
const prompt = [{ role: 'user', content: 'Select one label.' }];
const completion = (content, extra = {}, finish_reason = 'stop') => ({
  choices: [{ finish_reason, message: { content, ...extra } }],
});

function mock(replies, env = {}) {
  const requests = [];
  const model = createLocalModel({
    env,
    async request(url, options) {
      requests.push({ url, ...options });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return reply instanceof Response ? reply : Response.json(reply);
    },
  });
  return { requests, model };
}

test('ready needs both models and fails closed on invalid status or a transport error', async () => {
  const { requests, model } = mock([
    both, { models: [chat] }, { models: [bge, bge, chat] },
    { models: [bge, { ...chat, status: 'loading' }] }, {}, new Error('network'),
  ]);
  assert.equal(await model.ready(), true);
  for (let i = 0; i < 5; i++) assert.equal(await model.ready(), false);
  assert.equal(requests.length, 6);
  for (const request of requests) {
    assert.equal(request.url, api + 'models/status');
    assert.equal(request.method, 'GET');
    assert.equal(request.headers.Authorization, undefined);
    assert.equal(request.redirect, 'error');
    assert.ok(request.signal instanceof AbortSignal);
  }
});

test('native embeddings keep input order and check residency for each batch', async () => {
  const data = n => Array.from({ length: n }, (_, index) => ({ index, embedding: [index, n] })).reverse();
  const status = { models: [bge] };
  const { requests, model } = mock([status, { data: data(16) }, status, { data: data(2) }]);
  const input = Array.from({ length: 18 }, (_, i) => 'item ' + i);
  assert.deepEqual(await model.embed([]), []);
  const rows = await model.embed(input);
  assert.deepEqual(rows, input.map((_, i) => [i % 16, i < 16 ? 16 : 2]));
  assert.deepEqual(requests.map(r => r.method), ['GET', 'POST', 'GET', 'POST']);
  for (const i of [1, 3]) {
    const start = i === 1 ? 0 : 16;
    assert.equal(requests[i].url, api + 'embeddings');
    assert.deepEqual(JSON.parse(requests[i].body), { model: EMBED_MODEL, input: input.slice(start, start + 16) });
  }
});

test('no POST for missing, cold or loading models', async () => {
  const { requests, model } = mock([
    { models: [chat] }, { models: [{ ...chat, loaded: false }] }, { models: [{ ...bge, loading: true }] },
  ]);
  await assert.rejects(model.embed(['input']), /not resident/);
  await assert.rejects(model.choose(prompt, ['a']), /not resident/);
  await assert.rejects(model.embed(['input']), /not resident/);
  assert.deepEqual(requests.map(r => r.method), ['GET', 'GET', 'GET']);
});

test('reject malformed vectors including duplicate indices and mismatched lengths', async () => {
  const a = { index: 0, embedding: [1] };
  for (const data of [[a], [a, a], [a, { index: 1, embedding: [null] }],
    [a, { index: 1, embedding: [2, 3] }], [a, { index: 2, embedding: [1] }]]) {
    const { model } = mock([both, { data }]);
    await assert.rejects(model.embed(['one', 'two']), /Invalid embedding result/);
  }
});

test('review sends a short deterministic text-only request to loopback', async () => {
  const { requests, model } = mock([{ models: [chat] }, completion('alpha')], {
    OMLX_API_KEY: 'test-only', OMLX_BASE_URL: 'https://example.invalid/',
  });
  const input = [{ ...prompt[0], tool_calls: [{}] }];
  assert.equal(await model.choose(input, new Set(['alpha', 'beta'])), 'alpha');
  assert.equal(requests[1].url, api + 'chat/completions');
  for (const r of requests) assert.equal(r.headers.Authorization, 'Bearer test-only');
  assert.deepEqual(JSON.parse(requests[1].body), {
    model: CHAT_MODEL, messages: prompt, chat_template_kwargs: { enable_thinking: false },
    max_tokens: 16, temperature: 0, stream: false, stop: ['\n'],
  });
});

test('reject extra text, unknown labels, tool calls, incomplete and multiple answers', async () => {
  for (const response of [completion('alpha\nbeta'), completion('ALPHA'), completion('other'),
    completion('alpha', { tool_calls: [{}] }), completion('alpha', { function_call: {} }),
    completion('alpha', { reasoning_content: 'reason' }), completion('alpha', {}, 'length'),
    { choices: [null] }, { choices: [{}, {}] }]) {
    const { model } = mock([both, response]);
    await assert.rejects(model.choose(prompt, ['alpha', 'beta']), /one allowed label/);
  }
});

test('redirect, oversized body and transport errors are sanitized with no retry', async () => {
  for (const reply of [Response.redirect('https://example.invalid/'), new Response('x'.repeat(2097153)),
    new Error('sensitive input'), new Response('sensitive text', { status: 400 })]) {
    const { requests, model } = mock([both, reply]);
    await assert.rejects(model.choose(prompt, ['alpha']), { message: 'Local model request failed' });
    assert.equal(requests.length, 2);
    assert.equal(requests[1].redirect, 'error');
  }
});

test('invalid inputs fail before attempting inference', async () => {
  const { model, requests } = mock([]);
  await assert.rejects(model.embed(['']), TypeError);
  await assert.rejects(model.choose([{ role: 'tool', content: 'test' }], ['alpha']), TypeError);
  await assert.rejects(model.choose(prompt, []), TypeError);
  await assert.rejects(model.choose(prompt, 'abc'), TypeError);
  assert.equal(requests.length, 0);
});
