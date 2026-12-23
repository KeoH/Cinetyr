import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  OnDestroy,
  signal,
  viewChild,
} from '@angular/core';
import { CompositorLayerInput, WebGlCompositor } from '../../core/engine/webgl-compositor';
import { I18nService } from '../../core/i18n/i18n.service';
import { AudioPlaybackService } from '../../core/services/audio-playback.service';
import { CinetyrIpcService } from '../../core/services/cinetyr-ipc.service';
import { MediaCacheService } from '../../core/services/media-cache.service';
import { SettingsService } from '../../core/services/settings.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';
import { Clip, formatTimecode, MediaAsset } from '../../shared/models';

@Component({
  selector: 'app-preview-viewport',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="viewport-shell">
      <div class="stage-area">
        <div
          class="canvas-frame"
          [class.checker-bg]="store.showCheckerboard()"
          [style.aspect-ratio]="aspectRatio()"
        >
          <canvas #glCanvas class="gl-canvas"></canvas>

          @if (activeSubtitles().length > 0) {
            <div class="subtitle-overlay" aria-live="polite">
              @for (cue of activeSubtitles(); track cue.id) {
                <span class="subtitle-line">{{ cue.text }}</span>
              }
            </div>
          }

          @if ((store.project()?.clips?.length ?? 0) === 0) {
            <div class="empty-hint">{{ i18n.t('preview.emptyViewport') }}</div>
          }

          @if (store.bypassColorGrade()) {
            <div class="bypass-chip">{{ i18n.t('preview.bypassActive') }}</div>
          }
        </div>
      </div>

      <div class="transport-bar">
        <div class="time-group">
          <span class="timecode">{{ timecode() }}</span>
          <span class="frame-readout">{{ i18n.t('preview.frame') }} {{ store.currentFrame() }}</span>
        </div>

        <div class="playback-group">
          <button type="button" class="t-btn" [title]="i18n.t('preview.stop')" (click)="seekTo(0)">
            <app-icon name="stop" [size]="13" />
          </button>
          <button type="button" class="t-btn" [title]="i18n.t('preview.prevFrame')" (click)="step(-1)">
            <app-icon name="prev-frame" [size]="14" />
          </button>
          <button
            type="button"
            class="t-btn play-main"
            [title]="i18n.t('preview.play')"
            (click)="togglePlay()"
          >
            <app-icon [name]="store.isPlaying() ? 'pause' : 'play'" [size]="16" />
          </button>
          <button type="button" class="t-btn" [title]="i18n.t('preview.nextFrame')" (click)="step(1)">
            <app-icon name="next-frame" [size]="14" />
          </button>
        </div>

        <div class="view-group">
          <button type="button" class="chip-btn" [title]="i18n.t('preview.setIn')" (click)="store.setInMarker()">I</button>
          <button type="button" class="chip-btn" [title]="i18n.t('preview.setOut')" (click)="store.setOutMarker()">O</button>

          <button
            type="button"
            class="chip-btn"
            [class.active]="store.showCheckerboard()"
            [title]="i18n.t('preview.checker')"
            (click)="store.showCheckerboard.update((v) => !v)"
          >
            <app-icon name="grid" [size]="13" />
          </button>

          <button
            type="button"
            class="chip-btn"
            [class.active-warn]="store.bypassColorGrade()"
            [title]="i18n.t('preview.bypass')"
            (click)="store.bypassColorGrade.update((v) => !v)"
          >
            <app-icon name="contrast" [size]="13" />
          </button>

          <select
            class="studio-select scale-select"
            [attr.aria-label]="i18n.t('preview.scale')"
            [value]="previewScale()"
            (change)="onScaleChange($event)"
          >
            <option value="1">1× Full</option>
            <option value="0.5">1/2</option>
            <option value="0.25">1/4</option>
          </select>
        </div>
      </div>
    </section>
  `,
  styles: `
    :host {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
    }
    .viewport-shell {
      flex: 1;
      min-width: 0;
      min-height: 0;
      display: flex;
      flex-direction: column;
      background: #080b10;
    }
    .stage-area {
      flex: 1;
      min-height: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 16px;
      overflow: hidden;
    }
    .canvas-frame {
      position: relative;
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: 100%;
      border-radius: 6px;
      overflow: hidden;
      border: 1px solid var(--border-strong);
      box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);
      background: #000;
    }
    .gl-canvas {
      display: block;
      width: 100%;
      height: 100%;
    }
    .subtitle-overlay {
      position: absolute;
      left: 8%;
      right: 8%;
      bottom: 7%;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 2px;
      pointer-events: none;
    }
    .subtitle-line {
      background: rgba(8, 10, 14, 0.78);
      color: #fff;
      padding: 4px 12px;
      border-radius: 4px;
      font-size: clamp(12px, 1.4vw, 18px);
      font-weight: 500;
      text-align: center;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
      white-space: pre-wrap;
    }
    .empty-hint {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      color: var(--text-muted);
      font-size: 13px;
      pointer-events: none;
    }
    .bypass-chip {
      position: absolute;
      top: 10px;
      right: 10px;
      padding: 2px 8px;
      border-radius: 4px;
      background: var(--cinema);
      color: #161005;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .transport-bar {
      height: 44px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 14px;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
      gap: 12px;
    }
    .time-group {
      display: flex;
      align-items: baseline;
      gap: 8px;
      min-width: 170px;
    }
    .timecode {
      font-family: var(--font-mono);
      font-size: 14px;
      font-weight: 700;
      color: var(--accent);
      letter-spacing: 0.04em;
    }
    .frame-readout {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-secondary);
    }
    .playback-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .t-btn {
      width: 30px;
      height: 28px;
      border: 1px solid var(--border-subtle);
      border-radius: 5px;
      background: var(--bg-surface);
      color: var(--text-primary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .t-btn:hover {
      background: var(--bg-surface-hover);
    }
    .t-btn.play-main {
      width: 38px;
      background: var(--accent);
      color: var(--accent-text);
      border-color: var(--accent);
    }
    .t-btn.play-main:hover {
      background: var(--accent-hover);
    }
    .view-group {
      display: flex;
      align-items: center;
      gap: 5px;
    }
    .chip-btn {
      height: 26px;
      min-width: 26px;
      padding: 0 6px;
      border: 1px solid var(--border-subtle);
      border-radius: 4px;
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .chip-btn.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent);
    }
    .chip-btn.active-warn {
      background: var(--cinema-dim);
      border-color: var(--cinema-border);
      color: var(--cinema);
    }
    .scale-select {
      height: 26px;
      padding: 0 6px;
      font-size: 11px;
    }
  `,
})
export class PreviewViewportComponent implements AfterViewInit, OnDestroy {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  private readonly cache = inject(MediaCacheService);
  private readonly audio = inject(AudioPlaybackService);
  private readonly ipc = inject(CinetyrIpcService);
  private readonly settings = inject(SettingsService);

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('glCanvas');
  private compositor: WebGlCompositor | null = null;
  private rafId: number | null = null;
  private playStartTime = 0;
  private playStartFrame = 0;
  private demoCanvasCache = new Map<string, ImageBitmap>();

  readonly previewScale = signal<number>(this.settings.settings().previewScale);

  readonly aspectRatio = computed(() => {
    const p = this.store.project();
    return p ? `${p.settings.width} / ${p.settings.height}` : '16 / 9';
  });

  readonly timecode = computed(() => {
    const p = this.store.project();
    return formatTimecode(this.store.currentFrame(), p?.settings.fps ?? 24);
  });

  readonly activeSubtitles = computed(() => {
    const p = this.store.project();
    const frame = this.store.currentFrame();
    if (!p) return [];
    return p.subtitles.filter((s) => {
      const trk = p.tracks.find((t) => t.id === s.trackId);
      return (trk?.visible ?? true) && frame >= s.startFrame && frame < s.endFrame;
    });
  });

  constructor() {
    effect(() => {
      // Re-render whenever project, frame, checkerboard, bypass, or scale changes
      this.store.project();
      this.store.currentFrame();
      this.store.showCheckerboard();
      this.store.bypassColorGrade();
      this.previewScale();
      this.renderCurrentFrame();
    });

    effect(() => {
      const playing = this.store.isPlaying();
      if (playing) {
        this.startLoop();
      } else {
        this.stopLoop();
      }
    });
  }

  ngAfterViewInit(): void {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;
    try {
      this.compositor = new WebGlCompositor(canvas);
    } catch {
      this.compositor = null;
    }
    this.renderCurrentFrame();
  }

  ngOnDestroy(): void {
    this.stopLoop();
    this.compositor?.dispose();
    for (const bm of this.demoCanvasCache.values()) {
      try { bm.close(); } catch { /* ignore */ }
    }
    this.demoCanvasCache.clear();
  }

  onScaleChange(event: Event): void {
    const val = Number((event.target as HTMLSelectElement).value) as 1 | 0.5 | 0.25;
    this.previewScale.set(val);
    this.settings.update({ previewScale: val });
  }

  togglePlay(): void {
    if (this.store.isPlaying()) {
      this.store.isPlaying.set(false);
    } else {
      const total = this.store.totalFrames();
      if (total > 0 && this.store.currentFrame() >= total - 1) {
        this.store.currentFrame.set(0);
      }
      this.store.isPlaying.set(true);
    }
  }

  seekTo(frame: number): void {
    this.store.isPlaying.set(false);
    this.store.currentFrame.set(Math.max(0, Math.round(frame)));
  }

  step(delta: number): void {
    this.store.isPlaying.set(false);
    this.store.currentFrame.set(Math.max(0, this.store.currentFrame() + delta));
  }

  private startLoop(): void {
    this.stopLoop();
    const proj = this.store.project();
    if (!proj) return;
    this.playStartTime = performance.now();
    this.playStartFrame = this.store.currentFrame();
    if (this.ipc.isDesktop) {
      void this.audio.playFrom(proj, this.playStartFrame);
    }

    const tick = () => {
      if (!this.store.isPlaying()) return;
      const p = this.store.project();
      if (!p) return;
      const fps = Math.max(1, p.settings.fps);
      const elapsedSec = (performance.now() - this.playStartTime) / 1000;
      const nextFrame = this.playStartFrame + Math.floor(elapsedSec * fps);
      const end = Math.max(1, this.store.totalFrames());
      if (nextFrame >= end) {
        this.store.currentFrame.set(0);
        this.playStartTime = performance.now();
        this.playStartFrame = 0;
        if (this.ipc.isDesktop) {
          void this.audio.playFrom(p, 0);
        }
      } else if (nextFrame !== this.store.currentFrame()) {
        this.store.currentFrame.set(nextFrame);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.audio.stop();
  }

  private resolveFramePath(asset: MediaAsset, clip: Clip, frame: number, projectFps: number): string | null {
    if (asset.kind === 'staticImage') {
      return asset.filePath;
    }
    if (asset.kind !== 'imageSequence' || asset.frameFiles.length === 0) {
      return null;
    }
    const localProjFrame = Math.max(0, frame - clip.startFrame + clip.trimStartFrames);
    const srcFps = asset.interpretedFps > 0 ? asset.interpretedFps : projectFps;
    const seqOffset = Math.floor((localProjFrame / Math.max(1, projectFps)) * srcFps);

    if (asset.missingPolicy === 'skip') {
      const idx = Math.min(asset.frameFiles.length - 1, seqOffset);
      return asset.frameFiles[idx]?.path ?? null;
    }
    const targetIdx = asset.startIndex + seqOffset;
    const exact = asset.frameFiles.find((f) => f.index === targetIdx);
    if (exact) return exact.path;
    if (asset.missingPolicy === 'transparent') return null;

    // Hold previous valid frame
    let prev = asset.frameFiles[0];
    for (const f of asset.frameFiles) {
      if (f.index <= targetIdx) prev = f;
      else break;
    }
    return prev.path;
  }

  private effectiveOpacity(clip: Clip, frame: number): number {
    let op = clip.opacity;
    const local = frame - clip.startFrame;
    if (clip.fadeInFrames > 0 && local < clip.fadeInFrames) {
      op *= Math.max(0, local / clip.fadeInFrames);
    }
    const fromEnd = clip.startFrame + clip.durationFrames - frame;
    if (clip.fadeOutFrames > 0 && fromEnd < clip.fadeOutFrames) {
      op *= Math.max(0, fromEnd / clip.fadeOutFrames);
    }
    return op;
  }

  private renderCurrentFrame(): void {
    const canvas = this.canvasRef()?.nativeElement;
    const proj = this.store.project();
    if (!canvas || !proj) return;

    const scale = this.previewScale();
    const w = Math.max(2, Math.round(proj.settings.width * scale));
    const h = Math.max(2, Math.round(proj.settings.height * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const frame = this.store.currentFrame();
    const visibleTracks = new Map<string, number>();
    for (const t of proj.tracks) {
      if (t.kind === 'video' && t.visible) {
        visibleTracks.set(t.id, t.zIndex);
      }
    }

    const activeClips = proj.clips
      .filter((c) => visibleTracks.has(c.trackId) && frame >= c.startFrame && frame < c.startFrame + c.durationFrames)
      .sort((a, b) => (visibleTracks.get(a.trackId) ?? 0) - (visibleTracks.get(b.trackId) ?? 0));

    const layers: CompositorLayerInput[] = [];
    const prefetchPaths: string[] = [];

    for (const clip of activeClips) {
      const asset = proj.assets.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind === 'audioFile') continue;

      const absPath = this.resolveFramePath(asset, clip, frame, proj.settings.fps);
      if (absPath && this.ipc.isDesktop) {
        let bm = this.cache.getCached(absPath);
        if (!bm) {
          void this.cache.load(absPath).then(() => this.renderCurrentFrame());
        } else {
          layers.push({
            bitmap: bm,
            opacity: this.effectiveOpacity(clip, frame),
            fitMode: clip.fitMode,
            transform: clip.transform,
            blendMode: clip.blendMode,
            colorGrade: clip.colorGrade,
            bypassColor: this.store.bypassColorGrade(),
          });
        }
        // Prefetch next 3 frames
        for (let k = 1; k <= 3; k++) {
          const nextP = this.resolveFramePath(asset, clip, frame + k, proj.settings.fps);
          if (nextP) prefetchPaths.push(nextP);
        }
      } else if (asset.demoColor) {
        // Synthetic frame preview in browser demo mode
        this.renderDemoFrame(canvas, w, h, activeClips, proj.assets, frame, proj.settings.backgroundColor);
        return;
      }
    }

    if (prefetchPaths.length > 0) {
      this.cache.prefetch(prefetchPaths);
    }

    if (this.compositor) {
      this.compositor.render(
        w,
        h,
        proj.settings.backgroundColor,
        this.store.showCheckerboard(),
        layers,
      );
    }
  }

  private renderDemoFrame(
    canvas: HTMLCanvasElement,
    w: number,
    h: number,
    activeClips: Clip[],
    assets: MediaAsset[],
    frame: number,
    bgColor: string,
  ): void {
    // Draw demo layers using WebGL2 by uploading small cached procedural canvases
    if (!this.compositor || typeof createImageBitmap === 'undefined') return;
    const layers: CompositorLayerInput[] = [];
    for (const clip of activeClips) {
      const asset = assets.find((a) => a.id === clip.assetId);
      if (!asset || asset.kind === 'audioFile' || !asset.demoColor) continue;
      const key = `${asset.id}_${frame % 120}`;
      const existing = this.demoCanvasCache.get(key);
      if (existing) {
        layers.push({
          bitmap: existing,
          opacity: this.effectiveOpacity(clip, frame),
          fitMode: clip.fitMode,
          transform: clip.transform,
          blendMode: clip.blendMode,
          colorGrade: clip.colorGrade,
          bypassColor: this.store.bypassColorGrade(),
        });
      } else {
        const off = document.createElement('canvas');
        off.width = 640;
        off.height = 360;
        const ctx = off.getContext('2d');
        if (ctx) {
          if (asset.id === 'ast_demo_bg') {
            const g = ctx.createLinearGradient(0, 0, 0, 360);
            g.addColorStop(0, '#0f1b33');
            g.addColorStop(0.7, '#1d2d4e');
            g.addColorStop(1, '#111827');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 640, 360);
            ctx.fillStyle = 'rgba(245, 158, 11, 0.25)';
            ctx.beginPath();
            ctx.arc(480, 100, 44, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#0c1220';
            ctx.fillRect(0, 260, 640, 100);
            ctx.fillRect(140, 150, 90, 110);
            ctx.fillRect(210, 120, 45, 140);
            ctx.fillRect(310, 165, 120, 95);
          } else {
            const x = 140 + ((frame - clip.startFrame) * 3.8) % 360;
            const g = ctx.createRadialGradient(x, 200, 10, x, 200, 110);
            g.addColorStop(0, 'rgba(56, 217, 169, 0.95)');
            g.addColorStop(0.5, 'rgba(56, 217, 169, 0.35)');
            g.addColorStop(1, 'rgba(56, 217, 169, 0)');
            ctx.fillStyle = g;
            ctx.fillRect(0, 0, 640, 360);
            ctx.fillStyle = '#e6edf3';
            ctx.beginPath();
            ctx.arc(x, 185, 22, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#38d9a9';
            ctx.fillRect(x - 16, 210, 32, 62);
          }
          void createImageBitmap(off).then((bm) => {
            if (this.demoCanvasCache.size > 48) {
              const firstKey = this.demoCanvasCache.keys().next().value;
              if (firstKey) {
                this.demoCanvasCache.get(firstKey)?.close();
                this.demoCanvasCache.delete(firstKey);
              }
            }
            this.demoCanvasCache.set(key, bm);
            this.renderCurrentFrame();
          });
        }
      }
    }
    this.compositor.render(w, h, bgColor, this.store.showCheckerboard(), layers);
  }
}
