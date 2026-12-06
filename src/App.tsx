import React, { useEffect, useState } from 'react';
import { AppView, ConnectedDevice, ConnectionMode, ConnectionState, HostConfig, StreamSettings } from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';

const CAT_AVATAR_URL = '/bg_next.jpg';

const urlParams = new URLSearchParams(window.location.search);
const HOST_TOKEN = urlParams.get('ht') || '';
const IS_LOCAL_HOST = (() => {
  const h = window.location.hostname;
  if (urlParams.get('remote') === '1') return false;
  if (urlParams.get('host') === '1' && HOST_TOKEN) return true;
  return (h === '127.0.0.1' || h === 'localhost') && Boolean(HOST_TOKEN);
})();

if (HOST_TOKEN) {
  window.history.replaceState({}, '', IS_LOCAL_HOST ? '/?host=1' : '/');
}

const INITIAL_HOST_CONFIG: HostConfig = {
  hostName: 'MONITORING',
  localIp: window.location.hostname || '127.0.0.1',
  port: Number(window.location.port) || 8765,
  tunnelUrl: '',
  pin: '1234',
  version: '0.0.32',
  buildDate: '06 Dec 2026',
  activeLinkType: 'tunnel',
};

const INITIAL_STREAM_SETTINGS: StreamSettings = {
  preset: 'sd',
  scale: 0.75,
  fps: 25,
  quality: 55,
  dirtyFrameSkip: true,
  dpiAware: true,
  antiSleep: true,
  audioEnabled: false,
};

export default function App() {
  const isHost = IS_LOCAL_HOST;
  const [activeView, setActiveView] = useState<AppView>(isHost ? 'host' : 'remote');
  const [hostConfig, setHostConfig] = useState<HostConfig>(INITIAL_HOST_CONFIG);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(INITIAL_STREAM_SETTINGS);
  const [devices, setDevices] = useState<ConnectedDevice[]>([]);

  // Remote session state (live mode)
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('live');
  const [connectionState, setConnectionState] = useState<ConnectionState>('locked');
  const [liveHostUrl, setLiveHostUrl] = useState<string>(window.location.origin);
  const [avatarErr, setAvatarErr] = useState<boolean>(false);

  useEffect(() => {
    if (!isHost || !HOST_TOKEN) return;
    let active = true;
    const syncHostInfo = async () => {
      try {
        const res = await fetch('/api/host-info', {
          headers: { 'X-Host-Token': HOST_TOKEN },
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        setHostConfig((prev) => ({
          ...prev,
          hostName: data.hostName || prev.hostName,
          localIp: data.localIp || prev.localIp,
          port: data.port || prev.port,
          tunnelUrl: data.tunnelUrl || prev.tunnelUrl,
          pin: data.pin || prev.pin,
          version: data.version || prev.version,
          buildDate: data.buildDate || prev.buildDate,
          activeLinkType: data.tunnelUrl ? prev.activeLinkType : 'lan',
        }));
        if (data.settings) {
          setStreamSettings((prev) => ({
            ...prev,
            preset: data.settings.preset || prev.preset,
            scale: data.settings.scale ?? prev.scale,
            fps: data.settings.fps ?? prev.fps,
            quality: data.settings.quality ?? prev.quality,
          }));
        }
        if (Array.isArray(data.clients)) {
          setDevices(
            data.clients.map((c: any) => ({
              id: c.id || c.ip,
              device: c.device || 'Perangkat Lain',
              ip: c.ip,
              route: c.route || 'WiFi LAN',
              ssid: c.ssid || 'WiFi',
              connectedAt: 'Aktif',
              latencyMs: 12,
              active: true,
            }))
          );
        }
      } catch {
        // ignore if offline
      }
    };
    syncHostInfo();
    const timer = window.setInterval(syncHostInfo, 2500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isHost]);

  const handleUpdateHostConfig = (partial: Partial<HostConfig>) => {
    setHostConfig((prev) => ({ ...prev, ...partial }));
    if (partial.pin && HOST_TOKEN) {
      fetch('/api/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Host-Token': HOST_TOKEN },
        body: JSON.stringify({ pin: partial.pin }),
      }).catch(() => {});
    }
  };

  const handleUpdateSettings = (partial: Partial<StreamSettings>) => {
    setStreamSettings((prev) => {
      const next = { ...prev, ...partial };
      if (HOST_TOKEN) {
        fetch('/api/settings', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Host-Token': HOST_TOKEN },
          body: JSON.stringify({ scale: next.scale, fps: next.fps, quality: next.quality }),
        }).catch(() => {});
      }
      return next;
    });
  };

  const handleDisconnectDevice = (id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
    if (HOST_TOKEN) {
      fetch(`/api/clients/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: { 'X-Host-Token': HOST_TOKEN },
      }).catch(() => {});
    }
  };

  // Jika dibuka dari HP atau laptop lain, langsung tampilkan Remote Desk penuh layar
  if (!isHost) {
    return (
      <div className="min-h-dvh bg-[#0B0C0E] text-[#F3F4F6] flex flex-col">
        <RemoteDeskView
          hostConfig={hostConfig}
          streamSettings={streamSettings}
          onUpdateSettings={handleUpdateSettings}
          connectionMode={connectionMode}
          setConnectionMode={setConnectionMode}
          connectionState={connectionState}
          setConnectionState={setConnectionState}
          liveHostUrl={liveHostUrl}
          setLiveHostUrl={setLiveHostUrl}
        />
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#0D0F14] text-[#F3F4F6] flex flex-col">
      {/* Clean Minimal Utility Top Bar */}
      <header className="h-14 sticky top-0 z-40 bg-[#0D0F14]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-7 h-7 rounded-lg overflow-hidden border border-white/[0.12] bg-[#161A23] inline-flex items-center justify-center shrink-0">
            {!avatarErr ? (
              <img
                src={CAT_AVATAR_URL}
                alt="aizztea"
                referrerPolicy="no-referrer"
                onError={() => setAvatarErr(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <span className="text-[10px] font-bold text-[#9CA3AF]">AZ</span>
            )}
          </span>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-sm font-semibold text-[#F3F4F6] truncate">
              MONITORING by aizztea
            </span>
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#22C55E]/15 text-[#4ADE80] shrink-0">
              <span className="w-1.5 h-1.5 rounded-full bg-[#22C55E]" />
              Aktif
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveView(activeView === 'host' ? 'remote' : 'host')}
            className="h-8 px-3 rounded-lg bg-[#161A23] hover:bg-[#1E2330] border border-white/[0.1] text-xs font-medium text-[#E5E7EB] cursor-pointer transition-colors"
          >
            {activeView === 'host' ? 'Lihat Tampilan Remote' : 'Kembali ke Pengaturan'}
          </button>
        </div>
      </header>

      <div className="flex-1">
        {activeView === 'host' ? (
          <HostConsoleView
            hostConfig={hostConfig}
            hostToken={HOST_TOKEN}
            onUpdateHostConfig={handleUpdateHostConfig}
            streamSettings={streamSettings}
            onUpdateSettings={handleUpdateSettings}
            devices={devices}
            onDisconnectDevice={handleDisconnectDevice}
          />
        ) : (
          <RemoteDeskView
            hostConfig={hostConfig}
            streamSettings={streamSettings}
            onUpdateSettings={handleUpdateSettings}
            connectionMode={connectionMode}
            setConnectionMode={setConnectionMode}
            connectionState={connectionState}
            setConnectionState={setConnectionState}
            liveHostUrl={liveHostUrl}
            setLiveHostUrl={setLiveHostUrl}
          />
        )}
      </div>
    </div>
  );
}
