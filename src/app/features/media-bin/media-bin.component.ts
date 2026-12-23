import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { CinetyrIpcService } from '../../core/services/cinetyr-ipc.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';
import { MediaAsset } from '../../shared/models';

@Component({
  selector: 'app-media-bin',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <aside class="media-bin" [class.drop-active]="dragHovering()">
      <header class="pane-header">
        <span class="pane-title">{{ i18n.t('media.title') }}</span>
        <span class="count-pill">{{ store.project()?.assets?.length ?? 0 }}</span>
      </header>

      <div class="import-bar">
        <button type="button" class="imp-btn" (click)="importFolder.emit()">
          <app-icon name="folder" [size]="13" /><span>{{ i18n.t('media.importFolder') }}</span>
        </button>
        <button type="button" class="imp-btn" (click)="importFiles.emit()">
          <app-icon name="image" [size]="13" /><span>{{ i18n.t('media.importFiles') }}</span>
        </button>
        <button type="button" class="imp-btn cinema" (click)="importCelari.emit()">
          <app-icon name="film" [size]="13" /><span>{{ i18n.t('media.importCelari') }}</span>
        </button>
        <button type="button" class="imp-btn" (click)="importSrt.emit()">
          <app-icon name="subtitle" [size]="13" /><span>{{ i18n.t('media.importSrt') }}</span>
        </button>
      </div>

      <div class="asset-list studio-scroll">
        @if ((store.project()?.assets?.length ?? 0) === 0) {
          <div class="empty-drop">
            <app-icon name="film" [size]="28" />
            <p>{{ i18n.t('media.empty') }}</p>
            <small>{{ i18n.t('media.dropHint') }}</small>
          </div>
        } @else {
          @for (asset of store.project()!.assets; track asset.id) {
            <div
              class="asset-card"
              [class.selected]="store.selectedAssetId() === asset.id"
              (click)="store.selectedAssetId.set(asset.id)"
              (dblclick)="store.addAssetToTimeline(asset.id)"
            >
              <div class="thumb-box" [class.checker-bg]="asset.kind !== 'audioFile'">
                @if (thumbUrl(asset); as url) {
                  <img [src]="url" [alt]="asset.name" class="thumb-img" />
                } @else if (asset.kind === 'audioFile') {
                  <app-icon name="audio" [size]="18" />
                } @else if (demoBg(asset); as bg) {
                  <div class="demo-swatch" [style.background]="bg"></div>
                } @else {
                  <app-icon [name]="asset.kind === 'imageSequence' ? 'film' : 'image'" [size]="18" />
                }
              </div>

              <div class="asset-meta">
                <div class="asset-name-row">
                  <span class="asset-name" [title]="asset.name">{{ asset.name }}</span>
                  <span class="kind-badge" [class.audio]="asset.kind === 'audioFile'">
                    {{ asset.kind === 'imageSequence' ? i18n.t('media.sequence') : asset.kind === 'audioFile' ? i18n.t('media.audio') : i18n.t('media.static') }}
                  </span>
                </div>

                <div class="asset-sub">
                  @if (asset.kind === 'imageSequence') {
                    <span>{{ asset.width }}×{{ asset.height }} · {{ asset.frameFiles.length || (asset.endIndex - asset.startIndex + 1) }}f · {{ asset.interpretedFps }}fps</span>
                  } @else if (asset.kind === 'staticImage') {
                    <span>{{ asset.width }}×{{ asset.height }} · {{ asset.colorType }}</span>
                  } @else {
                    <span>{{ asset.durationSecs.toFixed(2) }}s · {{ asset.sampleRate }}Hz</span>
                  }
                </div>

                <div class="badge-row">
                  @if (asset.kind === 'imageSequence' && asset.celariManifestPath) {
                    <span class="pill celari">{{ i18n.t('media.celariBadge') }}</span>
                  }
                  @if (asset.kind !== 'audioFile' && asset.hasAlpha) {
                    <span class="pill alpha">{{ i18n.t('media.alpha') }}</span>
                  }
                  @if (asset.kind === 'imageSequence' && asset.missingFrames.length > 0) {
                    <span class="pill warn" [title]="i18n.t('media.missingFrames', { count: asset.missingFrames.length })">
                      <app-icon name="warning" [size]="11" /> {{ asset.missingFrames.length }}
                    </span>
                  }
                  @if (asset.kind === 'imageSequence' && asset.heterogeneousDimensions) {
                    <span class="pill warn">{{ i18n.t('media.heteroDims') }}</span>
                  }
                </div>
              </div>

              <div class="card-actions">
                @if (asset.kind === 'imageSequence') {
                  <button
                    type="button"
                    class="mini-btn"
                    [title]="i18n.t('media.refresh')"
                    (click)="$event.stopPropagation(); refreshAsset.emit(asset)"
                  >
                    <app-icon name="refresh" [size]="12" />
                  </button>
                }
                <button
                  type="button"
                  class="mini-btn accent"
                  [title]="i18n.t('media.addToTimeline')"
                  (click)="$event.stopPropagation(); store.addAssetToTimeline(asset.id)"
                >
                  <app-icon name="plus" [size]="12" />
                </button>
              </div>
            </div>
          }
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
    .media-bin {
      width: 280px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      background: var(--bg-panel);
      border-right: 1px solid var(--border-subtle);
      min-height: 0;
    }
    .media-bin.drop-active {
      outline: 2px dashed var(--accent);
      outline-offset: -4px;
      background: rgba(56, 217, 169, 0.05);
    }
    .pane-header {
      height: 32px;
      padding: 0 12px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      border-bottom: 1px solid var(--border-subtle);
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
    }
    .count-pill {
      padding: 1px 6px;
      border-radius: 999px;
      background: var(--bg-surface);
      font-family: var(--font-mono);
      font-size: 10px;
    }
    .import-bar {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 4px;
      padding: 8px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .imp-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 6px 2px;
      border-radius: 5px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-surface);
      color: var(--text-secondary);
      font-size: 10px;
      font-weight: 600;
    }
    .imp-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
      border-color: var(--accent-border);
    }
    .imp-btn.cinema:hover {
      border-color: var(--cinema-border);
      color: var(--cinema);
    }
    .asset-list {
      flex: 1;
      overflow-y: auto;
      padding: 8px;
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .empty-drop {
      margin: auto 0;
      padding: 24px 14px;
      text-align: center;
      color: var(--text-muted);
      border: 1px dashed var(--border-strong);
      border-radius: var(--radius-md);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }
    .empty-drop p {
      margin: 0;
      font-size: 12px;
      color: var(--text-secondary);
    }
    .empty-drop small {
      font-size: 11px;
    }
    .asset-card {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px;
      border-radius: var(--radius-md);
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      cursor: pointer;
    }
    .asset-card:hover {
      background: var(--bg-surface-hover);
    }
    .asset-card.selected {
      border-color: var(--accent);
      background: var(--accent-dim);
    }
    .thumb-box {
      width: 48px;
      height: 36px;
      border-radius: 4px;
      overflow: hidden;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      background: var(--bg-input);
      color: var(--text-muted);
      border: 1px solid var(--border-subtle);
    }
    .thumb-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .demo-swatch {
      width: 100%;
      height: 100%;
    }
    .asset-meta {
      flex: 1;
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .asset-name-row {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .asset-name {
      flex: 1;
      min-width: 0;
      font-size: 11.5px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .kind-badge {
      font-size: 9px;
      font-family: var(--font-mono);
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 3px;
      background: var(--accent-dim);
      color: var(--accent);
    }
    .kind-badge.audio {
      background: var(--indigo-dim);
      color: #a5b4fc;
    }
    .asset-sub {
      font-size: 10px;
      font-family: var(--font-mono);
      color: var(--text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .badge-row {
      display: flex;
      flex-wrap: wrap;
      gap: 3px;
    }
    .pill {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 0 4px;
      border-radius: 3px;
      font-size: 9px;
      font-weight: 700;
    }
    .pill.celari {
      background: var(--cinema-dim);
      color: var(--cinema);
    }
    .pill.alpha {
      background: var(--info-dim);
      color: var(--info);
    }
    .pill.warn {
      background: var(--danger-dim);
      color: #fca5a5;
    }
    .card-actions {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }
    .mini-btn {
      width: 22px;
      height: 22px;
      border: 1px solid var(--border-subtle);
      border-radius: 4px;
      background: var(--bg-panel);
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .mini-btn:hover {
      background: var(--bg-surface-active);
      color: var(--text-primary);
    }
    .mini-btn.accent:hover {
      background: var(--accent);
      color: var(--accent-text);
      border-color: var(--accent);
    }
  `,
})
export class MediaBinComponent {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  readonly ipc = inject(CinetyrIpcService);

  readonly dragHovering = input<boolean>(false);

  readonly importFolder = output<void>();
  readonly importFiles = output<void>();
  readonly importCelari = output<void>();
  readonly importSrt = output<void>();
  readonly refreshAsset = output<MediaAsset>();

  thumbUrl(asset: MediaAsset): string {
    if (asset.kind === 'audioFile') return '';
    return this.ipc.mediaUrl(asset.thumbnailPath);
  }

  demoBg(asset: MediaAsset): string {
    if (asset.kind === 'audioFile') return '';
    return asset.demoColor ?? '';
  }
}
