import { describe, expect, it, beforeEach } from 'vitest';
import { TestBed } from '@angular/core/testing';
import { ProjectStore } from './project.store';

describe('ProjectStore', () => {
  let store: ProjectStore;

  beforeEach(() => {
    TestBed.configureTestingModule({});
    store = TestBed.inject(ProjectStore);
    store.loadDemoProject();
  });

  it('loads demo project with tracks, clips, and subtitles', () => {
    expect(store.hasProject()).toBe(true);
    expect(store.project()!.clips.length).toBe(3);
    expect(store.project()!.subtitles.length).toBe(2);
    expect(store.totalFrames()).toBe(120);
  });

  it('splits clip at playhead and supports undo/redo', () => {
    const targetClip = store.project()!.clips[1]; // start 24, dur 72
    store.selectedClipId.set(targetClip.id);
    store.currentFrame.set(48);

    store.splitSelectedClip();
    expect(store.project()!.clips.length).toBe(4);
    expect(store.canUndoSignal()).toBe(true);

    store.undo();
    expect(store.project()!.clips.length).toBe(3);
    expect(store.canRedoSignal()).toBe(true);

    store.redo();
    expect(store.project()!.clips.length).toBe(4);
  });

  it('duplicates and deletes selected clips', () => {
    const first = store.project()!.clips[0];
    store.selectedClipId.set(first.id);
    store.duplicateSelectedClip();
    expect(store.project()!.clips.length).toBe(4);

    store.deleteSelected();
    expect(store.project()!.clips.length).toBe(3);
  });

  it('handles In/Out markers and subtitle creation', () => {
    store.currentFrame.set(30);
    store.setInMarker();
    store.currentFrame.set(90);
    store.setOutMarker();
    expect(store.project()!.settings.inFrame).toBe(30);
    expect(store.project()!.settings.outFrame).toBe(90);

    store.addSubtitleCue('Test cue');
    expect(store.project()!.subtitles.length).toBe(3);
  });
});
