import { Component, inject } from '@angular/core';
import { NavService } from '../../core/nav.service';
import { LyricsService } from './lyrics.service';

const RESULT_LABEL: Record<string, string> = {
  found: 'found',
  instrumental: 'instrumental',
  not_found: 'not found on LRCLIB',
  cached: 'already saved',
  skipped: 'skipped (instrumental)',
  error: 'error',
};

/** The running (or last) lyrics job: counts, current song, progress bar, latest results, Stop. */
@Component({
  selector: 'app-lyrics-progress',
  styles: `
    .progress {
      margin-bottom: 12px;
      padding: 14px;
      font-size: 0.9rem;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
    }
    .line {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 12px;
    }
    .line strong {
      font-variant-numeric: tabular-nums;
    }
    .counts,
    .now {
      color: var(--text-muted);
    }
    .now {
      margin-top: 4px;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .spacer {
      flex: 1;
    }
    .meter {
      height: 4px;
      margin-top: 8px;
      background: var(--hover);
      border-radius: 2px;
      overflow: hidden;
    }
    .meter span {
      display: block;
      height: 100%;
      background: var(--accent);
      transition: width 0.3s;
    }
    .results {
      margin: 10px 0 0;
      padding: 0;
      list-style: none;
      font-size: 0.85rem;
    }
    .results li {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      padding: 3px 0;
      border-top: 1px solid var(--hover);
    }
    .r-title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .r-status {
      flex: none;
      color: var(--text-muted);
    }
    .r-status.ok {
      color: var(--success);
    }
    .action {
      padding: 6px 12px;
      font: inherit;
      font-size: 0.88rem;
      font-weight: 600;
      color: var(--text-strong);
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 8px;
      cursor: pointer;
    }
    .close {
      padding: 2px 6px;
      font: inherit;
      color: var(--text-muted);
      background: none;
      border: none;
      cursor: pointer;
    }
    .action:focus-visible,
    .close:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 1px;
    }
    .error {
      margin: 10px 0 0;
      color: var(--danger);
    }
  `,
  template: `
    @if (lyrics.job(); as job) {
      <section class="progress" role="status">
        <div class="line">
          <strong>
            @switch (job.status) {
              @case ('running') { Fetching lyrics: {{ job.processed }} / {{ job.total }} }
              @case ('done') { Done: {{ job.total }} {{ job.total === 1 ? 'song' : 'songs' }} }
              @case ('cancelled') { Stopped at {{ job.processed }} / {{ job.total }} }
              @default { Failed }
            }
          </strong>
          <span class="counts">
            {{ job.found }} found ({{ job.synced }} synced) · {{ job.notFound }} not found
            @if (job.instrumental) { · {{ job.instrumental }} instrumental }
            @if (job.cached) { · {{ job.cached }} already saved }
            @if (job.errors) { · {{ job.errors }} errors }
          </span>
          <span class="spacer"></span>
          @if (job.status === 'running') {
            <button type="button" class="action" (click)="lyrics.stop()">Stop</button>
          } @else {
            <button type="button" class="action" (click)="nav.go({ page: 'lyrics' })">See the texts</button>
            <button type="button" class="close" aria-label="Hide" (click)="lyrics.dismiss()">✕</button>
          }
        </div>
        @if (job.current; as now) {
          <div class="now">Now: {{ now.artist ? now.artist + ' – ' : '' }}{{ now.title }}</div>
        }
        <div class="meter" aria-hidden="true">
          <span [style.width.%]="job.total ? (100 * job.processed) / job.total : 0"></span>
        </div>
        @if (job.error) {
          <p class="error">{{ job.error }}</p>
        }
        @if (job.results.length) {
          <ul class="results">
            @for (r of job.results.slice(0, 8); track $index) {
              <li>
                <span class="r-title">{{ r.artist ? r.artist + ' – ' : '' }}{{ r.title }}</span>
                <span class="r-status" [class.ok]="r.status === 'found'">
                  {{ label(r.status) }}{{ r.method ? ' (' + r.method + ')' : '' }}
                </span>
              </li>
            }
          </ul>
        }
      </section>
    }
  `,
})
export class LyricsProgress {
  protected readonly lyrics = inject(LyricsService);
  protected readonly nav = inject(NavService);

  protected label(status: string): string {
    return RESULT_LABEL[status] ?? status;
  }
}
