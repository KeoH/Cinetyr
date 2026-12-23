import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';
import { Clip, MediaAsset, SubtitleCue, Track } from '../../shared/models';

@Component({
  selector: 'app-timeline',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="timeline-shell">
      <div class="tl-toolbar">
        <div class="tl-group">
          <span class="tl-title">{{ i18n.t('timeline.title') }}</span>
          <button type="button" class="tb-btn" [disabled]="!store.selectedClip()" (click)="store.splitSelectedClip()">
            <app-icon name="split" [size]="12" /><span>{{ i18n.t('timeline.split') }}</span>
          </button>
          <button type="button" class="tb-btn" [disabled]="!store.selectedClip()" (click)="store.duplicateSelectedClip()">
            <app-icon name="copy" [size]="12" /><span>{{ i18n.t('timeline.duplicate') }}</span>
          </button>
          <button type="button" class="tb-btn danger" [disabled]="!store.selectedClip() && !store.selectedSubtitle()" (click)="store.deleteSelected()">
            <app-icon name="trash" [size]="12" /><span>{{ i18n.t('timeline.delete') }}</span>
          </button>
          <button type="button" class="tb-btn" (click)="store.addSubtitleCue()">
            <app-icon name="subtitle" [size]="12" /><span>{{ i18n.t('timeline.addSub') }}</span>
          </button>
        </div>

        <div class="tl-group">
          <button type="button" class="tb-btn" [class.active]="store.snapEnabled()" (click)="store.snapEnabled.update((v) => !v)">
            {{ i18n.t('timeline.snap') }}
          </button>
          <button type="button" class="tb-btn" (click)="store.addTrack('video')">{{ i18n.t('timeline.addVideo') }}</button>
          <button type="button" class="tb-btn" (click)="store.addTrack('audio')">{{ i18n.t('timeline.addAudio') }}</button>
          <button type="button" class="tb-btn" (click)="exportSrt.emit()">SRT ↓</button>
          <div class="zoom-box">
            <button type="button" class="z-btn" (click)="changeZoom(-1)">
              <app-icon name="zoom-out" [size]="12" />
            </button>
            <span class="z-val">{{ store.timelineZoom() }}px</span>
            <button type="button" class="z-btn" (click)="changeZoom(1)">
              <app-icon name="zoom-in" [size]="12" />
            </button>
          </div>
        </div>
      </div>

      <div class="tl-body studio-scroll">
        <div class="tl-headers">
          <div class="ruler-corner"></div>
          @for (track of orderedTracks(); track track.id) {
            <div class="track-header" [class.video]="track.kind === 'video'" [class.audio]="track.kind === 'audio'" [class.subtitle]="track.kind === 'subtitle'">
              <span class="track-name" [title]="track.name">{{ track.name }}</span>
              <div class="track-controls">
                @if (track.kind === 'video' || track.kind === 'subtitle') {
                  <button
                    type="button"
                    class="tc-btn"
                    [class.off]="!track.visible"
                    (click)="store.updateTrack(track.id, { visible: !track.visible })"
                  >
                    <app-icon [name]="track.visible ? 'eye' : 'eye-off'" [size]="11" />
                  </button>
                }
                @if (track.kind === 'audio') {
                  <button
                    type="button"
                    class="tc-btn"
                    [class.warn]="track.muted"
                    (click)="store.updateTrack(track.id, { muted: !track.muted })"
                  >
                    {{ i18n.t('timeline.mute') }}
                  </button>
                  <button
                    type="button"
                    class="tc-btn"
                    [class.solo]="track.solo"
                    (click)="store.updateTrack(track.id, { solo: !track.solo })"
                  >
                    {{ i18n.t('timeline.solo') }}
                  </button>
                }
                <button
                  type="button"
                  class="tc-btn"
                  [class.active]="track.locked"
                  (click)="store.updateTrack(track.id, { locked: !track.locked })"
                >
                  <app-icon name="lock" [size]="10" />
                </button>
              </div>
            </div>
          }
        </div>

        <div class="tl-lanes" [style.width.px]="timelineWidthPx()">
          <!-- Frame Ruler -->
          <div class="ruler" (pointerdown)="onRulerPointerDown($event)">
            @for (tick of rulerTicks(); track tick) {
              <div class="ruler-tick" [style.left.px]="tick * store.timelineZoom()">
                <span>{{ tick }}</span>
              </div>
            }
            @if (inOutStyle(); as range) {
              <div class="in-out-bar" [style.left.px]="range.left" [style.width.px]="range.width"></div>
            }
          </div>

          <!-- Lanes -->
          @for (track of orderedTracks(); track track.id) {
            <div class="lane" [class.locked]="track.locked" (pointerdown)="onLaneClick($event)">
              @if (track.kind === 'subtitle') {
                @for (cue of cuesForTrack(track.id); track cue.id) {
                  <div
                    class="sub-block"
                    [class.selected]="store.selectedSubtitleId() === cue.id"
                    [style.left.px]="cue.startFrame * store.timelineZoom()"
                    [style.width.px]="Math.max(18, (cue.endFrame - cue.startFrame) * store.timelineZoom())"
                    (pointerdown)="onSubtitlePointerDown($event, cue)"
                  >
                    <span class="clip-label">{{ cue.text }}</span>
                  </div>
                }
              } @else {
                @for (clip of clipsForTrack(track.id); track clip.id) {
                  <div
                    class="clip-block"
                    [class.audio]="track.kind === 'audio'"
                    [class.selected]="store.selectedClipId() === clip.id"
                    [style.left.px]="clip.startFrame * store.timelineZoom()"
                    [style.width.px]="Math.max(14, clip.durationFrames * store.timelineZoom())"
                    (pointerdown)="onClipPointerDown($event, clip, 'move')"
                  >
                    <div class="trim-handle left" (pointerdown)="onClipPointerDown($event, clip, 'trimL')"></div>
                    @if (track.kind === 'audio') {
                      <div class="waveform-strip">
                        @for (peak of waveformBars(clip.assetId); track $index) {
                          <span class="wf-bar" [style.height.%]="Math.max(10, peak * 100)"></span>
                        }
                      </div>
                    }
                    <span class="clip-label">{{ clip.name }}</span>
                    @if (clip.blendMode !== 'normal' && track.kind === 'video') {
                      <span class="clip-mode">{{ clip.blendMode }}</span>
                    }
                    <div class="trim-handle right" (pointerdown)="onClipPointerDown($event, clip, 'trimR')"></div>
                  </div>
                }
              }
            </div>
          }

          <!-- Playhead -->
          <div class="playhead" [style.left.px]="store.currentFrame() * store.timelineZoom()">
            <div class="playhead-head"></div>
          </div>
        </div>
      </div>
    </section>
  `,
  styles: `
    :host {
      display: flex;
      flex-shrink: 0;
      width: 100%;
    }
    .timeline-shell {
      width: 100%;
      height: 248px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-panel);
      border-top: 1px solid var(--border-subtle);
    }
    .tl-toolbar {
      height: 34px;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 10px;
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-surface);
    }
    .tl-group {
      display: flex;
      align-items: center;
      gap: 6px;
    }
    .tl-title {
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
      margin-right: 4px;
    }
    .tb-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      height: 24px;
      padding: 0 8px;
      border-radius: 4px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-panel);
      color: var(--text-secondary);
      font-size: 11px;
      font-weight: 600;
    }
    .tb-btn:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }
    .tb-btn.active {
      background: var(--accent-dim);
      border-color: var(--accent-border);
      color: var(--accent);
    }
    .tb-btn.danger:hover:not(:disabled) {
      border-color: var(--danger);
      color: #fca5a5;
    }
    .zoom-box {
      display: flex;
      align-items: center;
      gap: 4px;
      margin-left: 4px;
      padding: 0 4px;
      height: 24px;
      border-radius: 4px;
      background: var(--bg-input);
      border: 1px solid var(--border-subtle);
    }
    .z-btn {
      border: none;
      background: transparent;
      color: var(--text-secondary);
      display: inline-flex;
      padding: 2px;
    }
    .z-btn:hover {
      color: var(--text-primary);
    }
    .z-val {
      font-family: var(--font-mono);
      font-size: 10px;
      color: var(--text-muted);
      min-width: 28px;
      text-align: center;
    }
    .tl-body {
      flex: 1;
      display: flex;
      overflow: auto;
      min-height: 0;
    }
    .tl-headers {
      width: 158px;
      flex-shrink: 0;
      position: sticky;
      left: 0;
      z-index: 6;
      background: var(--bg-panel);
      border-right: 1px solid var(--border-strong);
    }
    .ruler-corner {
      height: 24px;
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-input);
    }
    .track-header {
      height: 44px;
      padding: 0 8px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      border-bottom: 1px solid var(--border-subtle);
      border-left: 3px solid var(--accent);
    }
    .track-header.audio {
      border-left-color: var(--indigo);
    }
    .track-header.subtitle {
      border-left-color: var(--cinema);
    }
    .track-name {
      font-size: 11px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .track-controls {
      display: flex;
      align-items: center;
      gap: 2px;
    }
    .tc-btn {
      width: 19px;
      height: 19px;
      padding: 0;
      border: 1px solid var(--border-subtle);
      border-radius: 3px;
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 9px;
      font-weight: 700;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .tc-btn.off { opacity: 0.45; }
    .tc-btn.warn { background: var(--danger-dim); color: #fca5a5; border-color: var(--danger); }
    .tc-btn.solo { background: var(--cinema-dim); color: var(--cinema); border-color: var(--cinema); }
    .tc-btn.active { background: var(--accent-dim); color: var(--accent); }
    .tl-lanes {
      position: relative;
      flex-shrink: 0;
      min-width: calc(100% - 158px);
      background: #0b0e14;
    }
    .ruler {
      height: 24px;
      position: relative;
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-input);
      cursor: ew-resize;
    }
    .ruler-tick {
      position: absolute;
      top: 0;
      bottom: 0;
      border-left: 1px solid var(--border-subtle);
      padding-left: 3px;
      font-family: var(--font-mono);
      font-size: 9.5px;
      color: var(--text-muted);
      display: flex;
      align-items: center;
      pointer-events: none;
    }
    .in-out-bar {
      position: absolute;
      bottom: 0;
      height: 4px;
      background: var(--cinema);
      opacity: 0.85;
      pointer-events: none;
    }
    .lane {
      height: 44px;
      position: relative;
      border-bottom: 1px solid rgba(35, 42, 59, 0.7);
      background: rgba(19, 23, 34, 0.45);
    }
    .lane.locked {
      opacity: 0.65;
    }
    .clip-block {
      position: absolute;
      top: 4px;
      bottom: 4px;
      border-radius: 5px;
      background: linear-gradient(180deg, rgba(56, 217, 169, 0.28), rgba(20, 184, 166, 0.16));
      border: 1px solid rgba(56, 217, 169, 0.6);
      display: flex;
      align-items: center;
      padding: 0 8px;
      overflow: hidden;
      cursor: grab;
    }
    .clip-block.audio {
      background: linear-gradient(180deg, rgba(99, 102, 241, 0.28), rgba(79, 70, 229, 0.16));
      border-color: rgba(129, 140, 248, 0.65);
    }
    .clip-block.selected {
      box-shadow: 0 0 0 2px var(--cinema);
      border-color: var(--cinema);
      z-index: 3;
    }
    .sub-block {
      position: absolute;
      top: 8px;
      bottom: 8px;
      border-radius: 4px;
      background: rgba(245, 158, 11, 0.22);
      border: 1px solid rgba(245, 158, 11, 0.65);
      display: flex;
      align-items: center;
      padding: 0 6px;
      overflow: hidden;
      cursor: grab;
    }
    .sub-block.selected {
      box-shadow: 0 0 0 2px var(--accent);
      z-index: 3;
    }
    .waveform-strip {
      position: absolute;
      inset: 2px 6px;
      display: flex;
      align-items: center;
      gap: 1px;
      opacity: 0.55;
      pointer-events: none;
    }
    .wf-bar {
      flex: 1;
      min-width: 1px;
      background: #a5b4fc;
      border-radius: 1px;
    }
    .clip-label {
      position: relative;
      z-index: 1;
      font-size: 10.5px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
    }
    .clip-mode {
      position: relative;
      z-index: 1;
      margin-left: auto;
      font-family: var(--font-mono);
      font-size: 9px;
      padding: 0 4px;
      border-radius: 3px;
      background: rgba(0, 0, 0, 0.45);
      color: var(--accent);
    }
    .trim-handle {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 6px;
      cursor: ew-resize;
      z-index: 2;
    }
    .trim-handle.left { left: 0; }
    .trim-handle.right { right: 0; }
    .trim-handle:hover {
      background: rgba(255, 255, 255, 0.35);
    }
    .playhead {
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2px;
      background: var(--cinema);
      z-index: 5;
      pointer-events: none;
    }
    .playhead-head {
      position: absolute;
      top: 0;
      left: -5px;
      width: 12px;
      height: 10px;
      background: var(--cinema);
      clip-path: polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%);
    }
  `,
})
export class TimelineComponent {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  readonly exportSrt = output<void>();

  protected readonly Math = Math;

  readonly orderedTracks = computed<Track[]>(() => {
    const p = this.store.project();
    if (!p) return [];
    const videos = p.tracks.filter((t) => t.kind === 'video').sort((a, b) => b.zIndex - a.zIndex);
    const subs = p.tracks.filter((t) => t.kind === 'subtitle');
    const audios = p.tracks.filter((t) => t.kind === 'audio');
    return [...videos, ...subs, ...audios];
  });

  readonly timelineFrames = computed(() => Math.max(240, this.store.totalFrames() + 120));

  readonly timelineWidthPx = computed(() => this.timelineFrames() * this.store.timelineZoom());

  readonly rulerTicks = computed(() => {
    const total = this.timelineFrames();
    const zoom = this.store.timelineZoom();
    const step = zoom >= 6 ? 12 : zoom >= 3 ? 24 : 48;
    const ticks: number[] = [];
    for (let f = 0; f <= total; f += step) {
      ticks.push(f);
    }
    return ticks;
  });

  readonly inOutStyle = computed(() => {
    const p = this.store.project();
    if (!p) return null;
    if (p.settings.inFrame === null && p.settings.outFrame === null) return null;
    const start = p.settings.inFrame ?? 0;
    const end = p.settings.outFrame ?? this.store.totalFrames();
    if (end <= start) return null;
    const z = this.store.timelineZoom();
    return { left: start * z, width: (end - start) * z };
  });

  clipsForTrack(trackId: string): Clip[] {
    return this.store.project()?.clips.filter((c) => c.trackId === trackId) ?? [];
  }

  cuesForTrack(trackId: string): SubtitleCue[] {
    return this.store.project()?.subtitles.filter((s) => s.trackId === trackId) ?? [];
  }

  waveformBars(assetId: string): number[] {
    const asset: MediaAsset | undefined = this.store.project()?.assets.find((a) => a.id === assetId);
    if (!asset || asset.kind !== 'audioFile' || asset.waveformPeaks.length === 0) {
      return [];
    }
    return asset.waveformPeaks.slice(0, 80);
  }

  changeZoom(delta: number): void {
    this.store.timelineZoom.update((z) => Math.max(1, Math.min(16, z + delta)));
  }

  private frameFromClientX(el: HTMLElement, clientX: number): number {
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, clientX - rect.left);
    return Math.round(x / this.store.timelineZoom());
  }

  onRulerPointerDown(event: PointerEvent): void {
    const ruler = event.currentTarget as HTMLElement;
    ruler.setPointerCapture(event.pointerId);
    this.store.isPlaying.set(false);
    this.store.currentFrame.set(this.frameFromClientX(ruler, event.clientX));

    const move = (e: PointerEvent) => {
      this.store.currentFrame.set(this.frameFromClientX(ruler, e.clientX));
    };
    const up = () => {
      ruler.removeEventListener('pointermove', move);
      ruler.removeEventListener('pointerup', up);
    };
    ruler.addEventListener('pointermove', move);
    ruler.addEventListener('pointerup', up);
  }

  onLaneClick(event: PointerEvent): void {
    if (event.target !== event.currentTarget) return;
    const lane = event.currentTarget as HTMLElement;
    this.store.isPlaying.set(false);
    this.store.currentFrame.set(this.frameFromClientX(lane, event.clientX));
    this.store.selectedClipId.set(null);
    this.store.selectedSubtitleId.set(null);
  }

  onClipPointerDown(event: PointerEvent, clip: Clip, mode: 'move' | 'trimL' | 'trimR'): void {
    event.stopPropagation();
    const track = this.store.project()?.tracks.find((t) => t.id === clip.trackId);
    this.store.selectedClipId.set(clip.id);
    this.store.selectedSubtitleId.set(null);
    if (track?.locked) return;

    const startX = event.clientX;
    const origStart = clip.startFrame;
    const origDur = clip.durationFrames;
    const origTrim = clip.trimStartFrames;
    const zoom = this.store.timelineZoom();

    const move = (e: PointerEvent) => {
      const df = Math.round((e.clientX - startX) / zoom);
      if (mode === 'move') {
        const snapped = this.store.snapFrame(Math.max(0, origStart + df), clip.id);
        this.store.updateClip(clip.id, { startFrame: snapped }, true);
      } else if (mode === 'trimR') {
        const snappedEnd = this.store.snapFrame(origStart + Math.max(1, origDur + df), clip.id);
        this.store.updateClip(clip.id, { durationFrames: Math.max(1, snappedEnd - origStart) }, true);
      } else {
        const delta = Math.max(-origStart, Math.min(origDur - 1, df));
        this.store.updateClip(
          clip.id,
          {
            startFrame: origStart + delta,
            durationFrames: origDur - delta,
            trimStartFrames: Math.max(0, origTrim + delta),
          },
          true,
        );
      }
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  onSubtitlePointerDown(event: PointerEvent, cue: SubtitleCue): void {
    event.stopPropagation();
    this.store.selectedSubtitleId.set(cue.id);
    this.store.selectedClipId.set(null);

    const startX = event.clientX;
    const origStart = cue.startFrame;
    const dur = Math.max(1, cue.endFrame - cue.startFrame);
    const zoom = this.store.timelineZoom();

    const move = (e: PointerEvent) => {
      const df = Math.round((e.clientX - startX) / zoom);
      const nextStart = Math.max(0, origStart + df);
      this.store.updateSubtitle(cue.id, { startFrame: nextStart, endFrame: nextStart + dur }, true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }
}
