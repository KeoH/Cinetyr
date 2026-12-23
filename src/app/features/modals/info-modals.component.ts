import { ChangeDetectionStrategy, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { IconComponent } from '../../shared/icon.component';
import { ProbeSequenceInfo } from '../../shared/models';

@Component({
  selector: 'app-info-modals',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Shortcuts -->
    <dialog #shortcutsDlg class="studio-dialog" aria-labelledby="sc-title">
      <header class="dlg-header">
        <div class="dlg-title-group">
          <h1 id="sc-title" class="dlg-title">{{ i18n.t('shortcuts.title') }}</h1>
        </div>
        <button type="button" class="close-btn" (click)="shortcutsDlg.close()"><app-icon name="close" [size]="15" /></button>
      </header>
      <div class="dlg-body">
        <div class="sc-list">
          <div class="sc-row"><span>{{ i18n.t('shortcuts.playPause') }}</span><kbd>Space</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.stepFrame') }}</span><kbd>← / →</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.split') }}</span><kbd>S</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.duplicate') }}</span><kbd>Ctrl+D</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.delete') }}</span><kbd>Delete</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.inOut') }}</span><kbd>I / O</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.undoRedo') }}</span><kbd>Ctrl+Z / Ctrl+Y</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.save') }}</span><kbd>Ctrl+S</kbd></div>
          <div class="sc-row"><span>{{ i18n.t('shortcuts.export') }}</span><kbd>Ctrl+E</kbd></div>
        </div>
      </div>
      <footer class="dlg-footer">
        <button type="button" class="btn-primary" (click)="shortcutsDlg.close()">{{ i18n.t('common.close') }}</button>
      </footer>
    </dialog>

    <!-- About -->
    <dialog #aboutDlg class="studio-dialog" aria-labelledby="ab-title">
      <header class="dlg-header">
        <div class="dlg-title-group">
          <img src="icon.svg" width="22" height="22" alt="Cinetyr" />
          <h1 id="ab-title" class="dlg-title">{{ i18n.t('about.title') }}</h1>
        </div>
        <button type="button" class="close-btn" (click)="aboutDlg.close()"><app-icon name="close" [size]="15" /></button>
      </header>
      <div class="dlg-body">
        <p class="about-copy">{{ i18n.t('about.desc') }}</p>
        <div class="about-meta">
          <span>Version 0.1.0</span>
          <span>dev.cinetyr.studio</span>
          <span>Angular 22 · Tauri 2 · WebGL2 · FFmpeg</span>
        </div>
      </div>
      <footer class="dlg-footer">
        <button type="button" class="btn-primary" (click)="aboutDlg.close()">{{ i18n.t('common.close') }}</button>
      </footer>
    </dialog>

    <!-- Unsaved changes -->
    <dialog #unsavedDlg class="studio-dialog" aria-labelledby="un-title">
      <header class="dlg-header">
        <h1 id="un-title" class="dlg-title">{{ i18n.t('unsaved.title') }}</h1>
      </header>
      <div class="dlg-body">
        <p class="about-copy">{{ i18n.t('unsaved.desc', { name: unsavedName() }) }}</p>
      </div>
      <footer class="dlg-footer">
        <button type="button" class="btn-danger" (click)="resolveUnsaved('discard')">{{ i18n.t('common.discard') }}</button>
        <button type="button" class="btn-secondary" autofocus (click)="resolveUnsaved('cancel')">{{ i18n.t('common.cancel') }}</button>
        <button type="button" class="btn-primary" (click)="resolveUnsaved('save')">{{ i18n.t('common.save') }}</button>
      </footer>
    </dialog>

    <!-- Single-file sequence probe -->
    <dialog #probeDlg class="studio-dialog" aria-labelledby="pr-title">
      <header class="dlg-header">
        <h1 id="pr-title" class="dlg-title">{{ i18n.t('media.probeTitle') }}</h1>
      </header>
      <div class="dlg-body">
        @if (probeInfo(); as info) {
          <p class="about-copy">
            {{ i18n.t('media.probeDesc', { file: info.targetFile, count: info.frameCount, start: info.startIndex, end: info.endIndex }) }}
          </p>
        }
      </div>
      <footer class="dlg-footer">
        <button type="button" class="btn-secondary" (click)="resolveProbe('single')">{{ i18n.t('media.probeSingle') }}</button>
        <button type="button" class="btn-primary" autofocus (click)="resolveProbe('full')">{{ i18n.t('media.probeFull') }}</button>
      </footer>
    </dialog>
  `,
  styles: `
    .sc-list { display: flex; flex-direction: column; gap: 6px; }
    .sc-row { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px; border-radius: 4px; background: var(--bg-surface); font-size: 12px; }
    kbd { font-family: var(--font-mono); font-size: 11px; padding: 2px 6px; border-radius: 4px; background: var(--bg-input); border: 1px solid var(--border-strong); color: var(--accent); }
    .about-copy { margin: 0; font-size: 13px; color: var(--text-secondary); line-height: 1.5; }
    .about-meta { display: flex; flex-wrap: wrap; gap: 10px; font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
  `,
})
export class InfoModalsComponent {
  readonly i18n = inject(I18nService);
  readonly unsavedChoice = output<'save' | 'discard' | 'cancel'>();
  readonly probeChoice = output<{ mode: 'full' | 'single'; info: ProbeSequenceInfo }>();

  private readonly shortcutsDlg = viewChild<ElementRef<HTMLDialogElement>>('shortcutsDlg');
  private readonly aboutDlg = viewChild<ElementRef<HTMLDialogElement>>('aboutDlg');
  private readonly unsavedDlg = viewChild<ElementRef<HTMLDialogElement>>('unsavedDlg');
  private readonly probeDlg = viewChild<ElementRef<HTMLDialogElement>>('probeDlg');

  readonly unsavedName = signal('');
  readonly probeInfo = signal<ProbeSequenceInfo | null>(null);

  openShortcuts(): void { this.shortcutsDlg()?.nativeElement.showModal(); }
  openAbout(): void { this.aboutDlg()?.nativeElement.showModal(); }

  openUnsaved(name: string): void {
    this.unsavedName.set(name);
    this.unsavedDlg()?.nativeElement.showModal();
  }

  resolveUnsaved(choice: 'save' | 'discard' | 'cancel'): void {
    this.unsavedDlg()?.nativeElement.close();
    this.unsavedChoice.emit(choice);
  }

  openProbe(info: ProbeSequenceInfo): void {
    this.probeInfo.set(info);
    this.probeDlg()?.nativeElement.showModal();
  }

  resolveProbe(mode: 'full' | 'single'): void {
    const info = this.probeInfo();
    this.probeDlg()?.nativeElement.close();
    if (info) {
      this.probeChoice.emit({ mode, info });
    }
  }
}
