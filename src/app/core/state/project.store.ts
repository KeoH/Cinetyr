import { computed, Injectable, signal } from '@angular/core';
import {
  CinetyrProject,
  Clip,
  ColorGrade,
  createNeutralColorGrade,
  MediaAsset,
  MissingFramePolicy,
  SubtitleCue,
  Track,
  TrackKind,
} from '../../shared/models';

const MAX_HISTORY = 60;

function makeId(prefix: string): string {
  const rnd = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  return `${prefix}_${rnd}`;
}

function cloneProject(p: CinetyrProject): CinetyrProject {
  return JSON.parse(JSON.stringify(p)) as CinetyrProject;
}

@Injectable({ providedIn: 'root' })
export class ProjectStore {
  readonly project = signal<CinetyrProject | null>(null);
  readonly projectPath = signal<string | null>(null);
  readonly dirty = signal<boolean>(false);

  readonly currentFrame = signal<number>(0);
  readonly isPlaying = signal<boolean>(false);
  readonly selectedClipId = signal<string | null>(null);
  readonly selectedSubtitleId = signal<string | null>(null);
  readonly selectedAssetId = signal<string | null>(null);

  readonly showCheckerboard = signal<boolean>(true);
  readonly bypassColorGrade = signal<boolean>(false);
  readonly snapEnabled = signal<boolean>(true);
  readonly timelineZoom = signal<number>(4); // pixels per frame

  private undoStack: CinetyrProject[] = [];
  private redoStack: CinetyrProject[] = [];
  private coalesceTimer: ReturnType<typeof setTimeout> | null = null;
  private coalesceActive = false;

  readonly canUndoSignal = signal<boolean>(false);
  readonly canRedoSignal = signal<boolean>(false);

  readonly hasProject = computed(() => this.project() !== null);

  readonly totalFrames = computed(() => {
    const p = this.project();
    if (!p) {
      return 0;
    }
    const clipEnd = p.clips.reduce((m, c) => Math.max(m, c.startFrame + c.durationFrames), 0);
    const subEnd = p.subtitles.reduce((m, s) => Math.max(m, s.endFrame), 0);
    return Math.max(clipEnd, subEnd);
  });

  readonly selectedClip = computed<Clip | null>(() => {
    const p = this.project();
    const id = this.selectedClipId();
    if (!p || !id) {
      return null;
    }
    return p.clips.find((c) => c.id === id) ?? null;
  });

  readonly selectedSubtitle = computed<SubtitleCue | null>(() => {
    const p = this.project();
    const id = this.selectedSubtitleId();
    if (!p || !id) {
      return null;
    }
    return p.subtitles.find((s) => s.id === id) ?? null;
  });

  readonly selectedAsset = computed<MediaAsset | null>(() => {
    const p = this.project();
    const directId = this.selectedAssetId();
    if (!p) {
      return null;
    }
    if (directId) {
      return p.assets.find((a) => a.id === directId) ?? null;
    }
    const clip = this.selectedClip();
    if (clip) {
      return p.assets.find((a) => a.id === clip.assetId) ?? null;
    }
    return null;
  });

  createBlankProject(name: string, width: number, height: number, fps: number, staticSec = 5): void {
    const proj: CinetyrProject = {
      schemaVersion: 1,
      id: makeId('prj'),
      name: name.trim() || 'Untitled Cinematic',
      settings: {
        fps: Math.max(1, fps),
        width: Math.max(16, width),
        height: Math.max(16, height),
        backgroundColor: '#000000',
        inFrame: null,
        outFrame: null,
        defaultStaticSeconds: staticSec,
      },
      assets: [],
      tracks: [
        this.makeTrack('Video 1', 'video', 0),
        this.makeTrack('Video 2', 'video', 1),
        this.makeTrack('Audio 1', 'audio', 0),
        this.makeTrack('Subtitles', 'subtitle', 100),
      ],
      clips: [],
      subtitles: [],
      updatedAt: String(Math.floor(Date.now() / 1000)),
    };
    this.setProject(proj, null);
  }

