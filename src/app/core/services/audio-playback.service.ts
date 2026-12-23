import { inject, Injectable } from '@angular/core';
import { CinetyrProject } from '../../shared/models';
import { CinetyrIpcService } from './cinetyr-ipc.service';

interface ActiveVoice {
  source: AudioBufferSourceNode;
  gain: GainNode;
  pan: StereoPannerNode;
}

@Injectable({ providedIn: 'root' })
export class AudioPlaybackService {
  private readonly ipc = inject(CinetyrIpcService);
  private ctx: AudioContext | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private voices: ActiveVoice[] = [];

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
      return null;
    }
    if (!this.ctx) {
      this.ctx = new AudioContext();
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  private async getBuffer(filePath: string): Promise<AudioBuffer | null> {
    const cached = this.buffers.get(filePath);
    if (cached) {
      return cached;
    }
    const url = this.ipc.mediaUrl(filePath);
    if (!url) {
      return null;
    }
    const ctx = this.ensureContext();
    if (!ctx) {
      return null;
    }
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const ab = await res.arrayBuffer();
      const buf = await ctx.decodeAudioData(ab);
      this.buffers.set(filePath, buf);
      return buf;
    } catch {
      return null;
    }
  }

  async playFrom(project: CinetyrProject, startFrame: number): Promise<void> {
    this.stop();
    const ctx = this.ensureContext();
    if (!ctx) return;

    const fps = Math.max(1, project.settings.fps);
    const playheadSec = startFrame / fps;
    const anySolo = project.tracks.some((t) => t.kind === 'audio' && t.solo);

    for (const clip of project.clips) {
      const track = project.tracks.find((t) => t.id === clip.trackId && t.kind === 'audio');
      if (!track || track.muted || (anySolo && !track.solo)) continue;
      const asset = project.assets.find((a) => a.id === clip.assetId && a.kind === 'audioFile');
      if (!asset || asset.kind !== 'audioFile') continue;

      const clipEnd = clip.startFrame + clip.durationFrames;
      if (clipEnd <= startFrame) continue;

      const buf = await this.getBuffer(asset.filePath);
      if (!buf) continue;

      const source = ctx.createBufferSource();
      source.buffer = buf;

      const gain = ctx.createGain();
      const linearDb = clip.gainDb + track.gainDb;
      gain.gain.value = linearDb <= -60 ? 0 : Math.pow(10, linearDb / 20);

      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, clip.pan + track.pan));

      source.connect(gain);
      gain.connect(pan);
      pan.connect(ctx.destination);

      const clipStartSec = clip.startFrame / fps;
      const clipDurSec = clip.durationFrames / fps;
      const delaySec = Math.max(0, clipStartSec - playheadSec);
      const offsetInClip = Math.max(0, playheadSec - clipStartSec);
      const bufOffset = Math.min(buf.duration, clip.trimStartFrames / fps + offsetInClip);
      const playDur = Math.max(0.01, Math.min(buf.duration - bufOffset, clipDurSec - offsetInClip));

      source.start(ctx.currentTime + delaySec, bufOffset, playDur);
      this.voices.push({ source, gain, pan });
    }
  }

  stop(): void {
    for (const v of this.voices) {
      try {
        v.source.stop();
        v.source.disconnect();
        v.gain.disconnect();
        v.pan.disconnect();
      } catch {
        // Already stopped
      }
    }
    this.voices = [];
  }
}
