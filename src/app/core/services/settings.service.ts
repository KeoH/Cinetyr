import { Injectable, signal } from '@angular/core';

export interface EditorSettings {
  defaultFps: number;
  defaultStaticSeconds: number;
  previewScale: 1 | 0.5 | 0.25;
  cacheLimitMb: number;
  autosaveEnabled: boolean;
}

const STORAGE_KEY = 'cinetyr.settings';
const RECENT_KEY = 'cinetyr.recentProjects';

const DEFAULT_SETTINGS: EditorSettings = {
  defaultFps: 24,
  defaultStaticSeconds: 5,
  previewScale: 1,
  cacheLimitMb: 512,
  autosaveEnabled: true,
};

export interface RecentProject {
  name: string;
  path: string;
  updatedAt: number;
}

@Injectable({ providedIn: 'root' })
export class SettingsService {
  readonly settings = signal<EditorSettings>(this.loadSettings());
  readonly recentProjects = signal<RecentProject[]>(this.loadRecent());

  update(patch: Partial<EditorSettings>): void {
    const next = { ...this.settings(), ...patch };
    this.settings.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }

  addRecent(name: string, path: string): void {
    const list = [
      { name, path, updatedAt: Date.now() },
      ...this.recentProjects().filter((p) => p.path !== path),
    ].slice(0, 8);
    this.recentProjects.set(list);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
  }

  private loadSettings(): EditorSettings {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
      }
    } catch {
      // Ignore parse errors
    }
    return { ...DEFAULT_SETTINGS };
  }

  private loadRecent(): RecentProject[] {
    try {
      const raw = localStorage.getItem(RECENT_KEY);
      if (raw) {
        return JSON.parse(raw);
      }
    } catch {
      // Ignore parse errors
    }
    return [];
  }
}
