import React, { useState } from 'react';
import { AppView, ConnectedDevice, ConnectionMode, ConnectionState, HostConfig, StreamSettings } from './types';
import { RemoteDeskView } from './components/RemoteDeskView';
import { HostConsoleView } from './components/HostConsoleView';
import { SourceExportView } from './components/SourceExportView';

const CAT_AVATAR_URL = `${import.meta.env.BASE_URL}assets/aistudio/bg_next_bd7f446c.jpg`;

const INITIAL_HOST_CONFIG: HostConfig = {
  hostName: 'MirroringASD-Host',
  localIp: '192.168.0.102',
  port: 8765,
  tunnelUrl: 'https://lows-details-moment-investing.trycloudflare.com',
  pin: '1234',
  version: '0.0.29',
  buildDate: '05 Dec 2026',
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
  const [activeView, setActiveView] = useState<AppView>('host');
  const [hostConfig, setHostConfig] = useState<HostConfig>(INITIAL_HOST_CONFIG);
  const [streamSettings, setStreamSettings] = useState<StreamSettings>(INITIAL_STREAM_SETTINGS);
  const [devices, setDevices] = useState<ConnectedDevice[]>(INITIAL_DEVICES);

  // Remote session state
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>('preview');
  const [connectionState, setConnectionState] = useState<ConnectionState>('connected');
  const [liveHostUrl, setLiveHostUrl] = useState<string>(INITIAL_HOST_CONFIG.tunnelUrl);
  const [avatarErr, setAvatarErr] = useState<boolean>(false);

  const handleUpdateHostConfig = (partial: Partial<HostConfig>) => {
    setHostConfig((prev) => ({ ...prev, ...partial }));
  };

  const handleUpdateSettings = (partial: Partial<StreamSettings>) => {
    setStreamSettings((prev) => ({ ...prev, ...partial }));
  };

  const handleDisconnectDevice = (id: string) => {
    setDevices((prev) => prev.filter((d) => d.id !== id));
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
            [
              { id: 'host', label: 'Host Console' },
              { id: 'remote', label: 'Remote Desk' },
              { id: 'export', label: 'Source & Export' },
            ] as { id: AppView; label: string }[]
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
        {activeView === 'host' && (
          <HostConsoleView
            hostConfig={hostConfig}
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