  loadDemoProject(): void {
    const v1 = this.makeTrack('Video 1 — BG', 'video', 0);
    const v2 = this.makeTrack('Video 2 — Celari FX', 'video', 1);
    const a1 = this.makeTrack('Audio 1 — Score', 'audio', 0);
    const s1 = this.makeTrack('Subtitles', 'subtitle', 100);

    const bgAsset: MediaAsset = {
      kind: 'imageSequence',
      id: 'ast_demo_bg',
      name: 'castle_bg',
      pattern: 'castle_bg_%04d.png',
      sourceDir: '/demo/castle_bg',
      width: 1280,
      height: 720,
      bitDepth: 8,
      colorType: 'RGBA',
      hasAlpha: true,
      totalBytes: 42_000_000,
      startIndex: 1,
      endIndex: 120,
      frameFiles: [],
      missingFrames: [],
      missingPolicy: 'holdPrevious',
      interpretedFps: 24,
      heterogeneousDimensions: false,
      warnings: [],
      celariManifestPath: '/demo/castle_bg/manifest_export.json',
      thumbnailPath: null,
      demoColor: '#1b2b4b',
    };

    const fgAsset: MediaAsset = {
      kind: 'imageSequence',
      id: 'ast_demo_hero',
      name: 'hero_cloak',
      pattern: 'hero_cloak_%04d.png',
      sourceDir: '/demo/hero_cloak',
      width: 1280,
      height: 720,
      bitDepth: 8,
      colorType: 'RGBA',
      hasAlpha: true,
      totalBytes: 18_000_000,
      startIndex: 1,
      endIndex: 72,
      frameFiles: [],
      missingFrames: [34, 35],
      missingPolicy: 'holdPrevious',
      interpretedFps: 24,
      heterogeneousDimensions: false,
      warnings: ['2 missing frame(s) detected'],
      celariManifestPath: null,
      thumbnailPath: null,
      demoColor: '#38d9a9',
    };

    const audAsset: MediaAsset = {
      kind: 'audioFile',
      id: 'ast_demo_score',
      name: 'intro_theme_master.wav',
      filePath: '/demo/intro_theme_master.wav',
      durationSecs: 6.0,
      sampleRate: 48000,
      channels: 2,
      totalBytes: 1_152_000,
      waveformPeaks: Array.from({ length: 128 }, (_, i) =>
        Math.min(1, Math.max(0.08, Math.abs(Math.sin(i * 0.19)) * 0.72 + Math.abs(Math.cos(i * 0.43)) * 0.28)),
      ),
      celariManifestPath: null,
      warnings: [],
    };

    const proj: CinetyrProject = {
      schemaVersion: 1,
      id: makeId('prj'),
      name: 'Divyr Intro — Demo Cinematic',
      settings: {
        fps: 24,
        width: 1280,
        height: 720,
        backgroundColor: '#0a0d14',
        inFrame: 0,
        outFrame: 120,
        defaultStaticSeconds: 5,
      },
      assets: [bgAsset, fgAsset, audAsset],
      tracks: [v1, v2, a1, s1],
      clips: [
        this.makeClip(bgAsset.id, v1.id, 'Castle Establishing', 0, 120),
        {
          ...this.makeClip(fgAsset.id, v2.id, 'Hero Entrance (Celari)', 24, 72),
          fadeInFrames: 12,
          fadeOutFrames: 12,
          blendMode: 'screen',
          opacity: 0.92,
        },
        this.makeClip(audAsset.id, a1.id, 'Intro Theme Master', 0, 120),
      ],
      subtitles: [
        {
          id: makeId('sub'),
          trackId: s1.id,
          startFrame: 12,
          endFrame: 56,
          text: 'Beyond the obsidian gate, the signal awakens.',
        },
        {
          id: makeId('sub'),
          trackId: s1.id,
          startFrame: 66,
          endFrame: 112,
          text: 'Welcome to Divyr.',
        },
      ],
      updatedAt: String(Math.floor(Date.now() / 1000)),
    };
    this.setProject(proj, null);
    this.selectedClipId.set(proj.clips[1].id);
  }

  setProject(proj: CinetyrProject, path: string | null): void {
    this.project.set(proj);
    this.projectPath.set(path);
    this.dirty.set(false);
    this.currentFrame.set(0);
    this.isPlaying.set(false);
    this.selectedClipId.set(null);
    this.selectedSubtitleId.set(null);
    this.selectedAssetId.set(null);
    this.undoStack = [];
    this.redoStack = [];
    this.syncHistoryFlags();
  }

  closeProject(): void {
    this.project.set(null);
    this.projectPath.set(null);
    this.dirty.set(false);
    this.isPlaying.set(false);
    this.selectedClipId.set(null);
    this.selectedSubtitleId.set(null);
    this.selectedAssetId.set(null);
    this.undoStack = [];
    this.redoStack = [];
    this.syncHistoryFlags();
  }

  markSaved(path?: string): void {
    if (path) {
      this.projectPath.set(path);
    }
    this.dirty.set(false);
  }

