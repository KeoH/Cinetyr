import { Injectable } from '@angular/core';
import { Channel, invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  AudioProbe,
  CinetyrProject,
  ExportOptions,
  ExportProgressEvent,
  ExportResult,
  MediaAsset,
  ScanResult,
  SidecarStatus,
  SubtitleCue,
} from '../../shared/models';

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    ('__TAURI_INTERNALS__' in window || '__TAURI__' in window)
  );
}

@Injectable({ providedIn: 'root' })
export class CinetyrIpcService {
  readonly isDesktop = isTauriRuntime();

  mediaUrl(absPath: string | null | undefined): string {
    if (!absPath) {
      return '';
    }
    if (!this.isDesktop) {
      return '';
    }
    return `cinetyr-media://localhost/?path=${encodeURIComponent(absPath)}`;
  }

  async pickFolder(title = 'Select Folder'): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await open({ directory: true, multiple: false, title });
    return typeof res === 'string' ? res : null;
  }

  async pickMediaFiles(title = 'Select PNG or Audio Files'): Promise<string[]> {
    if (!this.isDesktop) {
      return [];
    }
    const res = await open({
      multiple: true,
      title,
      filters: [
        { name: 'Media', extensions: ['png', 'wav', 'mp3', 'ogg', 'flac', 'json'] },
        { name: 'PNG Images', extensions: ['png'] },
        { name: 'Audio', extensions: ['wav', 'mp3', 'ogg', 'flac'] },
      ],
    });
    if (Array.isArray(res)) {
      return res;
    }
    return typeof res === 'string' ? [res] : [];
  }

  async pickProjectOpen(): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await open({
      multiple: false,
      title: 'Open Cinetyr Project',
      filters: [{ name: 'Cinetyr Project', extensions: ['json'] }],
    });
    return typeof res === 'string' ? res : null;
  }

  async pickProjectSave(defaultName: string): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await save({
      title: 'Save Cinetyr Project',
      defaultPath: `${defaultName}.cinetyr.json`,
      filters: [{ name: 'Cinetyr Project', extensions: ['json'] }],
    });
    return res ?? null;
  }

  async pickSrtOpen(): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await open({
      multiple: false,
      title: 'Import Subtitles (.srt)',
      filters: [{ name: 'SubRip Subtitles', extensions: ['srt'] }],
    });
    return typeof res === 'string' ? res : null;
  }

  async pickSrtSave(defaultName: string): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await save({
      title: 'Export Subtitles (.srt)',
      defaultPath: `${defaultName}.srt`,
      filters: [{ name: 'SubRip Subtitles', extensions: ['srt'] }],
    });
    return res ?? null;
  }

  async pickExportOutput(defaultName: string, ext: string): Promise<string | null> {
    if (!this.isDesktop) {
      return null;
    }
    const res = await save({
      title: 'Export Video',
      defaultPath: `${defaultName}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    });
    return res ?? null;
  }

  async scanMediaPaths(
    paths: string[],
    recursive = false,
    defaultFps = 24,
    forceSingleFrame = false,
  ): Promise<ScanResult> {
    if (!this.isDesktop) {
      return { assets: [], warnings: ['Browser demo mode cannot scan local disk paths.'], sequenceProbes: [] };
    }
    return invoke<ScanResult>('scan_media_paths', {
      paths,
      recursive,
      defaultFps,
      forceSingleFrame,
    });
  }

  async refreshSequence(asset: MediaAsset): Promise<MediaAsset> {
    if (!this.isDesktop) {
      return asset;
    }
    return invoke<MediaAsset>('refresh_sequence', { asset });
  }

  async generateThumbnails(sourcePaths: string[], maxWidth = 240): Promise<Record<string, string>> {
    if (!this.isDesktop || sourcePaths.length === 0) {
      return {};
    }
    return invoke<Record<string, string>>('generate_thumbnails', { sourcePaths, maxWidth });
  }

  async extractAudioWaveform(filePath: string, bucketCount = 256): Promise<AudioProbe> {
    if (!this.isDesktop) {
      return { durationSecs: 0, sampleRate: 48000, channels: 2, peaks: [] };
    }
    return invoke<AudioProbe>('extract_audio_waveform', { filePath, bucketCount });
  }

  async saveProject(path: string, project: CinetyrProject): Promise<void> {
    if (!this.isDesktop) {
      const blob = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = path.endsWith('.json') ? path : `${project.name}.cinetyr.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      return;
    }
    return invoke<void>('save_project', { path, project });
  }

  async loadProject(path: string): Promise<CinetyrProject> {
    return invoke<CinetyrProject>('load_project', { path });
  }

  async importSrt(path: string, trackId: string, fps: number): Promise<SubtitleCue[]> {
    if (!this.isDesktop) {
      return [];
    }
    return invoke<SubtitleCue[]>('import_srt', { path, trackId, fps });
  }

  async exportSrt(path: string, cues: SubtitleCue[], fps: number): Promise<void> {
    if (!this.isDesktop) {
      return;
    }
    return invoke<void>('export_srt', { path, cues, fps });
  }

  async checkFfmpegSidecar(): Promise<SidecarStatus> {
    if (!this.isDesktop) {
      return {
        available: false,
        versionLine: 'Browser preview mode (FFmpeg sidecar runs in desktop app)',
        pathHint: 'desktop-only',
      };
    }
    return invoke<SidecarStatus>('check_ffmpeg_sidecar');
  }

  async startExport(
    project: CinetyrProject,
    options: ExportOptions,
    onProgress: (ev: ExportProgressEvent) => void,
  ): Promise<ExportResult> {
    if (!this.isDesktop) {
      return {
        success: false,
        cancelled: false,
        outputPath: options.outputPath,
        commandLine: '',
        stderrLog: '',
        elapsedSecs: 0,
        error: 'Export requires the Cinetyr desktop application.',
      };
    }
    const channel = new Channel<ExportProgressEvent>();
    channel.onmessage = (msg) => onProgress(msg);
    return invoke<ExportResult>('start_export', { project, options, onProgress: channel });
  }

  async cancelExport(): Promise<boolean> {
    if (!this.isDesktop) {
      return false;
    }
    return invoke<boolean>('cancel_export');
  }

  async revealInFolder(path: string): Promise<void> {
    if (!this.isDesktop) {
      return;
    }
    return invoke<void>('reveal_in_folder', { path });
  }

  async openMediaFile(path: string): Promise<void> {
    if (!this.isDesktop) {
      return;
    }
    return invoke<void>('open_media_file', { path });
  }

  async listenDragDrop(
    onDrop: (paths: string[]) => void,
    onHover?: (hovering: boolean) => void,
  ): Promise<() => void> {
    if (!this.isDesktop) {
      return () => {};
    }
    const webview = getCurrentWebview();
    return webview.onDragDropEvent((event) => {
      if (event.payload.type === 'enter' || event.payload.type === 'over') {
        onHover?.(true);
      } else if (event.payload.type === 'leave') {
        onHover?.(false);
      } else if (event.payload.type === 'drop') {
        onHover?.(false);
        if (event.payload.paths.length > 0) {
          onDrop(event.payload.paths);
        }
      }
    });
  }
}
