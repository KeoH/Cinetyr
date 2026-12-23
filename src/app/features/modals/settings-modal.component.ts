import { ChangeDetectionStrategy, Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { AppLanguage, I18nService } from '../../core/i18n/i18n.service';
import { CinetyrIpcService } from '../../core/services/cinetyr-ipc.service';
import { SettingsService } from '../../core/services/settings.service';
import { IconComponent } from '../../shared/icon.component';
import { SidecarStatus } from '../../shared/models';

@Component({
  selector: 'app-settings-modal',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialogEl class="studio-dialog" aria-labelledby="settings-title" (close)="onNativeClose()">
      <header class="dlg-header">
        <div class="dlg-title-group">
          <app-icon name="globe" [size]="16" />
          <h1 id="settings-title" class="dlg-title">{{ i18n.t('settings.title') }}</h1>
        </div>
        <button type="button" class="close-btn" [attr.aria-label]="i18n.t('common.close')" (click)="close()">
          <app-icon name="close" [size]="16" />
        </button>
      </header>

      <div class="dlg-body">
        <section class="settings-section">
          <h2 class="section-title">{{ i18n.t('settings.language') }}</h2>
          <p class="section-desc">{{ i18n.t('settings.languageDesc') }}</p>
          <div class="lang-grid" role="radiogroup" [attr.aria-label]="i18n.t('settings.language')">
            <button
              type="button"
              role="radio"
              class="lang-card"
              [class.active]="i18n.language() === 'en'"
              [attr.aria-checked]="i18n.language() === 'en'"
              (click)="selectLang('en')"
            >
              <span class="lang-code">EN</span>
              <span class="lang-meta">
                <strong>{{ i18n.t('settings.english') }}</strong>
                <small>{{ i18n.t('settings.englishTag') }}</small>
              </span>
            </button>
            <button
              type="button"
              role="radio"
              class="lang-card"
              [class.active]="i18n.language() === 'es'"
              [attr.aria-checked]="i18n.language() === 'es'"
              (click)="selectLang('es')"
            >
              <span class="lang-code">ES</span>
              <span class="lang-meta">
                <strong>{{ i18n.t('settings.spanish') }}</strong>
                <small>{{ i18n.t('settings.spanishTag') }}</small>
              </span>
            </button>
          </div>
        </section>

        <section class="settings-section">
          <h2 class="section-title">{{ i18n.t('settings.editorPrefs') }}</h2>
          <div class="prefs-grid">
            <label class="field">
              <span>{{ i18n.t('settings.defaultFps') }}</span>
              <input
                type="number"
                class="studio-input"
                [value]="settings.settings().defaultFps"
                (change)="onNum('defaultFps', $event)"
              />
            </label>
            <label class="field">
              <span>{{ i18n.t('settings.defaultStaticSec') }}</span>
              <input
                type="number"
                class="studio-input"
                [value]="settings.settings().defaultStaticSeconds"
                (change)="onNum('defaultStaticSeconds', $event)"
              />
            </label>
            <label class="field">
              <span>{{ i18n.t('settings.cacheMb') }}</span>
              <input
                type="number"
                class="studio-input"
                [value]="settings.settings().cacheLimitMb"
                (change)="onNum('cacheLimitMb', $event)"
              />
            </label>
          </div>
          <label class="toggle-row">
            <span>{{ i18n.t('settings.autosave') }}</span>
            <input
              type="checkbox"
              class="studio-switch"
              [checked]="settings.settings().autosaveEnabled"
              (change)="onAutosave($event)"
            />
          </label>
        </section>

        <section class="settings-section">
          <div class="sidecar-head">
            <h2 class="section-title">{{ i18n.t('settings.sidecarTitle') }}</h2>
            <button type="button" class="btn-secondary" (click)="checkSidecar()">
              <app-icon name="refresh" [size]="12" />
              <span>{{ i18n.t('settings.checkSidecar') }}</span>
            </button>
          </div>
          @if (sidecar(); as sc) {
            <div class="sidecar-box" [class.ok]="sc.available">
              <strong>{{ sc.available ? i18n.t('settings.sidecarReady') : i18n.t('settings.sidecarMissing') }}</strong>
              <code>{{ sc.versionLine }}</code>
            </div>
          }
        </section>
      </div>

      <footer class="dlg-footer">
        <button type="button" class="btn-primary" (click)="close()">{{ i18n.t('common.close') }}</button>
      </footer>
    </dialog>
  `,
  styles: `
    .settings-section { display: flex; flex-direction: column; gap: 8px; }
    .section-title { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-secondary); }
    .section-desc { margin: 0; font-size: 12px; color: var(--text-muted); }
    .lang-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .lang-card {
      display: flex; align-items: center; gap: 12px; padding: 12px; border-radius: var(--radius-md);
      background: var(--bg-surface); border: 1px solid var(--border-subtle); text-align: left;
    }
    .lang-card.active { border-color: var(--accent); background: var(--accent-dim); }
    .lang-code { font-family: var(--font-mono); font-size: 13px; font-weight: 700; color: var(--accent); background: var(--bg-panel); padding: 6px 8px; border-radius: 5px; }
    .lang-meta { display: flex; flex-direction: column; }
    .lang-meta small { color: var(--text-secondary); font-size: 11px; }
    .prefs-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 11px; color: var(--text-secondary); }
    .toggle-row { display: flex; align-items: center; justify-content: space-between; font-size: 12px; padding-top: 4px; }
    .sidecar-head { display: flex; align-items: center; justify-content: space-between; }
    .sidecar-box { padding: 10px 12px; border-radius: 6px; background: var(--danger-dim); border: 1px solid rgba(239, 68, 68, 0.4); display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; }
    .sidecar-box.ok { background: var(--accent-dim); border-color: var(--accent-border); }
    .sidecar-box code { font-family: var(--font-mono); font-size: 10.5px; color: var(--text-secondary); word-break: break-all; }
  `,
})
export class SettingsModalComponent {
  readonly i18n = inject(I18nService);
  readonly settings = inject(SettingsService);
  private readonly ipc = inject(CinetyrIpcService);
  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogEl');

  readonly sidecar = signal<SidecarStatus | null>(null);

  open(): void {
    this.dialogRef()?.nativeElement.showModal();
    void this.checkSidecar();
  }

  close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  onNativeClose(): void {
    const dlg = this.dialogRef()?.nativeElement;
    if (dlg) dlg.returnValue = '';
  }

  selectLang(lang: AppLanguage): void {
    this.i18n.setLanguage(lang);
  }

  onNum(key: 'defaultFps' | 'defaultStaticSeconds' | 'cacheLimitMb', ev: Event): void {
    const val = Math.max(1, Number((ev.target as HTMLInputElement).value) || 1);
    this.settings.update({ [key]: val });
  }

  onAutosave(ev: Event): void {
    this.settings.update({ autosaveEnabled: (ev.target as HTMLInputElement).checked });
  }

  async checkSidecar(): Promise<void> {
    this.sidecar.set(await this.ipc.checkFfmpegSidecar());
  }
}