  undo(): void {
    const current = this.project();
    if (!current || this.undoStack.length === 0) {
      return;
    }
    const prev = this.undoStack.pop()!;
    this.redoStack.push(cloneProject(current));
    this.project.set(prev);
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  redo(): void {
    const current = this.project();
    if (!current || this.redoStack.length === 0) {
      return;
    }
    const next = this.redoStack.pop()!;
    this.undoStack.push(cloneProject(current));
    this.project.set(next);
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  private commit(mutator: (draft: CinetyrProject) => void, coalesce = false): void {
    const current = this.project();
    if (!current) {
      return;
    }
    if (!coalesce || !this.coalesceActive) {
      this.undoStack.push(cloneProject(current));
      if (this.undoStack.length > MAX_HISTORY) {
        this.undoStack.shift();
      }
      this.redoStack = [];
      if (coalesce) {
        this.coalesceActive = true;
      }
    }
    if (coalesce) {
      if (this.coalesceTimer) {
        clearTimeout(this.coalesceTimer);
      }
      this.coalesceTimer = setTimeout(() => {
        this.coalesceActive = false;
      }, 450);
    }

    const next = cloneProject(current);
    mutator(next);
    next.updatedAt = String(Math.floor(Date.now() / 1000));
    this.project.set(next);
    this.dirty.set(true);
    this.syncHistoryFlags();
  }

  private syncHistoryFlags(): void {
    this.canUndoSignal.set(this.undoStack.length > 0);
    this.canRedoSignal.set(this.redoStack.length > 0);
  }

  private makeTrack(name: string, kind: TrackKind, zIndex: number): Track {
    return {
      id: makeId('trk'),
      name,
      kind,
      zIndex,
      visible: true,
      muted: false,
      solo: false,
      locked: false,
      gainDb: 0,
      pan: 0,
    };
  }

  private makeClip(assetId: string, trackId: string, name: string, startFrame: number, durationFrames: number): Clip {
    return {
      id: makeId('clp'),
      assetId,
      trackId,
      name,
      startFrame: Math.max(0, Math.round(startFrame)),
      durationFrames: Math.max(1, Math.round(durationFrames)),
      trimStartFrames: 0,
      trimEndFrames: 0,
      fadeInFrames: 0,
      fadeOutFrames: 0,
      opacity: 1,
      fitMode: 'contain',
      transform: { x: 0, y: 0, scaleX: 1, scaleY: 1, rotationDeg: 0 },
      blendMode: 'normal',
      colorGrade: createNeutralColorGrade(),
      gainDb: 0,
      pan: 0,
    };
  }

  addAssets(assets: MediaAsset[]): void {
    if (assets.length === 0) {
      return;
    }
    this.commit((p) => {
      p.assets.push(...assets);
    });
  }

  updateAsset(assetId: string, patch: Partial<MediaAsset>): void {
    this.commit((p) => {
      const idx = p.assets.findIndex((a) => a.id === assetId);
      if (idx >= 0) {
        p.assets[idx] = { ...p.assets[idx], ...patch } as MediaAsset;
      }
    });
  }

  replaceAsset(refreshed: MediaAsset): void {
    this.commit((p) => {
      const idx = p.assets.findIndex((a) => a.id === refreshed.id);
      if (idx >= 0) {
        p.assets[idx] = refreshed;
      }
    });
  }

  setAssetThumbnail(assetId: string, thumbnailPath: string): void {
    const p = this.project();
    if (!p) {
      return;
    }
    const next = {
      ...p,
      assets: p.assets.map((a) =>
        a.id === assetId && a.kind !== 'audioFile' ? { ...a, thumbnailPath } : a,
      ),
    };
    this.project.set(next);
  }

  setAssetWaveform(assetId: string, peaks: number[], durationSecs: number, sampleRate: number, channels: number): void {
    const p = this.project();
    if (!p) {
      return;
    }
    const next = {
      ...p,
      assets: p.assets.map((a) =>
        a.id === assetId && a.kind === 'audioFile'
          ? { ...a, waveformPeaks: peaks, durationSecs: durationSecs || a.durationSecs, sampleRate, channels }
          : a,
      ),
    };
    this.project.set(next);
  }

  setMissingPolicy(assetId: string, policy: MissingFramePolicy): void {
    this.commit((p) => {
      const asset = p.assets.find((a) => a.id === assetId);
      if (asset && asset.kind === 'imageSequence') {
        asset.missingPolicy = policy;
      }
    });
  }

  setInterpretedFps(assetId: string, fps: number): void {
    this.commit((p) => {
      const asset = p.assets.find((a) => a.id === assetId);
      if (asset && asset.kind === 'imageSequence') {
        asset.interpretedFps = Math.max(1, fps);
      }
    });
  }

  defaultDurationForAsset(asset: MediaAsset): number {
    const p = this.project();
    const fps = p?.settings.fps ?? 24;
    const staticSec = p?.settings.defaultStaticSeconds ?? 5;
    if (asset.kind === 'imageSequence') {
      const count =
        asset.missingPolicy === 'skip'
          ? asset.frameFiles.length
          : asset.frameFiles.length + asset.missingFrames.length || asset.endIndex - asset.startIndex + 1;
      const srcFps = asset.interpretedFps > 0 ? asset.interpretedFps : fps;
      return Math.max(1, Math.round((Math.max(1, count) / srcFps) * fps));
    }
    if (asset.kind === 'staticImage') {
      return Math.max(1, fps * staticSec);
    }
    return Math.max(1, Math.round(asset.durationSecs * fps));
  }

  addAssetToTimeline(assetId: string, targetTrackId?: string, atFrame?: number): void {
    const p = this.project();
    if (!p) {
      return;
    }
    const asset = p.assets.find((a) => a.id === assetId);
    if (!asset) {
      return;
    }
    const desiredKind: TrackKind = asset.kind === 'audioFile' ? 'audio' : 'video';
    const track =
      p.tracks.find((t) => t.id === targetTrackId && t.kind === desiredKind) ??
      p.tracks.find((t) => t.kind === desiredKind);
    if (!track) {
      return;
    }
    const start = atFrame ?? this.currentFrame();
    const dur = this.defaultDurationForAsset(asset);
    const clip = this.makeClip(asset.id, track.id, asset.name, start, dur);
    this.commit((draft) => {
      draft.clips.push(clip);
    });
    this.selectedClipId.set(clip.id);
    this.selectedSubtitleId.set(null);
  }

  addTrack(kind: TrackKind): void {
    this.commit((p) => {
      const count = p.tracks.filter((t) => t.kind === kind).length + 1;
      const name = kind === 'video' ? `Video ${count}` : kind === 'audio' ? `Audio ${count}` : `Subtitles ${count}`;
      const maxZ = p.tracks.filter((t) => t.kind === kind).reduce((m, t) => Math.max(m, t.zIndex), -1);
      p.tracks.push(this.makeTrack(name, kind, maxZ + 1));
    });
  }

  updateTrack(trackId: string, patch: Partial<Track>): void {
    this.commit((p) => {
      const t = p.tracks.find((tr) => tr.id === trackId);
      if (t) {
        Object.assign(t, patch);
      }
    });
  }

  updateClip(clipId: string, patch: Partial<Clip>, coalesce = false): void {
    this.commit((p) => {
      const c = p.clips.find((cl) => cl.id === clipId);
      if (c) {
        Object.assign(c, patch);
        c.startFrame = Math.max(0, Math.round(c.startFrame));
        c.durationFrames = Math.max(1, Math.round(c.durationFrames));
      }
    }, coalesce);
  }

  updateClipTransform(clipId: string, patch: Partial<Clip['transform']>, coalesce = false): void {
    this.commit((p) => {
      const c = p.clips.find((cl) => cl.id === clipId);
      if (c) {
        c.transform = { ...c.transform, ...patch };
      }
    }, coalesce);
  }

  updateClipColorGrade(clipId: string, patch: Partial<ColorGrade>, coalesce = true): void {
    this.commit((p) => {
      const c = p.clips.find((cl) => cl.id === clipId);
      if (c) {
        c.colorGrade = { ...c.colorGrade, ...patch };
      }
    }, coalesce);
  }

  resetClipColorGrade(clipId: string): void {
    this.commit((p) => {
      const c = p.clips.find((cl) => cl.id === clipId);
      if (c) {
        c.colorGrade = createNeutralColorGrade();
      }
    });
  }

  snapFrame(candidate: number, excludeClipId?: string): number {
    if (!this.snapEnabled()) {
      return Math.max(0, Math.round(candidate));
    }
    const p = this.project();
    if (!p) {
      return Math.max(0, Math.round(candidate));
    }
    const threshold = Math.max(2, Math.round(8 / Math.max(0.5, this.timelineZoom())));
    const targets: number[] = [0, this.currentFrame()];
    if (p.settings.inFrame !== null) targets.push(p.settings.inFrame);
    if (p.settings.outFrame !== null) targets.push(p.settings.outFrame);
    for (const c of p.clips) {
      if (c.id === excludeClipId) continue;
      targets.push(c.startFrame, c.startFrame + c.durationFrames);
    }
    let best = Math.round(candidate);
    let bestDist = threshold + 1;
    for (const t of targets) {
      const d = Math.abs(t - candidate);
      if (d <= threshold && d < bestDist) {
        best = t;
        bestDist = d;
      }
    }
    return Math.max(0, best);
  }

  splitSelectedClip(): void {
    const clipId = this.selectedClipId();
    const frame = this.currentFrame();
    if (!clipId) {
      return;
    }
    this.commit((p) => {
      const idx = p.clips.findIndex((c) => c.id === clipId);
      if (idx < 0) return;
      const c = p.clips[idx];
      if (frame <= c.startFrame || frame >= c.startFrame + c.durationFrames) {
        return;
      }
      const leftDur = frame - c.startFrame;
      const rightDur = c.durationFrames - leftDur;
      const right: Clip = {
        ...JSON.parse(JSON.stringify(c)),
        id: makeId('clp'),
        startFrame: frame,
        durationFrames: rightDur,
        trimStartFrames: c.trimStartFrames + leftDur,
        fadeInFrames: 0,
      };
      c.durationFrames = leftDur;
      c.fadeOutFrames = 0;
      p.clips.splice(idx + 1, 0, right);
      this.selectedClipId.set(right.id);
    });
  }

  duplicateSelectedClip(): void {
    const clipId = this.selectedClipId();
    if (!clipId) {
      return;
    }
    this.commit((p) => {
      const c = p.clips.find((cl) => cl.id === clipId);
      if (!c) return;
      const dup: Clip = {
        ...JSON.parse(JSON.stringify(c)),
        id: makeId('clp'),
        startFrame: c.startFrame + c.durationFrames,
      };
      p.clips.push(dup);
      this.selectedClipId.set(dup.id);
    });
  }

  deleteSelected(): void {
    const clipId = this.selectedClipId();
    const subId = this.selectedSubtitleId();
    if (clipId) {
      this.commit((p) => {
        p.clips = p.clips.filter((c) => c.id !== clipId);
      });
      this.selectedClipId.set(null);
    } else if (subId) {
      this.commit((p) => {
        p.subtitles = p.subtitles.filter((s) => s.id !== subId);
      });
      this.selectedSubtitleId.set(null);
    }
  }

  addSubtitleCue(text = 'Subtitle text'): void {
    const p = this.project();
    if (!p) return;
    const track = p.tracks.find((t) => t.kind === 'subtitle');
    if (!track) return;
    const start = this.currentFrame();
    const end = start + Math.max(24, p.settings.fps * 2);
    const cue: SubtitleCue = { id: makeId('sub'), trackId: track.id, startFrame: start, endFrame: end, text };
    this.commit((draft) => {
      draft.subtitles.push(cue);
    });
    this.selectedSubtitleId.set(cue.id);
    this.selectedClipId.set(null);
  }

  addSubtitlesBulk(cues: SubtitleCue[]): void {
    if (cues.length === 0) return;
    this.commit((p) => {
      p.subtitles.push(...cues);
    });
  }

  updateSubtitle(id: string, patch: Partial<SubtitleCue>, coalesce = false): void {
    this.commit((p) => {
      const cue = p.subtitles.find((s) => s.id === id);
      if (cue) {
        Object.assign(cue, patch);
        cue.startFrame = Math.max(0, Math.round(cue.startFrame));
        cue.endFrame = Math.max(cue.startFrame + 1, Math.round(cue.endFrame));
      }
    }, coalesce);
  }

  updateProjectSettings(patch: Partial<CinetyrProject['settings']>, name?: string): void {
    this.commit((p) => {
      if (name !== undefined) {
        p.name = name;
      }
      p.settings = { ...p.settings, ...patch };
    });
  }

  setInMarker(frame?: number): void {
    const f = Math.max(0, Math.round(frame ?? this.currentFrame()));
    this.commit((p) => {
      p.settings.inFrame = f;
    });
  }

  setOutMarker(frame?: number): void {
    const f = Math.max(1, Math.round(frame ?? this.currentFrame()));
    this.commit((p) => {
      p.settings.outFrame = f;
    });
  }

  clearInOut(): void {
    this.commit((p) => {
      p.settings.inFrame = null;
      p.settings.outFrame = null;
    });
  }
}
