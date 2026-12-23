import { ChangeDetectionStrategy, Component, HostListener, inject, OnDestroy, OnInit, signal, viewChild } from '@angular/core';
import { I18nService } from './core/i18n/i18n.service';
import { CinetyrIpcService } from './core/services/cinetyr-ipc.service';
import { MediaCacheService } from './core/services/media-cache.service';
import { SettingsService } from './core/services/settings.service';
import { ProjectStore } from './core/state/project.store';
import { InspectorComponent } from './features/inspector/inspector.component';
import { MediaBinComponent } from './features/media-bin/media-bin.component';
import { ExportModalComponent } from './features/modals/export-modal.component';
import { InfoModalsComponent } from './features/modals/info-modals.component';
import { NewProjectModalComponent } from './features/modals/new-project-modal.component';
import { SettingsModalComponent } from './features/modals/settings-modal.component';
import { PreviewViewportComponent } from './features/preview-viewport/preview-viewport.component';
import { TimelineComponent } from './features/timeline/timeline.component';
import { TopbarComponent } from './features/topbar/topbar.component';
import { WelcomeScreenComponent } from './features/welcome-screen/welcome-screen.component';
import { MediaAsset, ProbeSequenceInfo } from './shared/models';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    TopbarComponent,
    WelcomeScreenComponent,
    MediaBinComponent,
    PreviewViewportComponent,
    TimelineComponent,
    InspectorComponent,
    SettingsModalComponent,
    NewProjectModalComponent,
    ExportModalComponent,
    InfoModalsComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent implements OnInit, OnDestroy {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  private readonly ipc = inject(CinetyrIpcService);
  private readonly settings = inject(SettingsService);
  private readonly cache = inject(MediaCacheService);

  readonly dragHovering = signal(false);
  readonly toastMessage = signal<string | null>(null);

  private readonly settingsModal = viewChild<SettingsModalComponent>('settingsModal');
  private readonly newProjectModal = viewChild<NewProjectModalComponent>('newProjectModal');
  private readonly exportModal = viewChild<ExportModalComponent>('exportModal');
  private readonly infoModals = viewChild<InfoModalsComponent>('infoModals');

  private unlistenDrop: (() => void) | null = null;
  private pendingAfterUnsaved: (() => void) | null = null;
  private autosaveTimer: ReturnType<typeof setInterval> | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  ngOnInit(): void {
    this.cache.setLimitMb(this.settings.settings().cacheLimitMb);
    void this.ipc
      .listenDragDrop(
        (paths) => void this.handleImportPaths(paths),
        (hover) => this.dragHovering.set(hover),
      )
      .then((unlisten) => (this.unlistenDrop = unlisten));

    this.autosaveTimer = setInterval(() => {
      if (this.settings.settings().autosaveEnabled && this.store.dirty()) {
        const p = this.store.project();
        if (p) {
          try {
            localStorage.setItem('cinetyr.autosave', JSON.stringify(p));
          } catch {
            // Ignore quota errors
          }
        }
      }
    }, 15_000);
  }

  ngOnDestroy(): void {
    this.unlistenDrop?.();
    if (this.autosaveTimer) clearInterval(this.autosaveTimer);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.cache.clear();
  }

  private showToast(msg: string): void {
    this.toastMessage.set(msg);
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastMessage.set(null), 3200);
  }

  private guardUnsaved(action: () => void): void {
    if (this.store.dirty() && this.store.project()) {
      this.pendingAfterUnsaved = action;
      this.infoModals()?.openUnsaved(this.store.project()!.name);
    } else {
      action();
    }
  }

  async onUnsavedChoice(choice: 'save' | 'discard' | 'cancel'): Promise<void> {
    const next = this.pendingAfterUnsaved;
    this.pendingAfterUnsaved = null;
    if (choice === 'cancel' || !next) return;
    if (choice === 'save') {
      await this.saveProject();
    }
    next();
  }

  openNewProject(): void {
    this.guardUnsaved(() => this.newProjectModal()?.open());
  }

  onCreateProject(ev: { name: string; width: number; height: number; fps: number }): void {
    this.cache.clear();
    this.store.createBlankProject(
      ev.name,
      ev.width,
      ev.height,
      ev.fps,
      this.settings.settings().defaultStaticSeconds,
    );
  }

  openDemo(): void {
    this.guardUnsaved(() => {
      this.cache.clear();
      this.store.loadDemoProject();
    });
  }

  goHome(): void {
    this.guardUnsaved(() => {
      this.cache.clear();
      this.store.closeProject();
    });
  }

  async openProjectFile(explicitPath?: string): Promise<void> {
    const path = explicitPath ?? (await this.ipc.pickProjectOpen());
    if (!path) return;
    try {
      const proj = await this.ipc.loadProject(path);
      this.cache.clear();
      this.store.setProject(proj, path);
      this.settings.addRecent(proj.name, path);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  async saveProject(): Promise<void> {
    const p = this.store.project();
    if (!p) return;
    let path = this.store.projectPath();
    if (!path) {
      path = await this.ipc.pickProjectSave(p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    }
    if (!path) return;
    try {
      await this.ipc.saveProject(path, p);
      this.store.markSaved(path);
      this.settings.addRecent(p.name, path);
      this.showToast(`Saved: ${path}`);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  async saveProjectAs(): Promise<void> {
    const p = this.store.project();
    if (!p) return;
    const path = await this.ipc.pickProjectSave(p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    if (!path) return;
    try {
      await this.ipc.saveProject(path, p);
      this.store.markSaved(path);
      this.settings.addRecent(p.name, path);
      this.showToast(`Saved: ${path}`);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  async importFolder(): Promise<void> {
    const dir = await this.ipc.pickFolder('Import PNG Folder or Celari Export');
    if (dir) await this.handleImportPaths([dir], true);
  }

  async importFiles(): Promise<void> {
    const files = await this.ipc.pickMediaFiles('Import PNG / Audio Files');
    if (files.length > 0) await this.handleImportPaths(files, false);
  }

  async importCelari(): Promise<void> {
    const dir = await this.ipc.pickFolder('Import Celari Export Folder');
    if (!dir) return;
    if (!this.store.hasProject()) {
      this.store.createBlankProject('Celari Cinematic', 1920, 1080, this.settings.settings().defaultFps);
    }
    await this.handleImportPaths([dir], true, true);
  }

  async handleImportPaths(paths: string[], recursive = false, autoPlace = false): Promise<void> {
    if (!this.store.hasProject()) {
      this.store.createBlankProject('Untitled Cinematic', 1920, 1080, this.settings.settings().defaultFps);
    }
    const fps = this.store.project()?.settings.fps ?? 24;
    const res = await this.ipc.scanMediaPaths(paths, recursive, fps, false);

    if (res.sequenceProbes.length > 0) {
      this.infoModals()?.openProbe(res.sequenceProbes[0]);
      return;
    }

    this.ingestAssets(res.assets, res.warnings, autoPlace);
  }

  async onProbeChoice(ev: { mode: 'full' | 'single'; info: ProbeSequenceInfo }): Promise<void> {
    const fps = this.store.project()?.settings.fps ?? 24;
    if (ev.mode === 'full') {
      const res = await this.ipc.scanMediaPaths([ev.info.sourceDir], false, fps, false);
      this.ingestAssets(res.assets, res.warnings, false);
    } else {
      const res = await this.ipc.scanMediaPaths([ev.info.targetFile], false, fps, true);
      this.ingestAssets(res.assets, res.warnings, false);
    }
  }

  private ingestAssets(assets: MediaAsset[], warnings: string[], autoPlace: boolean): void {
    if (assets.length > 0) {
      this.store.addAssets(assets);
      const startAt = this.store.totalFrames();
      const thumbTargets: string[] = [];
      for (const a of assets) {
        if (autoPlace) {
          this.store.addAssetToTimeline(a.id, undefined, startAt);
        }
        if (a.kind === 'imageSequence' && a.frameFiles.length > 0) {
          thumbTargets.push(a.frameFiles[0].path);
        } else if (a.kind === 'staticImage') {
          thumbTargets.push(a.filePath);
        } else if (a.kind === 'audioFile') {
          void this.ipc.extractAudioWaveform(a.filePath, 160).then((probe) => {
            this.store.setAssetWaveform(a.id, probe.peaks, probe.durationSecs, probe.sampleRate, probe.channels);
          });
        }
      }
      if (thumbTargets.length > 0) {
        void this.ipc.generateThumbnails(thumbTargets, 240).then((map) => {
          for (const a of assets) {
            const src = a.kind === 'imageSequence' ? a.frameFiles[0]?.path : a.kind === 'staticImage' ? a.filePath : null;
            if (src && map[src]) {
              this.store.setAssetThumbnail(a.id, map[src]);
            }
          }
        });
      }
      this.showToast(`Imported ${assets.length} asset(s)`);
    }
    if (warnings.length > 0) {
      this.showToast(warnings[0]);
    }
  }

  async refreshAsset(asset: MediaAsset): Promise<void> {
    try {
      const refreshed = await this.ipc.refreshSequence(asset);
      this.store.replaceAsset(refreshed);
      this.cache.clear();
      this.showToast(`Refreshed ${refreshed.name}`);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  async importSrt(): Promise<void> {
    const p = this.store.project();
    if (!p) return;
    const path = await this.ipc.pickSrtOpen();
    if (!path) return;
    const track = p.tracks.find((t) => t.kind === 'subtitle');
    if (!track) return;
    try {
      const cues = await this.ipc.importSrt(path, track.id, p.settings.fps);
      this.store.addSubtitlesBulk(cues);
      this.showToast(`Imported ${cues.length} subtitle cue(s)`);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  async exportSrt(): Promise<void> {
    const p = this.store.project();
    if (!p) return;
    const path = await this.ipc.pickSrtSave(p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    if (!path) return;
    try {
      await this.ipc.exportSrt(path, p.subtitles, p.settings.fps);
      this.showToast(`Exported SRT: ${path}`);
    } catch (err) {
      this.showToast(String(err));
    }
  }

  openExport(): void { this.exportModal()?.open(); }
  openSettings(): void { this.settingsModal()?.open(); }
  openShortcuts(): void { this.infoModals()?.openShortcuts(); }
  openAbout(): void { this.infoModals()?.openAbout(); }

  @HostListener('window:keydown', ['$event'])
  onKeydown(ev: KeyboardEvent): void {
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      this.store.undo();
    } else if ((mod && ev.key.toLowerCase() === 'y') || (mod && ev.shiftKey && ev.key.toLowerCase() === 'z')) {
      ev.preventDefault();
      this.store.redo();
    } else if (mod && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      void this.saveProject();
    } else if (mod && ev.key.toLowerCase() === 'e') {
      ev.preventDefault();
      if (this.store.hasProject()) this.openExport();
    } else if (mod && ev.key.toLowerCase() === 'n') {
      ev.preventDefault();
      this.openNewProject();
    } else if (mod && ev.key.toLowerCase() === 'o') {
      ev.preventDefault();
      void this.openProjectFile();
    } else if (mod && ev.key.toLowerCase() === 'd') {
      ev.preventDefault();
      this.store.duplicateSelectedClip();
    } else if (ev.code === 'Space' && this.store.hasProject()) {
      ev.preventDefault();
      this.store.isPlaying.update((v) => !v);
    } else if (ev.key === 'ArrowLeft' && this.store.hasProject()) {
      ev.preventDefault();
      this.store.isPlaying.set(false);
      this.store.currentFrame.update((f) => Math.max(0, f - 1));
    } else if (ev.key === 'ArrowRight' && this.store.hasProject()) {
      ev.preventDefault();
      this.store.isPlaying.set(false);
      this.store.currentFrame.update((f) => f + 1);
    } else if (ev.key.toLowerCase() === 's' && !mod && this.store.hasProject()) {
      ev.preventDefault();
      this.store.splitSelectedClip();
    } else if (ev.key.toLowerCase() === 'i' && !mod && this.store.hasProject()) {
      ev.preventDefault();
      this.store.setInMarker();
    } else if (ev.key.toLowerCase() === 'o' && !mod && this.store.hasProject()) {
      ev.preventDefault();
      this.store.setOutMarker();
    } else if (ev.key === 'Delete' && this.store.hasProject()) {
      ev.preventDefault();
      this.store.deleteSelected();
    }
  }
}
