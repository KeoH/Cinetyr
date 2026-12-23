import { describe, expect, it, vi } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { MediaCacheService } from './media-cache.service';

describe('MediaCacheService', () => {
  it('sets cache limit and clears safely', () => {
    TestBed.configureTestingModule({});
    const cache = TestBed.inject(MediaCacheService);
    cache.setLimitMb(128);
    expect(cache.stats.maxBytes).toBe(128 * 1024 * 1024);

    const closeSpy = vi.fn();
    const fakeBitmap = { width: 100, height: 100, close: closeSpy } as unknown as ImageBitmap;
    // Inject a fake entry to confirm clear calls .close()
    (cache as unknown as { entries: Map<string, { url: string; bitmap: ImageBitmap; bytes: number; lastUsed: number }> })
      .entries.set('/tmp/a.png', { url: 'cinetyr-media://', bitmap: fakeBitmap, bytes: 40000, lastUsed: 1 });
    cache.clear();
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(cache.stats.count).toBe(0);
  });
});
