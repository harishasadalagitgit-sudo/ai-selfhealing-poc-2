import * as http from 'http';
import type { PhiRequest, PhiResponse } from './types';

const OLLAMA_BASE = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434';
const MODEL = process.env.PHI_MODEL ?? 'phi3:latest';

// ── HTTP helper ───────────────────────────────────────────────────────────────

function httpPost(url: string, body: object): Promise<string> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const parsed = new URL(url);

    const options: http.RequestOptions = {
      hostname: parsed.hostname,
      port: Number(parsed.port) || 80,
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error(`Ollama API error ${res.statusCode}: ${data}`));
        } else {
          resolve(data);
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

function httpGet(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => resolve(data));
    }).on('error', reject);
  });
}

// ── Public API ────────────────────────────────────────────────────────────────

/** Verifies Ollama is reachable and the phi3 model is loaded. */
export async function checkOllamaHealth(): Promise<{ ok: boolean; model: string; error?: string }> {
  try {
    const raw = await httpGet(`${OLLAMA_BASE}/api/tags`);
    const data = JSON.parse(raw) as { models: Array<{ name: string }> };
    const found = data.models.some((m) => m.name === MODEL || m.name.startsWith('phi3'));
    if (!found) {
      return { ok: false, model: MODEL, error: `Model "${MODEL}" not found. Run: ollama pull phi3` };
    }
    return { ok: true, model: MODEL };
  } catch (err) {
    return { ok: false, model: MODEL, error: `Ollama unreachable: ${(err as Error).message}` };
  }
}

/**
 * Sends a prompt to Phi-3 via Ollama and returns the raw response text.
 * Uses low temperature (0.1) for deterministic, structured JSON output.
 */
export async function callPhi3(prompt: string): Promise<string> {
  const request: PhiRequest = {
    model: MODEL,
    prompt,
    stream: false,
    options: {
      temperature: 0.1,
      top_p: 0.9,
      num_predict: 768,
    },
  };

  const raw = await httpPost(`${OLLAMA_BASE}/api/generate`, request);
  const data = JSON.parse(raw) as PhiResponse;
  return data.response;
}
