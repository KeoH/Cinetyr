import { ChangeDetectionStrategy, Component, inject, output, signal } from '@angular/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { I18nService } from '../../core/i18n/i18n.service';
import { CinetyrIpcService } from '../../core/services/cinetyr-ipc.service';
import { ProjectStore } from '../../core/state/project.store';
import { IconComponent } from '../../shared/icon.component';

@Component({
  selector: 'app-topbar',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header class="topbar-shell">
      <div
        class="title-bar"
        data-tauri-drag-region
        (mousedown)="onDragMouseDown($event)"
        (dblclick)="onTitlebarDoubleClick($event)"
      >
        <button
          type="button"
          class="brand-btn"
          [title]="i18n.t('topbar.home')"
          [attr.aria-label]="i18n.t('topbar.home')"
          (click)="homeRequested.emit()"
        >
          <img src="icon.svg" width="22" height="22" alt="Cinetyr" />
        </button>

        <nav
          class="menubar"
          role="menubar"
          [attr.aria-label]="i18n.t('app.name')"
          (keydown)="onMenubarKeydown($event)"
        >
          <!-- File -->
          <button
            id="menu-trigger-file"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-file"
            tabindex="0"
            style="anchor-name: --menu-file"
            (pointerenter)="onTriggerHover('menu-file')"
          >
            {{ i18n.t('menu.file') }}
          </button>
          <div id="menu-file" popover="auto" class="app-menu-popover" style="position-anchor: --menu-file">
            <div class="menu-list" role="menu">
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-file', newProjectRequested.emit.bind(newProjectRequested))">
                <span>{{ i18n.t('menu.newProject') }}</span><span class="shortcut">Ctrl+N</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-file', openProjectRequested.emit.bind(openProjectRequested))">
                <span>{{ i18n.t('menu.openProject') }}</span><span class="shortcut">Ctrl+O</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-file', openDemoRequested.emit.bind(openDemoRequested))">
                <span>{{ i18n.t('menu.openDemo') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', importFolderRequested.emit.bind(importFolderRequested))">
                <span>{{ i18n.t('menu.importFolder') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', importFilesRequested.emit.bind(importFilesRequested))">
                <span>{{ i18n.t('menu.importFiles') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', importCelariRequested.emit.bind(importCelariRequested))">
                <span>{{ i18n.t('menu.importCelari') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', importSrtRequested.emit.bind(importSrtRequested))">
                <span>{{ i18n.t('menu.importSrt') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', exportSrtRequested.emit.bind(exportSrtRequested))">
                <span>{{ i18n.t('menu.exportSrt') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', saveRequested.emit.bind(saveRequested))">
                <span>{{ i18n.t('menu.save') }}</span><span class="shortcut">Ctrl+S</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', saveAsRequested.emit.bind(saveAsRequested))">
                <span>{{ i18n.t('menu.saveAs') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', exportRequested.emit.bind(exportRequested))">
                <span>{{ i18n.t('menu.exportVideo') }}</span><span class="shortcut">Ctrl+E</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-file', homeRequested.emit.bind(homeRequested))">
                <span>{{ i18n.t('menu.closeProject') }}</span>
              </button>
            </div>
          </div>

          <!-- Edit -->
          <button
            id="menu-trigger-edit"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-edit"
            tabindex="-1"
            style="anchor-name: --menu-edit"
            (pointerenter)="onTriggerHover('menu-edit')"
          >
            {{ i18n.t('menu.edit') }}
          </button>
          <div id="menu-edit" popover="auto" class="app-menu-popover" style="position-anchor: --menu-edit">
            <div class="menu-list" role="menu">
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.canUndoSignal()" (click)="run('menu-edit', () => store.undo())">
                <span>{{ i18n.t('menu.undo') }}</span><span class="shortcut">Ctrl+Z</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.canRedoSignal()" (click)="run('menu-edit', () => store.redo())">
                <span>{{ i18n.t('menu.redo') }}</span><span class="shortcut">Ctrl+Y</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.selectedClip()" (click)="run('menu-edit', () => store.splitSelectedClip())">
                <span>{{ i18n.t('menu.splitClip') }}</span><span class="shortcut">S</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.selectedClip()" (click)="run('menu-edit', () => store.duplicateSelectedClip())">
                <span>{{ i18n.t('menu.duplicateClip') }}</span><span class="shortcut">Ctrl+D</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.selectedClip() && !store.selectedSubtitle()" (click)="run('menu-edit', () => store.deleteSelected())">
                <span>{{ i18n.t('menu.deleteClip') }}</span><span class="shortcut">Del</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-edit', () => settingsRequested.emit())">
                <span>{{ i18n.t('menu.settings') }}</span>
              </button>
            </div>
          </div>

          <!-- Sequence -->
          <button
            id="menu-trigger-seq"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-seq"
            tabindex="-1"
            style="anchor-name: --menu-seq"
            (pointerenter)="onTriggerHover('menu-seq')"
          >
            {{ i18n.t('menu.sequence') }}
          </button>
          <div id="menu-seq" popover="auto" class="app-menu-popover" style="position-anchor: --menu-seq">
            <div class="menu-list" role="menu">
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.addTrack('video'))">
                <span>{{ i18n.t('menu.addVideoTrack') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.addTrack('audio'))">
                <span>{{ i18n.t('menu.addAudioTrack') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.addSubtitleCue())">
                <span>{{ i18n.t('menu.addSubtitle') }}</span>
              </button>
              <hr class="menu-sep" />
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.setInMarker())">
                <span>{{ i18n.t('menu.setInPoint') }}</span><span class="shortcut">I</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.setOutMarker())">
                <span>{{ i18n.t('menu.setOutPoint') }}</span><span class="shortcut">O</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" [disabled]="!store.hasProject()" (click)="run('menu-seq', () => store.clearInOut())">
                <span>{{ i18n.t('menu.clearInOut') }}</span>
              </button>
            </div>
          </div>

          <!-- View -->
          <button
            id="menu-trigger-view"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-view"
            tabindex="-1"
            style="anchor-name: --menu-view"
            (pointerenter)="onTriggerHover('menu-view')"
          >
            {{ i18n.t('menu.view') }}
          </button>
          <div id="menu-view" popover="auto" class="app-menu-popover" style="position-anchor: --menu-view">
            <div class="menu-list" role="menu">
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-view', () => store.showCheckerboard.update((v) => !v))">
                <span>{{ i18n.t('menu.toggleChecker') }}</span>
                <span class="shortcut">{{ store.showCheckerboard() ? 'ON' : 'OFF' }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-view', () => store.bypassColorGrade.update((v) => !v))">
                <span>{{ i18n.t('menu.toggleBypass') }}</span>
                <span class="shortcut">{{ store.bypassColorGrade() ? 'ON' : 'OFF' }}</span>
              </button>
            </div>
          </div>

          <!-- Help -->
          <button
            id="menu-trigger-help"
            type="button"
            class="menu-trigger"
            role="menuitem"
            aria-haspopup="menu"
            popovertarget="menu-help"
            tabindex="-1"
            style="anchor-name: --menu-help"
            (pointerenter)="onTriggerHover('menu-help')"
          >
            {{ i18n.t('menu.help') }}
          </button>
          <div id="menu-help" popover="auto" class="app-menu-popover" style="position-anchor: --menu-help">
            <div class="menu-list" role="menu">
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-help', () => shortcutsRequested.emit())">
                <span>{{ i18n.t('menu.shortcuts') }}</span>
              </button>
              <button type="button" class="menu-item" role="menuitem" (click)="run('menu-help', () => aboutRequested.emit())">
                <span>{{ i18n.t('menu.about') }}</span>
              </button>
            </div>
          </div>
        </nav>

        <div class="center-title" data-tauri-drag-region>
          @if (store.project(); as p) {
            <span class="proj-name">{{ p.name }}</span>
            @if (store.dirty()) {
              <span class="dirty-dot" [title]="i18n.t('topbar.unsaved')"></span>
            }
            <span class="proj-meta">{{ p.settings.width }}×{{ p.settings.height }} · {{ p.settings.fps }} fps</span>
          } @else {
            <span class="proj-name muted">Cinetyr</span>
          }
          @if (!ipc.isDesktop) {
            <span class="demo-badge">{{ i18n.t('topbar.demoBadge') }}</span>
          }
        </div>

        <div class="right-actions">
          @if (store.hasProject()) {
            <button type="button" class="icon-btn" [disabled]="!store.canUndoSignal()" [title]="i18n.t('menu.undo')" (click)="store.undo()">
              <app-icon name="undo" [size]="15" />
            </button>
            <button type="button" class="icon-btn" [disabled]="!store.canRedoSignal()" [title]="i18n.t('menu.redo')" (click)="store.redo()">
              <app-icon name="redo" [size]="15" />
            </button>
            <button type="button" class="btn-cinema export-cta" (click)="exportRequested.emit()">
              <app-icon name="export" [size]="14" />
              <span>{{ i18n.t('topbar.export') }}</span>
            </button>
          }

          <button
            type="button"
            class="icon-btn"
            [title]="i18n.t('topbar.settings')"
            [attr.aria-label]="i18n.t('topbar.settings')"
            (click)="settingsRequested.emit()"
          >
            <app-icon name="settings" [size]="15" />
          </button>

          @if (ipc.isDesktop) {
            <div class="window-controls">
              <button type="button" class="win-btn" aria-label="Minimize" (click)="minimizeWindow()">
                <app-icon name="min" [size]="13" />
              </button>
              <button type="button" class="win-btn" aria-label="Maximize" (click)="toggleMaximize()">
                <app-icon name="max" [size]="12" />
              </button>
              <button type="button" class="win-btn win-close" aria-label="Close" (click)="closeWindow()">
                <app-icon name="close" [size]="13" />
              </button>
            </div>
          }
        </div>
      </div>
    </header>
  `,
  styles: `
    :host {
      display: block;
      flex-shrink: 0;
    }
    .topbar-shell {
      background: var(--bg-panel);
      border-bottom: 1px solid var(--border-subtle);
      height: 40px;
      flex-shrink: 0;
    }
    .title-bar {
      height: 100%;
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 0 8px 0 10px;
    }
    .brand-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 6px;
      background: transparent;
      padding: 0;
    }
    .brand-btn:hover {
      background: var(--bg-surface-hover);
    }
    .menubar {
      display: flex;
      align-items: center;
      gap: 0;
    }
    .menu-trigger {
      height: 28px;
      padding: 0 9px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--text-secondary);
      font-size: 12px;
      font-weight: 500;
    }
    .menu-trigger:hover,
    .menu-trigger[aria-expanded='true'] {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }
    .center-title {
      flex: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      min-width: 0;
      pointer-events: auto;
    }
    .proj-name {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .proj-name.muted {
      color: var(--text-secondary);
    }
    .proj-meta {
      font-size: 11px;
      font-family: var(--font-mono);
      color: var(--text-muted);
    }
    .dirty-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--cinema);
    }
    .demo-badge {
      padding: 1px 6px;
      border-radius: 4px;
      background: var(--info-dim);
      border: 1px solid var(--info-border);
      color: var(--info);
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.04em;
    }
    .right-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .icon-btn {
      width: 28px;
      height: 28px;
      border: 1px solid transparent;
      border-radius: 5px;
      background: transparent;
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .icon-btn:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }
    .export-cta {
      padding: 4px 10px;
      margin-left: 4px;
      height: 26px;
      font-size: 11px;
    }
    .window-controls {
      display: flex;
      align-items: center;
      margin-left: 4px;
      border-left: 1px solid var(--border-subtle);
      padding-left: 4px;
    }
    .win-btn {
      width: 30px;
      height: 26px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .win-btn:hover {
      background: var(--bg-surface-hover);
      color: var(--text-primary);
    }
    .win-close:hover {
      background: var(--danger);
      color: #fff;
    }
  `,
})
export class TopbarComponent {
  readonly i18n = inject(I18nService);
  readonly store = inject(ProjectStore);
  readonly ipc = inject(CinetyrIpcService);

  readonly homeRequested = output<void>();
  readonly newProjectRequested = output<void>();
  readonly openProjectRequested = output<void>();
  readonly openDemoRequested = output<void>();
  readonly importFolderRequested = output<void>();
  readonly importFilesRequested = output<void>();
  readonly importCelariRequested = output<void>();
  readonly importSrtRequested = output<void>();
  readonly exportSrtRequested = output<void>();
  readonly saveRequested = output<void>();
  readonly saveAsRequested = output<void>();
  readonly exportRequested = output<void>();
  readonly settingsRequested = output<void>();
  readonly shortcutsRequested = output<void>();
  readonly aboutRequested = output<void>();

  private readonly activeMenu = signal<string | null>(null);
  private readonly menuIds = ['menu-file', 'menu-edit', 'menu-seq', 'menu-view', 'menu-help'];

  run(menuId: string, action: () => void): void {
    this.hidePopover(menuId);
    action();
  }

  onTriggerHover(targetId: string): void {
    const anyOpen = this.menuIds.find((id) => {
      const el = document.getElementById(id);
      return el?.matches(':popover-open');
    });
    if (anyOpen && anyOpen !== targetId) {
      this.hidePopover(anyOpen);
      const next = document.getElementById(targetId) as (HTMLElement & { showPopover?: () => void }) | null;
      next?.showPopover?.();
      this.activeMenu.set(targetId);
    }
  }

  onMenubarKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    const triggers = Array.from(
      document.querySelectorAll<HTMLButtonElement>('.menubar > .menu-trigger'),
    );
    const currentIdx = triggers.indexOf(document.activeElement as HTMLButtonElement);
    if (currentIdx < 0) return;
    event.preventDefault();
    const dir = event.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (currentIdx + dir + triggers.length) % triggers.length;
    triggers.forEach((t, i) => (t.tabIndex = i === nextIdx ? 0 : -1));
    this.menuIds.forEach((id) => this.hidePopover(id));
    triggers[nextIdx].focus();
  }

  private hidePopover(id: string): void {
    const el = document.getElementById(id) as (HTMLElement & { hidePopover?: () => void }) | null;
    try {
      if (el?.matches(':popover-open')) {
        el.hidePopover?.();
      }
    } catch {
      // Ignore if unsupported
    }
    if (this.activeMenu() === id) {
      this.activeMenu.set(null);
    }
  }

  onDragMouseDown(event: MouseEvent): void {
    if (!this.ipc.isDesktop || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, nav, input, select')) return;
    void getCurrentWindow().startDragging();
  }

  onTitlebarDoubleClick(event: MouseEvent): void {
    if (!this.ipc.isDesktop) return;
    const target = event.target as HTMLElement;
    if (target.closest('button, nav')) return;
    void this.toggleMaximize();
  }

  minimizeWindow(): void {
    if (this.ipc.isDesktop) void getCurrentWindow().minimize();
  }

  toggleMaximize(): void {
    if (this.ipc.isDesktop) void getCurrentWindow().toggleMaximize();
  }

  closeWindow(): void {
    if (this.ipc.isDesktop) void getCurrentWindow().close();
  }
}
