import { ChangeDetectionStrategy, Component, inject, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { SettingsService } from '../../core/services/settings.service';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-welcome-screen',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="welcome-wrap studio-scroll">
      <section class="hero">
        <img src="icon.svg" width="76" height="76" alt="Cinetyr" class="hero-icon" />
        <div class="hero-copy">
          <h1>{{ i18n.t('welcome.title') }}</h1>
          <p>{{ i18n.t('welcome.subtitle') }}</p>
        </div>
      </section>

      <section class="actions-grid">
        <button type="button" class="action-card primary" (click)="newProject.emit()">
          <span class="card-icon"><app-icon name="plus" [size]="20" /></span>
          <span class="card-title">{{ i18n.t('welcome.newProject') }}</span>
          <span class="card-desc">{{ i18n.t('welcome.newProjectDesc') }}</span>
        </button>

        <button type="button" class="action-card" (click)="openProject.emit()">
          <span class="card-icon"><app-icon name="folder" [size]="20" /></span>
          <span class="card-title">{{ i18n.t('welcome.openProject') }}</span>
          <span class="card-desc">{{ i18n.t('welcome.openProjectDesc') }}</span>
        </button>

        <button type="button" class="action-card cinema" (click)="importCelari.emit()">
          <span class="card-icon"><app-icon name="film" [size]="20" /></span>
          <span class="card-title">{{ i18n.t('welcome.importCelari') }}</span>
          <span class="card-desc">{{ i18n.t('welcome.importCelariDesc') }}</span>
        </button>

        <button type="button" class="action-card" (click)="openDemo.emit()">
          <span class="card-icon"><app-icon name="sparkles" [size]="20" /></span>
          <span class="card-title">{{ i18n.t('welcome.openDemo') }}</span>
          <span class="card-desc">{{ i18n.t('welcome.openDemoDesc') }}</span>
        </button>
      </section>

      <section class="lower-grid">
        <div class="panel">
          <h2>{{ i18n.t('welcome.presets') }}</h2>
          <div class="preset-list">
            @for (preset of presets; track preset.label) {
              <button
                type="button"
                class="preset-row"
                (click)="quickPreset.emit({ name: preset.label, width: preset.w, height: preset.h, fps: preset.fps })"
              >
                <span class="preset-name">{{ preset.label }}</span>
                <span class="preset-meta">{{ preset.w }}×{{ preset.h }} · {{ preset.fps }} fps</span>
              </button>
            }
          </div>
        </div>

        <div class="panel">
          <h2>{{ i18n.t('welcome.recent') }}</h2>
          @if (settings.recentProjects().length === 0) {
            <p class="empty-msg">{{ i18n.t('welcome.noRecent') }}</p>
          } @else {
            <div class="preset-list">
              @for (item of settings.recentProjects(); track item.path) {
                <button type="button" class="preset-row" (click)="openRecent.emit(item.path)">
                  <span class="preset-name">{{ item.name }}</span>
                  <span class="preset-meta path">{{ item.path }}</span>
                </button>
              }
            </div>
          }
        </div>
      </section>
    </main>
  `,
  styles: `
    :host {
      flex: 1;
      min-height: 0;
      display: flex;
      flex-direction: column;
    }
    .welcome-wrap {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 28px;
      padding: 36px 24px;
      overflow-y: auto;
      background:
        radial-gradient(ellipse at 20% 20%, rgba(56, 217, 169, 0.08), transparent 55%),
        radial-gradient(ellipse at 80% 80%, rgba(245, 158, 11, 0.08), transparent 55%),
        var(--bg-app);
    }
    .hero {
      display: flex;
      align-items: center;
      gap: 18px;
      max-width: 820px;
      width: 100%;
    }
    .hero-icon {
      filter: drop-shadow(0 12px 24px rgba(0, 0, 0, 0.5));
    }
    .hero-copy h1 {
      margin: 0 0 6px;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .hero-copy p {
      margin: 0;
      color: var(--text-secondary);
      font-size: 14px;
    }
    .actions-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 12px;
      max-width: 820px;
      width: 100%;
    }
    .action-card {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 8px;
      padding: 16px;
      border-radius: var(--radius-lg);
      background: var(--bg-panel);
      border: 1px solid var(--border-subtle);
      text-align: left;
      transition: transform 120ms ease, border-color 120ms ease, background 120ms ease;
    }
    .action-card:hover {
      background: var(--bg-surface);
      border-color: var(--border-strong);
      transform: translateY(-2px);
    }
    .action-card.primary {
      border-color: var(--accent-border);
      background: linear-gradient(180deg, rgba(56, 217, 169, 0.09), var(--bg-panel));
    }
    .action-card.cinema {
      border-color: var(--cinema-border);
      background: linear-gradient(180deg, rgba(245, 158, 11, 0.09), var(--bg-panel));
    }
    .card-icon {
      width: 36px;
      height: 36px;
      border-radius: 8px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: var(--bg-surface);
      color: var(--accent);
    }
    .action-card.cinema .card-icon {
      color: var(--cinema);
    }
    .card-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-primary);
    }
    .card-desc {
      font-size: 11.5px;
      color: var(--text-secondary);
    }
    .lower-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 14px;
      max-width: 820px;
      width: 100%;
    }
    .panel {
      background: var(--bg-panel);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      padding: 14px 16px;
    }
    .panel h2 {
      margin: 0 0 10px;
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--text-secondary);
    }
    .preset-list {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .preset-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 8px 10px;
      border-radius: var(--radius-sm);
      border: 1px solid transparent;
      background: var(--bg-surface);
      font-size: 12px;
    }
    .preset-row:hover {
      border-color: var(--accent-border);
      background: var(--bg-surface-hover);
    }
    .preset-name {
      font-weight: 600;
      color: var(--text-primary);
    }
    .preset-meta {
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .preset-meta.path {
      max-width: 180px;
    }
    .empty-msg {
      margin: 0;
      color: var(--text-muted);
      font-size: 12px;
    }
  `,
})
export class WelcomeScreenComponent {
  readonly i18n = inject(I18nService);
  readonly settings = inject(SettingsService);

  readonly newProject = output<void>();
  readonly openProject = output<void>();
  readonly importCelari = output<void>();
  readonly openDemo = output<void>();
  readonly openRecent = output<string>();
  readonly quickPreset = output<{ name: string; width: number; height: number; fps: number }>();

  readonly presets = [
    { label: 'HD Cinematic (24 fps)', w: 1920, h: 1080, fps: 24 },
    { label: 'HD Smooth (60 fps)', w: 1920, h: 1080, fps: 60 },
    { label: '720p Game Cutscene', w: 1280, h: 720, fps: 24 },
    { label: '4K Master (24 fps)', w: 3840, h: 2160, fps: 24 },
    { label: 'Vertical Reel (9:16)', w: 1080, h: 1920, fps: 30 },
  ];
}
