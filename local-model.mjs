// Node 22. The injectable request function has the same contract as fetch.
export const EMBED_MODEL = 'bge-m3-mlx-fp16';
export const CHAT_MODEL = 'Qwen4-35B-A3B-4bit';
export class InvalidLabel extends Error {}

const API = 'http://127.0.0.1:6543/v1/';
const BATCH_SIZE = 16;
const MAX_BYTES = 2 * 1024 * 1024;

async function readJson(response) {
  const body = response.body;
  if (response.status !== 200 || response.redirected ||
      Number(response.headers.get('content-length')) > MAX_BYTES) {
    await body?.cancel();
    throw new Error();
  }

  const parts = [];
  let size = 0;
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw new Error();
    parts.push(chunk);
  }
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}

function isResident(models, name) {
  const matches = models.filter(model => model?.id === name);
  if (matches.length !== 1) return false;
  const model = matches[0];
  return model.loaded === true && !model.loading && !model.is_loading &&
    !/loading|evicting/i.test(String(model.status ?? ''));
}

export function createLocalModel({ env = process.env, request = globalThis.fetch } = {}) {
  const token = env.OMLX_API_KEY?.trim();

  async function call(path, payload) {
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) headers['Content-Type'] = 'application/json';
    try {
      const response = await request(API + path, {
        method: payload ? 'POST' : 'GET',
        headers,
        body: payload ? JSON.stringify(payload) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(payload ? 10000 : 2000),
      });
      const data = await readJson(response);
      if (!data || data.error || (payload && data.model && data.model !== payload.model)) {
        throw new Error();
      }
      return data;
    } catch {
      // Do not include transport messages, credentials or server payloads.
      throw new Error('Local model request failed');
    }
  }

  async function loaded(names) {
    const { models } = await call('models/status');
    return Array.isArray(models) && names.every(name => isResident(models, name));
  }

  async function ready() {
    try {
      return await loaded([EMBED_MODEL, CHAT_MODEL]);
    } catch {
      return false;
    }
  }

  async function infer(path, payload) {
    if (!await loaded([payload.model])) throw new Error('Requested model is not resident');
    return call(path, payload);
  }

  async function embed(texts) {
    if (!Array.isArray(texts) || [...texts].some(text => typeof text !== 'string' || !text.trim())) {
      throw new TypeError('Expected a list of non-empty strings');
    }
    const vectors = [];
    let dimension;
    for (let start = 0; start < texts.length; start += BATCH_SIZE) {
      const input = texts.slice(start, start + BATCH_SIZE);
      const { data } = await infer('embeddings', { model: EMBED_MODEL, input });
      const invalid = () => new Error('Invalid embedding result');
      if (!Array.isArray(data) || data.length !== input.length) throw invalid();
      const batch = Array(input.length);
      for (const item of data) {
        const i = item?.index;
        const v = item?.embedding;
        if (!Number.isInteger(i) || i < 0 || i >= input.length || batch[i] ||
            !Array.isArray(v) || !v.length || !v.every(Number.isFinite)) throw invalid();
        dimension ??= v.length;
        if (v.length !== dimension) throw invalid();
        batch[i] = v;
      }
      vectors.push(...batch);
    }
    return vectors;
  }

  async function choose(messages, allowed) {
    if (!Array.isArray(allowed) && !(allowed instanceof Set)) throw new TypeError('Expected allowed labels');
    const labels = new Set(allowed);
    if (!labels.size || [...labels].some(label => typeof label !== 'string' || !label.trim())) {
      throw new TypeError('Expected allowed labels');
    }
    if (!Array.isArray(messages) || !messages.length || [...messages].some(m =>
      !['system', 'user', 'assistant'].includes(m?.role) || typeof m.content !== 'string')) {
      throw new TypeError('Expected text messages');
    }
    const { choices } = await infer('chat/completions', {
      model: CHAT_MODEL,
      messages: messages.map(({ role, content }) => ({ role, content })),
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: 16,
      temperature: 0,
      stream: false,
      stop: ['\n'],
    });
    const choice = choices?.[0];
    const answer = choice?.message;
    const label = typeof answer?.content === 'string' ? answer.content.trim() : '';
    if (!Array.isArray(choices) || choices.length !== 1 || !answer || choice.finish_reason !== 'stop' ||
        answer.function_call || answer.refusal || answer.reasoning_content || answer.reasoning ||
        (answer.tool_calls != null && (!Array.isArray(answer.tool_calls) || answer.tool_calls.length)) ||
        !labels.has(label)) throw new InvalidLabel('Expected one allowed label');
    return label;
  }

  return { ready, embed, choose };
}
