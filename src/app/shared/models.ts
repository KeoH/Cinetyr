export type MissingFramePolicy = 'holdPrevious' | 'transparent' | 'skip';
export type TrackKind = 'video' | 'audio' | 'subtitle';
export type FitMode = 'contain' | 'cover' | 'original';
export type BlendMode = 'normal' | 'multiply' | 'screen' | 'add' | 'overlay';
export type ExportPreset =
  | 'webH264Mp4'
  | 'highCompressionH265'
  | 'webAlphaVp9Webm'
  | 'masterProRes4444Mov'
  | 'divyrCinematicMp4';
export type SpeedPreset = 'fast' | 'balanced' | 'maxCompression';
export type SubtitleMode = 'none' | 'burnIn' | 'soft';

export interface FrameEntry {
  index: number;
  path: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface ImageSequenceAsset {
  kind: 'imageSequence';
  id: string;
  name: string;
  pattern: string;
  sourceDir: string;
  width: number;
  height: number;
  bitDepth: number;
  colorType: string;
  hasAlpha: boolean;
  totalBytes: number;
  startIndex: number;
  endIndex: number;
  frameFiles: FrameEntry[];
  missingFrames: number[];
  missingPolicy: MissingFramePolicy;
  interpretedFps: number;
  heterogeneousDimensions: boolean;
  warnings: string[];
  celariManifestPath: string | null;
  thumbnailPath: string | null;
  /** Browser demo-mode synthetic preview color */
  demoColor?: string;
}

export interface StaticImageAsset {
  kind: 'staticImage';
  id: string;
  name: string;
  filePath: string;
  width: number;
  height: number;
  bitDepth: number;
  colorType: string;
  hasAlpha: boolean;
  totalBytes: number;
  warnings: string[];
  thumbnailPath: string | null;
  demoColor?: string;
}

export interface AudioFileAsset {
  kind: 'audioFile';
  id: string;
  name: string;
  filePath: string;
  durationSecs: number;
  sampleRate: number;
  channels: number;
  totalBytes: number;
  waveformPeaks: number[];
  celariManifestPath: string | null;
  warnings: string[];
}

export type MediaAsset = ImageSequenceAsset | StaticImageAsset | AudioFileAsset;

export interface ProjectSettings {
  fps: number;
  width: number;
  height: number;
  backgroundColor: string;
  inFrame: number | null;
  outFrame: number | null;
  defaultStaticSeconds: number;
}

export interface Track {
  id: string;
  name: string;
  kind: TrackKind;
  zIndex: number;
  visible: boolean;
  muted: boolean;
  solo: boolean;
  locked: boolean;
  gainDb: number;
  pan: number;
}

export interface Transform {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  rotationDeg: number;
}

export interface ColorGrade {
  enabled: boolean;
  exposureEv: number;
  brightness: number;
  contrast: number;
  saturation: number;
  gamma: number;
  temperature: number;
  tint: number;
  shadows: [number, number, number];
  midtones: [number, number, number];
  highlights: [number, number, number];
}

export interface Clip {
  id: string;
  assetId: string;
  trackId: string;
  name: string;
  startFrame: number;
  durationFrames: number;
  trimStartFrames: number;
  trimEndFrames: number;
  fadeInFrames: number;
  fadeOutFrames: number;
  opacity: number;
  fitMode: FitMode;
  transform: Transform;
  blendMode: BlendMode;
  colorGrade: ColorGrade;
  gainDb: number;
  pan: number;
}

export interface SubtitleCue {
  id: string;
  trackId: string;
  startFrame: number;
  endFrame: number;
  text: string;
}

export interface CinetyrProject {
  schemaVersion: number;
  id: string;
  name: string;
  settings: ProjectSettings;
  assets: MediaAsset[];
  tracks: Track[];
  clips: Clip[];
  subtitles: SubtitleCue[];
  updatedAt: string;
}

export interface ProbeSequenceInfo {
  targetFile: string;
  pattern: string;
  frameCount: number;
  startIndex: number;
  endIndex: number;
  sourceDir: string;
}

export interface ScanResult {
  assets: MediaAsset[];
  warnings: string[];
  sequenceProbes: ProbeSequenceInfo[];
}

export interface AudioProbe {
  durationSecs: number;
  sampleRate: number;
  channels: number;
  peaks: number[];
}

export interface SidecarStatus {
  available: boolean;
  versionLine: string;
  pathHint: string;
}

export interface ExportOptions {
  outputPath: string;
  preset: ExportPreset;
  width: number;
  height: number;
  fps: number;
  useInOutRange: boolean;
  backgroundColor: string;
  rateControl: { mode: 'crf'; value: number } | { mode: 'bitrateMbps'; value: number };
  speedPreset: SpeedPreset;
  omitAudio: boolean;
  loudnormLufs: number | null;
  subtitleMode: SubtitleMode;
}

export interface ExportProgressEvent {
  currentFrame: number;
  totalFrames: number;
  percent: number;
  fps: number;
  speed: string;
  elapsedSecs: number;
  etaSecs: number;
  status: string;
}

export interface ExportResult {
  success: boolean;
  cancelled: boolean;
  outputPath: string;
  commandLine: string;
  stderrLog: string;
  elapsedSecs: number;
  error: string | null;
}

export function createNeutralColorGrade(): ColorGrade {
  return {
    enabled: true,
    exposureEv: 0,
    brightness: 0,
    contrast: 1,
    saturation: 1,
    gamma: 1,
    temperature: 0,
    tint: 0,
    shadows: [0, 0, 0],
    midtones: [0, 0, 0],
    highlights: [0, 0, 0],
  };
}

export function formatTimecode(frame: number, fps: number): string {
  const safeFps = Math.max(1, Math.round(fps));
  const f = Math.max(0, Math.floor(frame));
  const ff = f % safeFps;
  const totalSecs = Math.floor(f / safeFps);
  const ss = totalSecs % 60;
  const totalMins = Math.floor(totalSecs / 60);
  const mm = totalMins % 60;
  const hh = Math.floor(totalMins / 60);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}
