import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { CinetyrIpcService } from '../../core/services/cinetyr-ipc.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';
import { ExportPreset, ExportProgressEvent, ExportResult, SpeedPreset, SubtitleMode } from '../../shared/models';

const PRESET_EXT: Record<ExportPreset, string> = {
  webH264Mp4: 'mp4',
  highCompressionH265: 'mp4',
  webAlphaVp9Webm: 'webm',
  masterProRes4444Mov: 'mov',
  divyrCinematicMp4: 'mp4',
};

@Component({
  selector: 'app-export-modal',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialogEl class="studio-dialog" aria-labelledby="export-title" (close)="onNativeClose()">
      <header class="dlg-header">
        <div class="dlg-title-group">
          <app-icon name="export" [size]="16" />
          <h1 id="export-title" class="dlg-title">{{ i18n.t('export.title') }}</h1>
        </div>
        <button type="button" class="close-btn" [disabled]="exporting()" [attr.aria-label]="i18n.t('common.close')" (click)="close()">
          <app-icon name="close" [size]="16" />
        </button>
      </header>

      <div class="dlg-body">
        <div class="path-row">
          <label class="field flex-1">
            <span>{{ i18n.t('export.outputPath') }}</span>
            <input class="studio-input" [value]="outputPath()" (input)="outputPath.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn-secondary browse-btn" [disabled]="exporting()" (click)="pickOutput()">
            {{ i18n.t('common.browse') }}
          </button>
        </div>

        <label class="field">
          <span>{{ i18n.t('export.preset') }}</span>
          <select class="studio-select" [value]="preset()" [disabled]="exporting()" (change)="onPresetChange($event)">
            <option value="webH264Mp4">{{ i18n.t('export.presetH264') }}</option>
            <option value="divyrCinematicMp4">{{ i18n.t('export.presetDivyr') }}</option>
            <option value="highCompressionH265">{{ i18n.t('export.presetH265') }}</option>
            <option value="webAlphaVp9Webm">{{ i18n.t('export.presetWebm') }}</option>
            <option value="masterProRes4444Mov">{{ i18n.t('export.presetProres') }}</option>
          </select>
        </label>

        <div class="grid-3">
          <label class="field">
            <span>{{ i18n.t('export.range') }}</span>
            <select class="studio-select" [disabled]="exporting()" (change)="useInOut.set($any($event.target).value === 'inout')">
              <option value="all">{{ i18n.t('export.rangeAll') }}</option>
              <option value="inout">{{ i18n.t('export.rangeInOut') }}</option>
            </select>
          </label>
          <label class="field">
            <span>{{ i18n.t('export.quality') }} ({{ crf() }})</span>
            <input type="range" min="12" max="32" step="1" [value]="crf()" [disabled]="exporting()" (input)="crf.set(+$any($event.target).value)" />
          </label>
          <label class="field">
            <span>{{ i18n.t('export.speed') }}</span>
            <select class="studio-select" [value]="speed()" [disabled]="exporting()" (change)="speed.set($any($event.target).value)">
              <option value="fast">{{ i18n.t('export.speedFast') }}</option>
              <option value="balanced">{{ i18n.t('export.speedBalanced') }}</option>
              <option value="maxCompression">{{ i18n.t('export.speedMax') }}</option>
            </select>
          </label>
        </div>

        <div class="grid-3">
          <label class="field">
            <span>{{ i18n.t('export.loudnorm') }}</span>
            <select class="studio-select" [disabled]="exporting() || omitAudio()" (change)="onLoudnorm($event)">
              <option value="off">{{ i18n.t('export.loudnormOff') }}</option>
              <option value="-14">-14 LUFS (Web)</option>
              <option value="-16">-16 LUFS (Mobile)</option>
            </select>
          </label>
          <label class="field">
            <span>{{ i18n.t('export.subtitles') }}</span>
            <select class="studio-select" [value]="subtitleMode()" [disabled]="exporting()" (change)="subtitleMode.set($any($event.target).value)">
              <option value="none">{{ i18n.t('export.subNone') }}</option>
              <option value="burnIn">{{ i18n.t('export.subBurn') }}</option>
              <option value="soft">{{ i18n.t('export.subSoft') }}</option>
            </select>
          </label>
          <label class="check-field">
            <input type="checkbox" [checked]="omitAudio()" [disabled]="exporting()" (change)="omitAudio.set($any($event.target).checked)" />
            <span>{{ i18n.t('export.omitAudio') }}</span>
          </label>
        </div>

        @if (exporting() && progress(); as prog) {
          <div class="progress-card">
            <div class="prog-top">
              <strong>{{ i18n.t('export.progress', { percent: prog.percent.toFixed(1) }) }}</strong>
            </div>
            <div class="bar-track"><div class="bar-fill" [style.width.%]="prog.percent"></div></div>
            <small>{{ i18n.t('export.stats', { current: prog.currentFrame, total: prog.totalFrames, fps: prog.fps.toFixed(1), speed: prog.speed, eta: prog.etaSecs.toFixed(0) }) }}</small>
          </div>
        }

        @if (lastResult(); as res) {
          @if (res.success) {
            <div class="status-card ok">
              <strong>{{ i18n.t('export.done') }}</strong>
              <small>{{ res.outputPath }}</small>
              <div class="status-actions">
                <button type="button" class="btn-secondary" (click)="ipc.revealInFolder(res.outputPath)">{{ i18n.t('export.openFolder') }}</button>
                <button type="button" class="btn-primary" (click)="ipc.openMediaFile(res.outputPath)">{{ i18n.t('export.playVideo') }}</button>
              </div>
            </div>
          } @else {
            <div class="status-card err">
              <strong>{{ i18n.t('export.errorTitle') }}</strong>
              <small>{{ res.error }}</small>
              @if (res.stderrLog || res.commandLine) {
                <details class="tech-log">
                  <summary>{{ i18n.t('export.showLog') }}</summary>
                  <pre>{{ res.commandLine }}&#10;&#10;{{ res.stderrLog }}</pre>
                </details>
              }
            </div>
          }
        }
      </div>

      <footer class="dlg-footer">
        @if (exporting()) {
          <button type="button" class="btn-danger" (click)="cancel()">{{ i18n.t('export.cancel') }}</button>
        } @else {
          <button type="button" class="btn-secondary" (click)="close()">{{ i18n.t('common.close') }}</button>
          <button type="button" class="btn-cinema" [disabled]="!outputPath().trim()" (click)="start()">
            <app-icon name="export" [size]="14" /><span>{{ i18n.t('export.start') }}</span>
          </button>
        }
      </footer>
    </dialog>
  `,
  styles: `
    .path-row { display: flex; align-items: flex-end; gap: 8px; }
    .flex-1 { flex: 1; }
    .browse-btn { height: 30px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--text-secondary); }
    .check-field { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-primary); padding-top: 18px; }
    .progress-card { padding: 10px 12px; border-radius: 6px; background: var(--bg-surface); border: 1px solid var(--border-strong); display: flex; flex-direction: column; gap: 6px; }
    .bar-track { height: 8px; border-radius: 999px; background: var(--bg-input); overflow: hidden; }
    .bar-fill { height: 100%; background: var(--accent); transition: width 120ms linear; }
    .status-card { padding: 12px; border-radius: 6px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
    .status-card.ok { background: var(--accent-dim); border: 1px solid var(--accent-border); }
    .status-card.err { background: var(--danger-dim); border: 1px solid rgba(239, 68, 68, 0.45); }
    .status-actions { display: flex; gap: 8px; margin-top: 4px; }
    .tech-log pre { max-height: 160px; overflow: auto; background: #07090d; padding: 8px; border-radius: 4px; font-size: 10px; font-family: var(--font-mono); white-space: pre-wrap; word-break: break-word; }
  `,
})
export class ExportModalComponent {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  readonly ipc = inject(CinetyrIpcService);
  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogEl');

  readonly outputPath = signal('');
  readonly preset = signal<ExportPreset>('webH264Mp4');
  readonly useInOut = signal(false);
  readonly crf = signal(18);
  readonly speed = signal<SpeedPreset>('balanced');
  readonly omitAudio = signal(false);
  readonly loudnormLufs = signal<number | null>(null);
  readonly subtitleMode = signal<SubtitleMode>('burnIn');

  readonly exporting = signal(false);
  readonly progress = signal<ExportProgressEvent | null>(null);
  readonly lastResult = signal<ExportResult | null>(null);

  open(): void {
    this.lastResult.set(null);
    this.progress.set(null);
    const p = this.store.project();
    if (p && !this.outputPath()) {
      const slug = p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_');
      this.outputPath.set(`${slug}.${PRESET_EXT[this.preset()]}`);
    }
    this.dialogRef()?.nativeElement.showModal();
  }

  close(): void {
    if (this.exporting()) return;
    this.dialogRef()?.nativeElement.close();
  }

  onNativeClose(): void {
    const d = this.dialogRef()?.nativeElement;
    if (d) d.returnValue = '';
  }

  onPresetChange(ev: Event): void {
    const p = (ev.target as HTMLSelectElement).value as ExportPreset;
    this.preset.set(p);
    const cur = this.outputPath();
    if (cur) {
      this.outputPath.set(cur.replace(/\.[^.]+$/, '') + `.${PRESET_EXT[p]}`);
    }
  }

  onLoudnorm(ev: Event): void {
    const v = (ev.target as HTMLSelectElement).value;
    this.loudnormLufs.set(v === 'off' ? null : Number(v));
  }

  async pickOutput(): Promise<void> {
    const p = this.store.project();
    const base = p ? p.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') : 'cinetyr_export';
    const picked = await this.ipc.pickExportOutput(base, PRESET_EXT[this.preset()]);
    if (picked) this.outputPath.set(picked);
  }

  async start(): Promise<void> {
    const proj = this.store.project();
    if (!proj) return;
    this.exporting.set(true);
    this.lastResult.set(null);
    this.progress.set({
      currentFrame: 0,
      totalFrames: Math.max(1, this.store.totalFrames()),
      percent: 0,
      fps: 0,
      speed: '0x',
      elapsedSecs: 0,
      etaSecs: 0,
      status: 'continue',
    });

    try {
      const res = await this.ipc.startExport(
        proj,
        {
          outputPath: this.outputPath(),
          preset: this.preset(),
          width: proj.settings.width,
          height: proj.settings.height,
          fps: proj.settings.fps,
          useInOutRange: this.useInOut(),
          backgroundColor: proj.settings.backgroundColor,
          rateControl: { mode: 'crf', value: this.crf() },
          speedPreset: this.speed(),
          omitAudio: this.omitAudio(),
          loudnormLufs: this.loudnormLufs(),
          subtitleMode: this.subtitleMode(),
        },
        (ev) => this.progress.set(ev),
      );
      this.lastResult.set(res);
    } catch (err) {
      this.lastResult.set({
        success: false,
        cancelled: false,
        outputPath: this.outputPath(),
        commandLine: '',
        stderrLog: String(err),
        elapsedSecs: 0,
        error: String(err),
      });
    } finally {
      this.exporting.set(false);
    }
  }

  async cancel(): Promise<void> {
    await this.ipc.cancelExport();
  }
}
