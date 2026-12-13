import { Component, computed, inject } from '@angular/core';
import { LibraryService } from './core/library.service';
import { NavService, View } from './core/nav.service';
import { PlaylistService } from './features/musicPlayer/playlist.service';
import { ThemeService } from './core/theme.service';
import { Home } from './home/home';
import { DownloadPage } from './features/musicDownloader/download-page';
import { SeparatorPage } from './features/instrumentalSeparator/separator-page';
import { PlaylistEditor } from './features/musicPlayer/pages/playlist-editor';
import { PlaylistPage } from './features/musicPlayer/pages/playlist-page';
import { TracksPage } from './features/musicPlayer/pages/tracks-page';
import { PlayerBar } from './features/musicPlayer/player-bar/player-bar';
import { Settings } from './settings/settings';
import { CloudPage } from './features/cloud/cloud-page';
import { CloudUploadPage } from './features/cloud/cloud-upload-page';
import { CloudSavePage } from './features/cloud/cloud-save-page';
import { UpdateBanner } from './shared/update-banner';
import { LyricsPage } from './features/lyrics/lyrics-page';
import { LyricsAddPage } from './features/lyrics/lyrics-add-page';
import { LyricsAnalysis } from './features/lyrics/lyrics-analysis';
import { RhymeFinder } from './features/lyrics/rhyme-finder';
import { LyricsAsk } from './features/lyrics/lyrics-ask';
import { AppSettingsService } from './core/app-settings.service';
import { hasServer } from './core/platform';
import { handleBackButton } from './core/back-button';

@Component({
  imports: [Home, TracksPage, DownloadPage, SeparatorPage, PlaylistPage, PlaylistEditor, Settings, PlayerBar, CloudPage, CloudUploadPage, CloudSavePage, UpdateBanner, LyricsPage, LyricsAddPage, LyricsAnalysis, RhymeFinder, LyricsAsk],
  selector: 'app-root',
  styleUrl: './app.css',
  templateUrl: './app.html',
})
export class App {
  protected readonly nav = inject(NavService);
  /** Creating it applies the saved theme right at startup. */
  private readonly theme = inject(ThemeService);
  /** MuttMutt does not see the AI tools. */
  protected readonly app = inject(AppSettingsService);

  /** False on the phone: the pages that need the laptop's tools (downloader, separator) are never shown there. */
  protected readonly hasServer = hasServer;
  protected readonly serverOnly = new Set<View['page']>(['download', 'download-cloud', 'separate', 'lyrics', 'lyrics-add', 'lyrics-analysis', 'rhyme-finder', 'lyrics-ask']);

  protected readonly page = computed(() => this.nav.view().page);
  /** The playlist being shown or edited, when the current page is about one. */
  protected readonly playlistId = computed(() => {
    const view = this.nav.view();
    return view.page === 'playlist' || view.page === 'edit' ? view.id : undefined;
  });
  /** The text opened on the Lyrics page (e.g. right after adding it), if any. */
  protected readonly lyricsId = computed(() => {
    const view = this.nav.view();
    return view.page === 'lyrics' ? view.id : undefined;
  });
  /** The line to mark in it (opened from a rhyme finder example). */
  protected readonly lyricsLine = computed(() => {
    const view = this.nav.view();
    return view.page === 'lyrics' ? view.line : undefined;
  });

  constructor() {
    void inject(LibraryService).load();
    void inject(PlaylistService).load();
    void handleBackButton(this.nav);
  }
}
