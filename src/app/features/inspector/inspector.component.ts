import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';
import { BlendMode, ColorGrade, FitMode, MissingFramePolicy } from '../../shared/models';

type InspectorTab = 'clip' | 'color' | 'source' | 'project';
type ColorScalarKey = 'exposureEv' | 'brightness' | 'contrast' | 'saturation' | 'gamma' | 'temperature' | 'tint';

@Component({
  selector: 'app-inspector',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="inspector-shell">
      <div class="tab-bar">
        <button type="button" class="tab-btn" [class.active]="tab() === 'clip'" (click)="tab.set('clip')">{{ i18n.t('inspector.tabClip') }}</button>
        <button type="button" class="tab-btn" [class.active]="tab() === 'color'" (click)="tab.set('color')">{{ i18n.t('inspector.tabColor') }}</button>
        <button type="button" class="tab-btn" [class.active]="tab() === 'source'" (click)="tab.set('source')">{{ i18n.t('inspector.tabAsset') }}</button>
        <button type="button" class="tab-btn" [class.active]="tab() === 'project'" (click)="tab.set('project')">{{ i18n.t('inspector.tabProject') }}</button>
      </div>

      <div class="inspector-body studio-scroll">
        @if (tab() === 'project' && store.project(); as proj) {
          <div class="section">
            <label class="field">
              <span>{{ i18n.t('inspector.projectName') }}</span>
              <input class="studio-input" [value]="proj.name" (change)="onProjName($event)" />
            </label>
            <div class="grid-2">
              <label class="field">
                <span>W</span>
                <input type="number" class="studio-input" [value]="proj.settings.width" (change)="onProjNum('width', $event)" />
              </label>
              <label class="field">
                <span>H</span>
                <input type="number" class="studio-input" [value]="proj.settings.height" (change)="onProjNum('height', $event)" />
              </label>
            </div>
            <label class="field">
              <span>{{ i18n.t('inspector.fps') }}</span>
              <input type="number" class="studio-input" [value]="proj.settings.fps" (change)="onProjNum('fps', $event)" />
            </label>
            <label class="field">
              <span>{{ i18n.t('inspector.background') }}</span>
              <input type="color" class="studio-input color-inp" [value]="proj.settings.backgroundColor" (input)="onProjBg($event)" />
            </label>
            <label class="field">
              <span>{{ i18n.t('inspector.staticDuration') }}</span>
              <input type="number" class="studio-input" [value]="proj.settings.defaultStaticSeconds" (change)="onProjNum('defaultStaticSeconds', $event)" />
            </label>
          </div>
        } @else if (tab() === 'source' && store.selectedAsset(); as asset) {
          <div class="section">
            <div class="kv"><span>Name</span><strong>{{ asset.name }}</strong></div>
            <div class="kv"><span>Type</span><strong>{{ asset.kind }}</strong></div>
            @if (asset.kind === 'imageSequence') {
              <div class="kv"><span>Pattern</span><strong>{{ asset.pattern }}</strong></div>
              <div class="kv"><span>Range</span><strong>{{ asset.startIndex }}–{{ asset.endIndex }}</strong></div>
              <div class="kv"><span>Size</span><strong>{{ asset.width }}×{{ asset.height }} ({{ asset.colorType }})</strong></div>
              <div class="kv"><span>Missing</span><strong>{{ asset.missingFrames.length }}</strong></div>
              <label class="field">
                <span>{{ i18n.t('inspector.missingPolicy') }}</span>
                <select class="studio-select" [value]="asset.missingPolicy" (change)="onMissingPolicy(asset.id, $event)">
                  <option value="holdPrevious">{{ i18n.t('inspector.policyHold') }}</option>
                  <option value="transparent">{{ i18n.t('inspector.policyTransparent') }}</option>
                  <option value="skip">{{ i18n.t('inspector.policySkip') }}</option>
                </select>
              </label>
              <label class="field">
                <span>{{ i18n.t('inspector.interpretedFps') }}</span>
                <input type="number" step="0.5" min="1" class="studio-input" [value]="asset.interpretedFps" (change)="onInterpretedFps(asset.id, $event)" />
              </label>
            } @else if (asset.kind === 'staticImage') {
              <div class="kv"><span>Size</span><strong>{{ asset.width }}×{{ asset.height }}</strong></div>
              <div class="kv"><span>Format</span><strong>{{ asset.colorType }} {{ asset.bitDepth }}b</strong></div>
            } @else {
              <div class="kv"><span>Duration</span><strong>{{ asset.durationSecs.toFixed(2) }}s</strong></div>
              <div class="kv"><span>Sample Rate</span><strong>{{ asset.sampleRate }} Hz</strong></div>
              <div class="kv"><span>Channels</span><strong>{{ asset.channels }}</strong></div>
            }
          </div>
        } @else if (store.selectedSubtitle(); as cue) {
          <div class="section">
            <h3 class="sec-title">{{ i18n.t('inspector.subtitleText') }}</h3>
            <label class="field">
              <textarea class="studio-textarea" rows="3" [value]="cue.text" (input)="onSubText(cue.id, $event)"></textarea>
            </label>
            <div class="grid-2">
              <label class="field">
                <span>{{ i18n.t('inspector.startFrame') }}</span>
                <input type="number" class="studio-input" [value]="cue.startFrame" (change)="onSubNum(cue.id, 'startFrame', $event)" />
              </label>
              <label class="field">
                <span>{{ i18n.t('inspector.subtitleEnd') }}</span>
                <input type="number" class="studio-input" [value]="cue.endFrame" (change)="onSubNum(cue.id, 'endFrame', $event)" />
              </label>
            </div>
          </div>
        } @else if (store.selectedClip(); as clip) {
          @if (tab() === 'color') {
            <div class="section">
              <label class="switch-row">
                <span>{{ i18n.t('inspector.colorEnabled') }}</span>
                <input
                  type="checkbox"
                  class="studio-switch"
                  [checked]="clip.colorGrade.enabled"
                  (change)="onColorBool(clip.id, $event)"
                />
              </label>

              @for (ctrl of colorSliders; track ctrl.key) {
                <label class="slider-field">
                  <span class="sl-head">
                    <span>{{ i18n.t(ctrl.labelKey) }}</span>
                    <span class="sl-val">{{ colorVal(clip.colorGrade, ctrl.key).toFixed(2) }}</span>
                  </span>
                  <input
                    type="range"
                    [min]="ctrl.min"
                    [max]="ctrl.max"
                    [step]="ctrl.step"
                    [value]="colorVal(clip.colorGrade, ctrl.key)"
                    (input)="onColorNum(clip.id, ctrl.key, $event)"
                  />
                </label>
              }

              <button type="button" class="btn-secondary full" (click)="store.resetClipColorGrade(clip.id)">
                <app-icon name="refresh" [size]="12" /><span>{{ i18n.t('inspector.resetColor') }}</span>
              </button>
            </div>
          } @else {
            <div class="section">
              <h3 class="sec-title">{{ i18n.t('inspector.timing') }}</h3>
              <div class="grid-2">
                <label class="field">
                  <span>{{ i18n.t('inspector.startFrame') }}</span>
                  <input type="number" class="studio-input" [value]="clip.startFrame" (change)="onClipNum(clip.id, 'startFrame', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.duration') }}</span>
                  <input type="number" class="studio-input" [value]="clip.durationFrames" (change)="onClipNum(clip.id, 'durationFrames', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.fadeIn') }}</span>
                  <input type="number" class="studio-input" [value]="clip.fadeInFrames" (change)="onClipNum(clip.id, 'fadeInFrames', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.fadeOut') }}</span>
                  <input type="number" class="studio-input" [value]="clip.fadeOutFrames" (change)="onClipNum(clip.id, 'fadeOutFrames', $event)" />
                </label>
              </div>
            </div>

            <div class="section">
              <h3 class="sec-title">{{ i18n.t('inspector.transform') }}</h3>
              <label class="slider-field">
                <span class="sl-head">
                  <span>{{ i18n.t('inspector.opacity') }}</span>
                  <span class="sl-val">{{ Math.round(clip.opacity * 100) }}%</span>
                </span>
                <input type="range" min="0" max="1" step="0.01" [value]="clip.opacity" (input)="onClipRange(clip.id, 'opacity', $event)" />
              </label>

              <div class="grid-2">
                <label class="field">
                  <span>{{ i18n.t('inspector.blendMode') }}</span>
                  <select class="studio-select" [value]="clip.blendMode" (change)="onBlendMode(clip.id, $event)">
                    <option value="normal">Normal</option>
                    <option value="multiply">Multiply</option>
                    <option value="screen">Screen</option>
                    <option value="add">Add</option>
                    <option value="overlay">Overlay</option>
                  </select>
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.fitMode') }}</span>
                  <select class="studio-select" [value]="clip.fitMode" (change)="onFitMode(clip.id, $event)">
                    <option value="contain">Contain / Fit</option>
                    <option value="cover">Cover / Fill</option>
                    <option value="original">Original</option>
                  </select>
                </label>
              </div>

              <div class="grid-2">
                <label class="field">
                  <span>{{ i18n.t('inspector.posX') }}</span>
                  <input type="number" class="studio-input" [value]="clip.transform.x" (change)="onTfNum(clip.id, 'x', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.posY') }}</span>
                  <input type="number" class="studio-input" [value]="clip.transform.y" (change)="onTfNum(clip.id, 'y', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.scaleX') }}</span>
                  <input type="number" step="0.05" class="studio-input" [value]="clip.transform.scaleX" (change)="onTfNum(clip.id, 'scaleX', $event)" />
                </label>
                <label class="field">
                  <span>{{ i18n.t('inspector.scaleY') }}</span>
                  <input type="number" step="0.05" class="studio-input" [value]="clip.transform.scaleY" (change)="onTfNum(clip.id, 'scaleY', $event)" />
                </label>
              </div>
              <label class="field">
                <span>{{ i18n.t('inspector.rotation') }}</span>
                <input type="number" step="1" class="studio-input" [value]="clip.transform.rotationDeg" (change)="onTfNum(clip.id, 'rotationDeg', $event)" />
              </label>
            </div>

            <div class="section">
              <h3 class="sec-title">{{ i18n.t('inspector.audio') }}</h3>
              <label class="slider-field">
                <span class="sl-head">
                  <span>{{ i18n.t('inspector.gainDb') }}</span>
                  <span class="sl-val">{{ clip.gainDb.toFixed(1) }} dB</span>
                </span>
                <input type="range" min="-60" max="12" step="0.5" [value]="clip.gainDb" (input)="onClipRange(clip.id, 'gainDb', $event)" />
              </label>
              <label class="slider-field">
                <span class="sl-head">
                  <span>{{ i18n.t('inspector.pan') }}</span>
                  <span class="sl-val">{{ clip.pan.toFixed(2) }}</span>
                </span>
                <input type="range" min="-1" max="1" step="0.05" [value]="clip.pan" (input)="onClipRange(clip.id, 'pan', $event)" />
              </label>
            </div>
          }
        } @else {
          <p class="empty-msg">{{ i18n.t('inspector.noSelection') }}</p>
        }
      </div>
    </aside>
  `,
  styles: `
    :host {
      display: flex;
      flex-shrink: 0;
      min-height: 0;
    }
    .inspector-shell {
      width: 286px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-panel);
      border-left: 1px solid var(--border-subtle);
      min-height: 0;
    }
    .tab-bar {
      height: 32px;
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      border-bottom: 1px solid var(--border-subtle);
      background: var(--bg-surface);
    }
    .tab-btn {
      border: none;
      border-bottom: 2px solid transparent;
      background: transparent;
      color: var(--text-secondary);
      font-size: 11px;
      font-weight: 600;
    }
    .tab-btn.active {
      color: var(--accent);
      border-bottom-color: var(--accent);
      background: rgba(56, 217, 169, 0.06);
    }
    .inspector-body {
      flex: 1;
      overflow-y: auto;
      padding: 12px;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .section {
      display: flex;
      flex-direction: column;
      gap: 10px;
      padding-bottom: 12px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .section:last-child {
      border-bottom: none;
    }
    .sec-title {
      margin: 0;
      font-size: 10.5px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
    }
    .grid-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }
    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 11px;
      color: var(--text-secondary);
    }
    .color-inp {
      height: 30px;
      padding: 2px;
    }
    .slider-field {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 11px;
      color: var(--text-secondary);
    }
    .sl-head {
      display: flex;
      justify-content: space-between;
    }
    .sl-val {
      font-family: var(--font-mono);
      color: var(--text-primary);
    }
    .switch-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-primary);
    }
    .kv {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      color: var(--text-secondary);
    }
    .kv strong {
      color: var(--text-primary);
      font-family: var(--font-mono);
      text-align: right;
      word-break: break-all;
    }
    .full {
      width: 100%;
    }
    .empty-msg {
      margin: 24px 8px;
      text-align: center;
      font-size: 12px;
      color: var(--text-muted);
    }
  `,
})
export class InspectorComponent {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  readonly tab = signal<InspectorTab>('clip');
  protected readonly Math = Math;

  readonly colorSliders: Array<{ key: ColorScalarKey; labelKey: string; min: number; max: number; step: number }> = [
    { key: 'exposureEv', labelKey: 'inspector.exposure', min: -3, max: 3, step: 0.05 },
    { key: 'brightness', labelKey: 'inspector.brightness', min: -1, max: 1, step: 0.02 },
    { key: 'contrast', labelKey: 'inspector.contrast', min: 0, max: 2.5, step: 0.02 },
    { key: 'saturation', labelKey: 'inspector.saturation', min: 0, max: 2.5, step: 0.02 },
    { key: 'gamma', labelKey: 'inspector.gamma', min: 0.2, max: 3, step: 0.02 },
    { key: 'temperature', labelKey: 'inspector.temperature', min: -1, max: 1, step: 0.02 },
    { key: 'tint', labelKey: 'inspector.tint', min: -1, max: 1, step: 0.02 },
  ];

  colorVal(cg: ColorGrade, key: ColorScalarKey): number {
    return cg[key];
  }

  onClipNum(id: string, key: 'startFrame' | 'durationFrames' | 'fadeInFrames' | 'fadeOutFrames', ev: Event): void {
    const val = Math.max(0, Number((ev.target as HTMLInputElement).value) || 0);
    this.store.updateClip(id, { [key]: val });
  }

  onClipRange(id: string, key: 'opacity' | 'gainDb' | 'pan', ev: Event): void {
    const val = Number((ev.target as HTMLInputElement).value);
    this.store.updateClip(id, { [key]: val }, true);
  }

  onBlendMode(id: string, ev: Event): void {
    this.store.updateClip(id, { blendMode: (ev.target as HTMLSelectElement).value as BlendMode });
  }

  onFitMode(id: string, ev: Event): void {
    this.store.updateClip(id, { fitMode: (ev.target as HTMLSelectElement).value as FitMode });
  }

  onTfNum(id: string, key: 'x' | 'y' | 'scaleX' | 'scaleY' | 'rotationDeg', ev: Event): void {
    const val = Number((ev.target as HTMLInputElement).value) || 0;
    this.store.updateClipTransform(id, { [key]: val });
  }

  onColorBool(id: string, ev: Event): void {
    this.store.updateClipColorGrade(id, { enabled: (ev.target as HTMLInputElement).checked }, false);
  }

  onColorNum(id: string, key: string, ev: Event): void {
    const val = Number((ev.target as HTMLInputElement).value);
    this.store.updateClipColorGrade(id, { [key]: val }, true);
  }

  onMissingPolicy(assetId: string, ev: Event): void {
    this.store.setMissingPolicy(assetId, (ev.target as HTMLSelectElement).value as MissingFramePolicy);
  }

  onInterpretedFps(assetId: string, ev: Event): void {
    this.store.setInterpretedFps(assetId, Number((ev.target as HTMLInputElement).value) || 24);
  }

  onSubText(id: string, ev: Event): void {
    this.store.updateSubtitle(id, { text: (ev.target as HTMLTextAreaElement).value }, true);
  }

  onSubNum(id: string, key: 'startFrame' | 'endFrame', ev: Event): void {
    this.store.updateSubtitle(id, { [key]: Math.max(0, Number((ev.target as HTMLInputElement).value) || 0) });
  }

  onProjName(ev: Event): void {
    this.store.updateProjectSettings({}, (ev.target as HTMLInputElement).value);
  }

  onProjNum(key: 'width' | 'height' | 'fps' | 'defaultStaticSeconds', ev: Event): void {
    this.store.updateProjectSettings({ [key]: Math.max(1, Number((ev.target as HTMLInputElement).value) || 1) });
  }

  onProjBg(ev: Event): void {
    this.store.updateProjectSettings({ backgroundColor: (ev.target as HTMLInputElement).value });
  }
}
