export type AppView = 'remote' | 'host' | 'export';

export type ResolutionPreset = 'low' | 'hd' | 'sd' | 'full';

export type ConnectionMode = 'preview' | 'live';

export type ConnectionState = 'locked' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type MonitorIndex = 1 | 2 | 0;

export interface StreamSettings {
  preset: ResolutionPreset;
  scale: number; // 0.35 | 0.5 | 0.75 | 1.0
  fps: number; // 15 - 60
  quality: number; // 30 - 90
  dirtyFrameSkip: boolean;
  dpiAware: boolean;
  antiSleep: boolean;
  audioEnabled: boolean;
}

export interface ConnectedDevice {
  id: string;
  device: string;
  ip: string;
  route: 'WiFi LAN' | 'Cloudflare Tunnel';
  ssid: string;
  connectedAt: string;
  latencyMs: number;
  active: boolean;
}

export interface HostConfig {
  hostName: string;
  localIp: string;
  port: number;
  tunnelUrl: string;
  pin: string;
  version: string;
  buildDate: string;
  activeLinkType: 'lan' | 'tunnel';
}

export interface RemoteLogEntry {
  id: string;
  time: string;
  action: string;
  detail: string;
}

export const RESOLUTION_MAP: Record<ResolutionPreset, { label: string; scale: number; percent: string; desc: string }> = {
  low: { label: 'Low', scale: 0.35, percent: '35%', desc: 'Hemat kuota & sinyal lemah' },
  hd: { label: 'HD', scale: 0.5, percent: '50%', desc: 'Responsif untuk jaringan seluler' },
  sd: { label: 'Balanced', scale: 0.75, percent: '75%', desc: 'Tajam dan stabil untuk harian' },
  full: { label: 'Native', scale: 1.0, percent: '100%', desc: 'Resolusi fisik penuh tanpa skala' },
};
