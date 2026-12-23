import { inject, Injectable } from '@angular/core';
import { CinetyrIpcService } from './cinetyr-ipc.service';

interface CacheEntry {
  url: string;
  bitmap: ImageBitmap;
  bytes: number;
  lastUsed: number;
}

@Injectable({ providedIn: 'root' })
export class MediaCacheService {
  private readonly ipc = inject(CinetyrIpcService);
  private readonly entries = new Map<string, CacheEntry>();
  private readonly pending = new Map<string, Promise<ImageBitmap | null>>();
  private totalBytes = 0;
  private maxBytes = 512 * 1024 * 1024;
  private tick = 0;

  setLimitMb(mb: number): void {
    this.maxBytes = Math.max(64, mb) * 1024 * 1024;
    this.evictIfNeeded();
  }

  getCached(absPath: string): ImageBitmap | null {
    const entry = this.entries.get(absPath);
    if (!entry) {
      return null;
    }
    entry.lastUsed = ++this.tick;
    return entry.bitmap;
  }

  async load(absPath: string): Promise<ImageBitmap | null> {
    const existing = this.getCached(absPath);
    if (existing) {
      return existing;
    }
    const inflight = this.pending.get(absPath);
    if (inflight) {
      return inflight;
    }

    const url = this.ipc.mediaUrl(absPath);
    if (!url) {
      return null;
    }

    const promise = (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) {
          return null;
        }
        const blob = await res.blob();
        const bitmap = await createImageBitmap(blob);
        const bytes = bitmap.width * bitmap.height * 4;
        this.entries.set(absPath, { url, bitmap, bytes, lastUsed: ++this.tick });
        this.totalBytes += bytes;
        this.evictIfNeeded();
        return bitmap;
      } catch {
        return null;
      } finally {
        this.pending.delete(absPath);
      }
    })();

    this.pending.set(absPath, promise);
    return promise;
  }

  prefetch(paths: string[]): void {
    for (const p of paths) {
      if (!this.entries.has(p) && !this.pending.has(p)) {
        void this.load(p);
      }
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      try {
        entry.bitmap.close();
      } catch {
        // Already closed
      }
    }
    this.entries.clear();
    this.pending.clear();
    this.totalBytes = 0;
  }

  get stats(): { count: number; bytes: number; maxBytes: number } {
    return { count: this.entries.size, bytes: this.totalBytes, maxBytes: this.maxBytes };
  }

  private evictIfNeeded(): void {
    if (this.totalBytes <= this.maxBytes) {
      return;
    }
    const sorted = Array.from(this.entries.entries()).sort(
      (a, b) => a[1].lastUsed - b[1].lastUsed,
    );
    for (const [key, entry] of sorted) {
      if (this.totalBytes <= this.maxBytes) {
        break;
      }
      try {
        entry.bitmap.close();
      } catch {
        // Ignore close errors
      }
      this.entries.delete(key);
      this.totalBytes -= entry.bytes;
    }
  }
}
