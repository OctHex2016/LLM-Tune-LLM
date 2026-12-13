// Native Mac benchmark adapter. Only the fixed local oMLX endpoint is used.
import { execFile } from 'node:child_process';
import { request } from 'node:http';
import { promisify } from 'node:util';
import { CHAT_MODEL as reviewerModel, EMBED_MODEL as BGE } from '../local-model.mjs';

const run = promisify(execFile);
const hostname = '127.0.0.1';
const DIMENSIONS = 1024;
const MAX_BATCH = 32;
const MAX_BYTES = 2 * 1024 * 1024;

function invalid() { return new Error('Invalid local routing response'); }

function vectors(data, count) {
  if (!Array.isArray(data) || data.length !== count) throw invalid();
  const result = new Array(count);
  for (const item of data) {
    const index = item?.index;
    const vector = item?.embedding;
    if (!Number.isInteger(index) || index < 0 || index >= count || result[index]
        || !Array.isArray(vector) || vector.length !== DIMENSIONS
        || !vector.every(Number.isFinite) || !vector.some(n => n !== 0)) throw invalid();
    result[index] = vector;
  }
  return result;
}

export function nativeProvider() {
  const token = process.env.OMLX_API_KEY?.trim();

  async function call(path, body, signal) {
    signal?.throwIfAborted();
    const timeout = AbortSignal.timeout(body ? 5000 : 1000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const payload = body ? JSON.stringify(body) : null;
    const headers = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    try {
      // Dedicated connection to the pinned local address. No redirects.
      const response = await new Promise((resolve, reject) => {
        const req = request({
          hostname, port: 6543, agent: false, method: payload ? 'POST' : 'GET',
          path, headers, signal: deadline,
        }, resolve);
        req.on('error', reject);
        req.end(payload);
      });
      if (response.statusCode !== 200) {
        response.destroy();
        throw invalid();
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of response) {
        bytes += chunk.length;
        if (bytes > MAX_BYTES) throw invalid();
        chunks.push(chunk);
      }
      deadline.throwIfAborted();
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (data?.error || (body && data?.model != null && data.model !== body.model)) throw invalid();
      return data;
    } catch {
      deadline.throwIfAborted();
      // Never expose provider error bodies, requests or authorization headers.
      throw new Error('Local routing request failed');
    }
  }

  async function ready({ signal, reviewer = false } = {}) {
    signal?.throwIfAborted();
    try {
      if (process.platform !== 'darwin') return false;
      const { stdout } = await run('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'],
        { signal, timeout: 500, maxBuffer: 128, encoding: 'utf8' });
      if (stdout.trim() !== '1') return false;
      signal?.throwIfAborted();
      const { models } = await call('/v1/models/status', null, signal);
      if (!Array.isArray(models) || models.some(model => model?.is_loading === true)) return false;
      const resident = id => {
        const matches = models.filter(m => m?.id === id);
        return matches.length === 1 && matches[0].loaded === true;
      };
      return resident(BGE) && (!reviewer || resident(reviewerModel));
    } catch {
      signal?.throwIfAborted();
      return false;
    }
  }

  async function embed(input, { signal } = {}) {
    if (!Array.isArray(input) || !input.length || input.length > MAX_BATCH
        || [...input].some(text => typeof text !== 'string' || text.length > 4000 || !text.trim())) {
      throw new Error('Invalid local routing batch');
    }
    const body = { model: BGE, input: [...input] };
    if (!await ready({ signal })) throw new Error('Local routing unavailable');
    const result = await call('/v1/embeddings', body, signal);
    return vectors(result?.data, body.input.length);
  }

  async function review(messages, { signal } = {}) {
    if (!Array.isArray(messages) || messages.length !== 2
        || messages[0]?.role !== 'system' || messages[1]?.role !== 'user'
        || messages.some(m => typeof m.content !== 'string' || !m.content.trim())
        || messages[0].content.length + messages[1].content.length > 16000) {
      throw new Error('Invalid local routing prompt');
    }
    const body = {
      model: reviewerModel,
      messages: messages.map(({ role, content }) => ({ role, content })),
      temperature: 0, max_tokens: 16, stop: ['\n'], stream: false,
      chat_template_kwargs: { enable_thinking: false },
    };
    if (!await ready({ signal, reviewer: true })) throw new Error('Local routing unavailable');
    const choices = (await call('/v1/chat/completions', body, signal))?.choices;
    const choice = choices?.[0];
    const msg = choice?.message;
    if (!Array.isArray(choices) || choices.length !== 1 || choice?.finish_reason !== 'stop'
        || (msg?.tool_calls != null && (!Array.isArray(msg.tool_calls) || msg.tool_calls.length))
        || msg?.function_call || msg?.refusal
        || typeof msg?.content !== 'string' || !/^[a-z][a-z0-9_]{0,31}$/.test(msg.content.trim())) {
      throw invalid();
    }
    // The caller still checks the label against its eligible workflow names.
    return msg.content.trim();
  }

  return { ready, embed, review };
}
