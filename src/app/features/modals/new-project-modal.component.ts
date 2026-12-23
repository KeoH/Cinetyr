import { ChangeDetectionStrategy, Component, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-new-project-modal',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialogEl class="studio-dialog" aria-labelledby="new-proj-title" (close)="onNativeClose()">
      <header class="dlg-header">
        <div class="dlg-title-group">
          <app-icon name="plus" [size]="16" />
          <h1 id="new-proj-title" class="dlg-title">{{ i18n.t('newProj.title') }}</h1>
        </div>
        <button type="button" class="close-btn" [attr.aria-label]="i18n.t('common.close')" (click)="close()">
          <app-icon name="close" [size]="16" />
        </button>
      </header>
      <div class="dlg-body">
        <label class="field">
          <span>{{ i18n.t('newProj.name') }}</span>
          <input class="studio-input" autofocus [value]="name()" (input)="name.set($any($event.target).value)" />
        </label>
        <div class="grid-3">
          <label class="field">
            <span>{{ i18n.t('newProj.width') }}</span>
            <input type="number" class="studio-input" [value]="width()" (change)="width.set(+$any($event.target).value || 1920)" />
          </label>
          <label class="field">
            <span>{{ i18n.t('newProj.height') }}</span>
            <input type="number" class="studio-input" [value]="height()" (change)="height.set(+$any($event.target).value || 1080)" />
          </label>
          <label class="field">
            <span>{{ i18n.t('newProj.fps') }}</span>
            <input type="number" class="studio-input" [value]="fps()" (change)="fps.set(+$any($event.target).value || 24)" />
          </label>
        </div>
        <div class="preset-chips">
          @for (p of presets; track p.label) {
            <button type="button" class="chip" (click)="applyPreset(p.w, p.h, p.fps)">{{ p.label }}</button>
          }
        </div>
      </div>
      <footer class="dlg-footer">
        <button type="button" class="btn-secondary" (click)="close()">{{ i18n.t('common.cancel') }}</button>
        <button type="button" class="btn-primary" (click)="confirm()">{{ i18n.t('newProj.create') }}</button>
      </footer>
    </dialog>
  `,
  styles: `
    .field { display: flex; flex-direction: column; gap: 4px; font-size: 11.5px; color: var(--text-secondary); }
    .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
    .preset-chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip { padding: 5px 10px; border-radius: 5px; border: 1px solid var(--border-subtle); background: var(--bg-surface); font-size: 11px; color: var(--text-secondary); }
    .chip:hover { border-color: var(--accent-border); color: var(--text-primary); }
  `,
})
export class NewProjectModalComponent {
  readonly i18n = inject(I18nService);
  readonly created = output<{ name: string; width: number; height: number; fps: number }>();
  private readonly dialogRef = viewChild<ElementRef<HTMLDialogElement>>('dialogEl');

  readonly name = signal('Untitled Cinematic');
  readonly width = signal(1920);
  readonly height = signal(1080);
  readonly fps = signal(24);

  readonly presets = [
    { label: '1080p · 24fps', w: 1920, h: 1080, fps: 24 },
    { label: '1080p · 60fps', w: 1920, h: 1080, fps: 60 },
    { label: '720p · 24fps', w: 1280, h: 720, fps: 24 },
    { label: '4K · 24fps', w: 3840, h: 2160, fps: 24 },
    { label: 'Vertical · 30fps', w: 1080, h: 1920, fps: 30 },
  ];

  open(): void {
    this.dialogRef()?.nativeElement.showModal();
  }

  close(): void {
    this.dialogRef()?.nativeElement.close();
  }

  onNativeClose(): void {
    const d = this.dialogRef()?.nativeElement;
    if (d) d.returnValue = '';
  }

  applyPreset(w: number, h: number, fps: number): void {
    this.width.set(w);
    this.height.set(h);
    this.fps.set(fps);
  }

  confirm(): void {
    this.created.emit({
      name: this.name().trim() || 'Untitled Cinematic',
      width: this.width(),
      height: this.height(),
      fps: this.fps(),
    });
    this.close();
  }
}
