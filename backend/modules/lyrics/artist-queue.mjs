// "Add lyrics" > "By artist" > download list: add several artists (also while it runs); one by one, the server reads
// each discography from Deezer and sends its songs to the lyrics job. It goes on with the browser closed.
// Songs taken: not live / remix versions, not instrumentals, not saved, not "not found" in the last 30 days.
// In memory: a server restart empties the list (songs already saved stay saved; adding the artist again resumes).
import { discography } from './discography.mjs';
import { dropQueued, jobEndListeners, settled, startJob } from './jobs.mjs';
import { entries } from './vault.mjs';

/** @type {Array<{ id:number, name:string, picture:string, status:string, songs:number, processed:number,
 *   found:number, notFound:number, skippedSaved:number, error:string|null, addedAt:string }>} */
const list = [];
let pumping = false;

const ACTIVE = new Set(['waiting', 'reading', 'fetching']);

const view = a => ({ ...a });
export const artistQueue = () => list.map(view);

/** Adds an artist (or restarts one that is finished, stopped or failed). */
export function addArtist({ id, name, picture = '' } = {}) {
  const artistId = Number(id);
  if (!Number.isInteger(artistId) || artistId <= 0) throw new Error('Unknown artist.');
  const known = list.find(a => a.id === artistId);
  if (known && ACTIVE.has(known.status)) return artistQueue();
  const fresh = {
    id: artistId, name: String(name || `Artist ${artistId}`).slice(0, 200), picture: String(picture || '').slice(0, 500),
    status: 'waiting', songs: 0, processed: 0, found: 0, notFound: 0, skippedSaved: 0, error: null,
    addedAt: new Date().toISOString(),
  };
  if (known) list.splice(list.indexOf(known), 1);
  list.push(fresh);
  void pump();
  return artistQueue();
}

/** Takes an artist off the list; its songs still waiting in the job are dropped (songs already done stay saved). */
export function removeArtist(id) {
  const artist = list.find(a => a.id === Number(id));
  if (!artist) return artistQueue();
  artist.status = 'removed';
  dropQueued(item => item.artistId === artist.id);
  list.splice(list.indexOf(artist), 1);
  return artistQueue();
}

/** Removes the finished, stopped and failed artists. */
export function clearFinished() {
  for (let i = list.length - 1; i >= 0; i--) if (!ACTIVE.has(list[i].status)) list.splice(i, 1);
  return artistQueue();
}

/** "Stop": every artist not finished yet is stopped (adding it again resumes where it was). */
export function stopArtists() {
  for (const a of list) if (ACTIVE.has(a.status)) a.status = 'stopped';
}

// The job ended (finished, or Stop): artists whose songs did not all go through are stopped.
jobEndListeners.add(job => {
  for (const a of list) if (a.status === 'fetching' && a.processed < a.songs) a.status = job.status === 'failed' ? 'error' : 'stopped';
});

/** One artist at a time: discography -> its songs into the job. The next one is read while the job runs. */
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    for (;;) {
      const artist = list.find(a => a.status === 'waiting');
      if (!artist) return;
      artist.status = 'reading';
      try {
        const { songs } = await discography(artist.id);
        if (artist.status !== 'reading') continue; // removed or stopped meanwhile
        const known = entries();
        const wanted = songs.filter(s => !s.variant && !s.instrumental);
        const todo = wanted.filter(s => !settled(known.get(s.id)));
        artist.skippedSaved = wanted.length - todo.length;
        if (!todo.length) { artist.status = 'done'; continue; }
        const result = startJob({
          songs: todo.map(({ title, artist: by, album, duration, year }) => ({ title, artist: by, album, duration, year })),
          onResult: r => {
            artist.processed++;
            if (r.status === 'found') artist.found++;
            else if (r.status === 'not_found') artist.notFound++;
            if (artist.processed >= artist.songs && artist.status === 'fetching') artist.status = 'done';
          },
          tag: artist.id,
        });
        artist.songs = result.added;
        artist.status = result.added ? 'fetching' : 'done'; // 0: all already queued by another artist
      } catch (e) {
        if (artist.status === 'reading') { artist.status = 'error'; artist.error = e.message; }
      }
    }
  } finally {
    pumping = false;
  }
}
