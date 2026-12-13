// "Ask the lyrics": a thin proxy to the RAG service (MuseHik/rag, Python + FastAPI, see rag/README.md), so the app
// keeps talking to one server on one origin.
//   POST /api/rag/search {query, k?, artist?, rhyme?}          the best matching passages (retrieval only)
//   POST /api/rag/ask    {query, k?, artist?, rhyme?, model?}  the passages + a short answer from the local LLM
//   GET  /api/rag/health                                       is the service up, how many passages it has
// Where the service runs: RAG_URL env > backend/config.json "ragUrl" > http://127.0.0.1:8765
import { config } from '../../core/config.mjs';
import { readJson } from '../../core/http.mjs';

const ragUrl = () => (process.env.RAG_URL || config.ragUrl || 'http://127.0.0.1:8765').replace(/\/$/, '');
const ROUTES = { 'POST /api/rag/search': '/search', 'POST /api/rag/ask': '/ask', 'GET /api/rag/health': '/health' };
const DOWN = 'The lyrics search service is not running. Start it in MuseHik/rag with: uv run uvicorn musehik_rag.api:app --port 8765';

/** Handles the request if it belongs to this module; returns true when it did. */
export async function handle(req, { json }) {
  if (!req.url.startsWith('/api/rag/')) return false;
  const target = ROUTES[`${req.method} ${new URL(req.url, 'http://local').pathname}`];
  if (!target) return json(404, { error: 'Not found' }), true;

  const body = req.method === 'POST' ? JSON.stringify(await readJson(req, 20000)) : undefined;
  let response;
  try {
    response = await fetch(ragUrl() + target, {
      method: req.method, body, headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(240000), // a cold LLM can take a while to load
    });
  } catch {
    json(503, { error: DOWN });
    return true;
  }
  const answer = await response.json().catch(() => ({}));
  if (response.ok) json(200, answer);
  else json(response.status, { error: errorText(answer.detail) || `Lyrics search error ${response.status}` });
  return true;
}

/** FastAPI errors: a string, or a list of validation problems. */
function errorText(detail) {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map(d => `${(d.loc ?? []).slice(1).join('.')}: ${d.msg}`).join('; ');
  return '';
}
