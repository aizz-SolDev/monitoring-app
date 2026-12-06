import React, { useEffect, useState } from 'react';
import { AppView, ConnectedDevice, ConnectionMode, ConnectionState, HostConfig, StreamSettings } from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';
import { SourceExportView } from './components/SourceExportView';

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
  hostName: 'MirroringASD-Host',
  localIp: window.location.hostname || '127.0.0.1',
  port: Number(window.location.port) || 8765,
  tunnelUrl: '',
  pin: '1234',
  version: '0.0.31',
  buildDate: '06 Dec 2026',
  activeLinkType: 'tunnel',
};

const INITIAL_STREAM_SETTINGS: StreamSettings = {
  preset: 'sd',
  scale: 0.75,
  fps: 30,
  quality: 62,
  dirtyFrameSkip: true,
  dpiAware: true,
  antiSleep: true,
  audioEnabled: false,
};

const INITIAL_DEVICES: ConnectedDevice[] = [];

const SAMPLE_TEST_DEVICES = [
  { device: 'Windows Laptop · Chrome', route: 'WiFi LAN' as const, ssid: 'Office-5GHz', ip: '192.168.0.128', latencyMs: 9 },
  { device: 'Android · Chrome', route: 'Cloudflare Tunnel' as const, ssid: 'Seluler 5G', ip: '182.1.74.19', latencyMs: 28 },
  { device: 'iPhone · Safari', route: 'WiFi LAN' as const, ssid: 'WiFi-Lokal', ip: '192.168.0.141', latencyMs: 12 },
];

export default function App() {
  const isHost = IS_LOCAL_HOST;
  const [activeView, setActiveView] = useState<AppView>(isHost ? 'host' : 'remote');
  const [hostConfig, setHostConfig] = useState<HostConfig>(INITIAL_HOST_CONFIG);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(INITIAL_STREAM_SETTINGS);
  const [devices, setDevices] = useState<ConnectedDevice[]>(INITIAL_DEVICES);

  // Remote session state (always live when served from FastAPI)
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
              device: c.device || 'Unknown Device',
              ip: c.ip,
              route: c.route || 'WiFi LAN',
              ssid: c.ssid || 'WiFi',
              connectedAt: 'Live',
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

  const handleSimulateJoin = () => {
    const sample = SAMPLE_TEST_DEVICES[devices.length % SAMPLE_TEST_DEVICES.length];
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    setDevices((prev) => [
      {
        id: `dev-${Date.now()}`,
        device: sample.device,
        ip: sample.ip,
        route: sample.route,
        ssid: sample.ssid,
        connectedAt: hhmm,
        latencyMs: sample.latencyMs,
        active: true,
      },
      ...prev,
    ]);
  };

  const handlePrimaryTopAction = () => {
    if (activeView === 'remote') {
      if (connectionState === 'connected') {
        setConnectionState('locked');
      } else {
        setConnectionState('connected');
      }
    } else {
      setActiveView('remote');
    }
  };

  return (
    <div className="min-h-dvh bg-[#0B0C0E] text-[#F3F4F6] flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-14 sticky top-0 z-40 bg-[#0B0C0E]/92 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('host')}
          className="inline-flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F81F7] rounded-lg"
        >
          <span className="w-6 h-6 rounded-md overflow-hidden border border-white/[0.12] bg-[#181B20] inline-flex items-center justify-center shrink-0">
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
          <span className="font-display text-[15px] font-semibold tracking-tight text-[#F3F4F6]">
            MirroringASD
          </span>
        </button>

        {/* Zone 2: Clean Single-Line Typography Navigation Links */}
        <nav className="flex items-center gap-4 sm:gap-7 h-full overflow-x-auto no-scrollbar">
          {(
            (isHost
              ? [
                  { id: 'host', label: 'Host Console' },
                  { id: 'remote', label: 'Remote Desk' },
                  { id: 'export', label: 'Source & Export' },
                ]
              : [{ id: 'remote', label: 'Remote Desk' }]) as { id: AppView; label: string }[]
          ).map((tab) => {
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveView(tab.id)}
                className={`relative h-full inline-flex items-center text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active ? 'text-[#F3F4F6]' : 'text-[#8B949E] hover:text-[#E5E7EB]'
                }`}
              >
                {tab.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#2F81F7]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="shrink-0 hidden sm:block">
          <button
            type="button"
            onClick={handlePrimaryTopAction}
            className="h-9 px-4 rounded-lg bg-[#181B20] hover:bg-[#222731] border border-white/[0.1] text-xs font-medium text-[#F3F4F6] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {activeView === 'remote'
              ? connectionState === 'connected'
                ? 'Lock Session'
                : 'Quick Unlock'
              : 'Launch Desk'}
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <div className="flex-1">
        {activeView === 'host' && isHost && (
          <HostConsoleView
            hostConfig={hostConfig}
            hostToken={HOST_TOKEN}
            onUpdateHostConfig={handleUpdateHostConfig}
            streamSettings={streamSettings}
            onUpdateSettings={handleUpdateSettings}
            devices={devices}
            onDisconnectDevice={handleDisconnectDevice}
            onSimulateJoin={handleSimulateJoin}
            onOpenRemote={() => setActiveView('remote')}
            onOpenExport={() => setActiveView('export')}
          />
        )}

        {activeView === 'remote' && (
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

        {activeView === 'export' && <SourceExportView />}
      </div>
    </div>
  );
}
