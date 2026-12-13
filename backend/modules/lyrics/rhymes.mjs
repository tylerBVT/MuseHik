// The rhyme detector, a Python project in rhymes/ (its own .venv). Its settings live in rhymes/config/; its data
// (rimes.db, Lexique, HTML pages) lives outside the app, in ~/Documents/textsDataBase/rimes (config.toml [chemins]).
// - "Detect rhymes" on a text: `python -m rimes json <id>` (cached, so the second click is instant). With
//   `--si-analyse` it answers only for a text already analysed (exit code 3 otherwise): opening such a text shows its
//   rhymes at once.
// - Search by sound ("hameur"): `python -m rimes son <query> --json`, over the rhyme index.
// - Rhyme finder (write a line, get the best rhymes for it): `python -m rimes trouve <phrase> --json -n 5`.
// - "Analyse every text": `python -m rimes indexer --json`, one background run at a time, its JSON lines = progress.
// - The "Lyrics analysis" page: `rimes etat --json` (how much is analysed) and `rimes stats --json` (per artist).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { config, lyricsVault } from '../../core/config.mjs';

const TIMEOUT_MS = 180_000;

export class RhymeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Where the rhyme detector lives. Priority: RIMES_DIR env > config.json "rimesDir" > <MuseHik>/rhymes */
export const rimesDir = () => process.env.RIMES_DIR || config.rimesDir || fileURLToPath(new URL('../../../rhymes', import.meta.url));

const detectorPython = dir =>
  process.platform === 'win32' ? join(dir, '.venv', 'Scripts', 'python.exe') : join(dir, '.venv', 'bin', 'python');

/** One run per text (and mode) at a time: a second click while it runs waits for the same result. */
const running = new Map();

/** The text's rhymes. `onlyIfAnalysed`: null when it was never analysed (nothing is computed then). */
export function detectRhymes(id, { onlyIfAnalysed = false } = {}) {
  const key = `${id}:${onlyIfAnalysed}`;
  if (!running.has(key)) {
    const args = ['json', id, '--vault', lyricsVault(), ...(onlyIfAnalysed ? ['--si-analyse'] : [])];
    running.set(key, runDetector(args, { 2: [404, 'This text is not in the archive.'], 3: null })
      .finally(() => running.delete(key)));
  }
  return running.get(key);
}

/** Every indexed line whose ending rhymes with `query`, strongest first, artists mixed. */
export function searchRhymes(query, limit = 80) {
  return runDetector(['son', '--json', '--limite', String(limit), '--', query]);
}

/** Rhyme finder: the `n` best different rhymes in the corpus for the end of `phrase`, with example lines. */
export function findRhymes(phrase, n = 5) {
  return runDetector(['trouve', '--json', '-n', String(n), '--', phrase]);
}

/** How many texts are analysed with the current settings, and the "Analyse every text" run. */
export async function analysisState() {
  return { ...(await runDetector(['etat', '--json', '--vault', lyricsVault()])), job: indexJob };
}

/** Per-artist numbers (every artist, even with one text: the page filters). */
export function artistStats() {
  return runDetector(['stats', '--json', '--textes-min', '1']);
}

/** Runs one detector command and resolves its JSON answer. exitAnswers: exit code -> [status, message] error, or null. */
function runDetector(args, exitAnswers = {}) {
  const child = startDetector(args);
  if (child instanceof Error) return Promise.reject(child);
  return new Promise((resolve, reject) => {
    const out = [];
    const err = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new RhymeError(504, 'The rhyme detector took too long (over 3 minutes).'));
    }, TIMEOUT_MS);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => err.push(chunk));
    child.on('error', e => {
      clearTimeout(timer);
      reject(new RhymeError(500, `Cannot start the rhyme detector: ${e.message}`));
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code in exitAnswers) {
        const answer = exitAnswers[code];
        return answer ? reject(new RhymeError(...answer)) : resolve(null);
      }
      if (code !== 0) return reject(new RhymeError(500, `The rhyme detector failed: ${lastLine(err, code)}`));
      try {
        resolve(JSON.parse(Buffer.concat(out).toString('utf8')));
      } catch {
        reject(new RhymeError(500, 'The rhyme detector sent an unreadable answer.'));
      }
    });
  });
}

function startDetector(args) {
  const dir = rimesDir();
  const python = detectorPython(dir);
  if (!existsSync(python)) return new RhymeError(503, `The rhyme detector is not installed in ${dir} (run "uv sync" there).`);
  return spawn(python, ['-m', 'rimes', ...args], {
    cwd: dir,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
  });
}

const lastLine = (chunks, code) => Buffer.concat(chunks).toString('utf8').trim().split('\n').at(-1) || `exit code ${code}`;

// ---------- "Analyse every text" ----------

/**
 * The latest run: { status: 'running' | 'done' | 'cancelled' | 'failed', done, total, already, errors, error,
 * startedAt, finishedAt }. Null before the first one. Texts already analysed are skipped, so a stopped run resumes.
 */
let indexJob = null;
let indexChild = null;

export function startIndexing() {
  if (indexJob?.status === 'running') throw new RhymeError(409, 'Every text is already being analysed.');
  const child = startDetector(['indexer', '--json', '--vault', lyricsVault()]);
  if (child instanceof Error) throw child;
  const job = { status: 'running', done: 0, total: null, already: 0, errors: 0, error: null,
    startedAt: new Date().toISOString(), finishedAt: null };
  indexJob = job;
  indexChild = child;
  let buffer = '';
  const err = [];
  child.stdout.on('data', chunk => {
    buffer += chunk.toString('utf8');
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      let step;
      try { step = JSON.parse(line); } catch { continue; }
      if (step.etape === 'debut') Object.assign(job, { total: step.total, already: step.deja });
      else if (step.etape === 'texte') Object.assign(job, { done: step.fait, errors: step.erreurs });
      else if (step.etape === 'fin') job.errors = step.erreurs;
    }
  });
  child.stderr.on('data', chunk => err.push(chunk));
  const finish = (status, error = null) => {
    if (job.status !== 'running') return;
    Object.assign(job, { status, error, finishedAt: new Date().toISOString() });
    if (indexChild === child) indexChild = null;
  };
  child.on('error', e => finish('failed', `Cannot start the rhyme detector: ${e.message}`));
  child.on('close', code => {
    if (job.cancelled) finish('cancelled');
    else if (code === 0) finish('done');
    else finish('failed', `The rhyme detector failed: ${lastLine(err, code)}`);
  });
  return job;
}

/** Stops the run; what is analysed stays analysed (each text is saved as soon as it is done). */
export function stopIndexing() {
  if (indexJob?.status !== 'running' || !indexChild) return indexJob;
  indexJob.cancelled = true;
  indexChild.kill();
  return indexJob;
}
