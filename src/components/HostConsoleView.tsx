import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Copy,
  Check,
  Wifi,
  Globe,
  Eye,
  EyeOff,
  Trash2,
  RefreshCw,
  ArrowUpRight,
  Plus,
  Search,
  CheckCircle2,
} from 'lucide-react';
import {
  ConnectedDevice,
  HostConfig,
  RESOLUTION_MAP,
  ResolutionPreset,
  StreamSettings,
} from '../types';

interface HostConsoleViewProps {
  hostConfig: HostConfig;
  hostToken: string;
  onUpdateHostConfig: (partial: Partial<HostConfig>) => void;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  devices: ConnectedDevice[];
  onDisconnectDevice: (id: string) => void;
  onSimulateJoin: () => void;
  onOpenRemote: () => void;
  onOpenExport: () => void;
}

const CAT_AVATAR_URL = '/bg_next.jpg';

export const HostConsoleView: React.FC<HostConsoleViewProps> = ({
  hostConfig,
  hostToken,
  onUpdateHostConfig,
  streamSettings,
  onUpdateSettings,
  devices,
  onDisconnectDevice,
  onSimulateJoin,
  onOpenRemote,
  onOpenExport,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showPin, setShowPin] = useState<boolean>(false);
  const [pinDraft, setPinDraft] = useState<string>(hostConfig.pin);
  const [deviceQuery, setDeviceQuery] = useState<string>('');
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'latest' | 'available' | 'updating'>('idle');
  const [remoteVer, setRemoteVer] = useState<string>('');
  const [avatarFailed, setAvatarFailed] = useState<boolean>(false);

  const lanUrl = `http://${hostConfig.localIp}:${hostConfig.port}`;
  const activeUrl = hostConfig.activeLinkType === 'tunnel' ? hostConfig.tunnelUrl : lanUrl;

  useEffect(() => {
    let mounted = true;
    QRCode.toDataURL(activeUrl, {
      width: 200,
      margin: 1,
      color: { dark: '#0B0C0E', light: '#FFFFFF' },
    })
      .then((url) => {
        if (mounted) setQrDataUrl(url);
      })
      .catch(() => {
        if (mounted) setQrDataUrl('');
      });
    return () => {
      mounted = false;
    };
  }, [activeUrl]);

  const copyText = (key: string, value: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleSavePin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinDraft.trim();
    if (cleaned.length >= 4) {
      onUpdateHostConfig({ pin: cleaned });
      setCopiedKey('pin-saved');
      window.setTimeout(() => setCopiedKey(null), 1800);
    }
  };

  const handleCheckUpdate = async () => {
    setUpdateStatus('checking');
    try {
      const res = await fetch('/api/check-update', {
        headers: { 'X-Host-Token': hostToken },
      });
      const data = await res.json();
      if (data.hasUpdate) {
        setRemoteVer(data.remoteVersion || '');
        setUpdateStatus('available');
      } else {
        setUpdateStatus('latest');
      }
    } catch {
      setUpdateStatus('latest');
    }
  };

  const handleInstallUpdate = async () => {
    setUpdateStatus('updating');
    try {
      await fetch('/api/trigger-update', {
        method: 'POST',
        headers: { 'X-Host-Token': hostToken },
      });
    } catch {
      setUpdateStatus('available');
    }
  };

  const filteredDevices = devices.filter(
    (d) =>
      d.device.toLowerCase().includes(deviceQuery.toLowerCase()) ||
      d.ip.includes(deviceQuery) ||
      d.route.toLowerCase().includes(deviceQuery.toLowerCase())
  );

  const estimatedMbps = (
    streamSettings.scale *
    streamSettings.fps *
    (streamSettings.quality / 100) *
    (streamSettings.dirtyFrameSkip ? 0.095 : 0.16)
  ).toFixed(2);

  return (
    <main className="max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-7 sm:py-9">
      {/* Page Heading & Overview Metrics Strip */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-white/[0.08]">
        <div>
          <h1 className="font-display text-2xl sm:text-[28px] font-semibold tracking-tight text-[#F3F4F6] text-balance">
            Host Control Center
          </h1>
          <p className="text-sm text-[#8B949E] mt-1">
            Kelola pairing QR & link untuk HP (iOS/Android) maupun Laptop-to-Laptop, kualitas stream, dan perangkat aktif.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={onOpenExport}
            className="h-10 px-4 rounded-xl bg-[#181B20] border border-white/[0.09] text-xs font-medium text-[#E5E7EB] hover:bg-[#20242D] transition-colors whitespace-nowrap cursor-pointer"
          >
            Download Upgraded Files
          </button>
          <button
            type="button"
            onClick={onOpenRemote}
            className="h-10 px-4 rounded-xl bg-[#2F81F7] hover:bg-[#256FE0] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            Open Remote Desk
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Flat Key Telemetry Strip (Zero nested cards, hairline dividers) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 border-b border-white/[0.08]">
        <div className="py-5 pr-4 lg:pr-6 border-b lg:border-b-0 border-r border-white/[0.07]">
          <div className="text-xs text-[#8B949E]">Server Status</div>
          <div className="mt-1.5 text-base font-semibold text-[#22C55E]">
            Live · Dual-Link Active
          </div>
          <div className="text-xs font-mono text-[#6B7280] mt-0.5 tabular-nums">
            Port {hostConfig.port} · FastAPI WS
          </div>
        </div>

        <div className="py-5 pl-4 lg:px-6 border-b lg:border-b-0 lg:border-r border-white/[0.07]">
          <div className="text-xs text-[#8B949E]">Active Sessions</div>
          <div className="mt-1.5 text-base font-semibold font-mono text-[#F3F4F6] tabular-nums">
            {devices.length} {devices.length === 1 ? 'device' : 'devices'}
          </div>
          <div className="text-xs text-[#6B7280] mt-0.5">
            Auto-failover LAN ↔ Tunnel
          </div>
        </div>

        <div className="py-5 pr-4 lg:px-6 border-r border-white/[0.07]">
          <div className="text-xs text-[#8B949E]">Stream Profile</div>
          <div className="mt-1.5 text-base font-semibold font-mono text-[#F3F4F6] tabular-nums">
            {RESOLUTION_MAP[streamSettings.preset].percent} · {streamSettings.fps} FPS
          </div>
          <div className="text-xs font-mono text-[#6B7280] mt-0.5 tabular-nums">
            Q{streamSettings.quality} · ~{estimatedMbps} Mbps
          </div>
        </div>

        <div className="py-5 pl-4 lg:pl-6">
          <div className="text-xs text-[#8B949E]">Power & Scaling</div>
          <div className="mt-1.5 text-base font-semibold text-[#F3F4F6]">
            {streamSettings.antiSleep ? 'Awake Locked' : 'System Default'}
          </div>
          <div className="text-xs text-[#6B7280] mt-0.5">
            {streamSettings.dpiAware ? 'DPI v2 Anti-Crop On' : 'Standard Capture'}
          </div>
        </div>
      </div>

      {/* Main Two-Column Industrial Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 mt-8">
        {/* Left 7 Columns: Pairing & Connected Devices */}
        <div className="lg:col-span-7 space-y-8">
          {/* Section 1: Quick Pairing & Dual-Link */}
          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  Quick Pairing & Access Routes
                </h2>
                <p className="text-xs text-[#8B949E] mt-0.5">
                  Scan QR dari HP atau buka link di browser laptop lain tanpa install aplikasi.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0B0C0E] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => onUpdateHostConfig({ activeLinkType: 'lan' })}
                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    hostConfig.activeLinkType === 'lan'
                      ? 'bg-[#20242D] text-[#F3F4F6]'
                      : 'text-[#8B949E] hover:text-[#F3F4F6]'
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5" />
                  WiFi LAN
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateHostConfig({ activeLinkType: 'tunnel' })}
                  className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    hostConfig.activeLinkType === 'tunnel'
                      ? 'bg-[#20242D] text-[#F3F4F6]'
                      : 'text-[#8B949E] hover:text-[#F3F4F6]'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Cloudflare Tunnel
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-6 items-start">
              {/* Scannable QR Frame */}
              <div className="p-3 bg-white rounded-xl shrink-0 mx-auto sm:mx-0">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="QR Code untuk koneksi remote"
                    className="w-40 h-40 block"
                  />
                ) : (
                  <div className="w-40 h-40 bg-neutral-200 flex items-center justify-center text-xs text-neutral-600">
                    Generating QR
                  </div>
                )}
              </div>

              {/* Endpoint & PIN Controls */}
              <div className="flex-1 w-full min-w-0 space-y-4">
                <div>
                  <div className="text-xs text-[#8B949E] mb-1.5">
                    {hostConfig.activeLinkType === 'tunnel'
                      ? 'Public Tunnel Endpoint (Internet Luar)'
                      : 'Local Network Endpoint (WiFi Kantor / Kos)'}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={activeUrl}
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-[#0B0C0E] border border-white/[0.09] font-mono text-xs text-[#79C0FF] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => copyText('active-url', activeUrl)}
                      className="h-10 px-3.5 rounded-xl bg-[#1D2129] hover:bg-[#262B36] border border-white/[0.08] text-xs font-medium text-[#F3F4F6] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {copiedKey === 'active-url' ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Access PIN Editor */}
                <form onSubmit={handleSavePin}>
                  <div className="text-xs text-[#8B949E] mb-1.5">Security PIN (Auto-login di HP)</div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showPin ? 'text' : 'password'}
                        inputMode="numeric"
                        maxLength={8}
                        value={pinDraft}
                        onChange={(e) => setPinDraft(e.target.value)}
                        className="w-full h-10 pl-3 pr-9 rounded-xl bg-[#0B0C0E] border border-white/[0.09] font-mono text-sm tracking-[0.2em] text-[#F3F4F6] focus:outline-none focus:border-[#2F81F7]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPin((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#6B7280] hover:text-[#F3F4F6] cursor-pointer"
                        title={showPin ? 'Hide PIN' : 'Show PIN'}
                      >
                        {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                    <button
                      type="submit"
                      className="h-10 px-4 rounded-xl bg-[#1D2129] hover:bg-[#262B36] border border-white/[0.08] text-xs font-medium text-[#F3F4F6] whitespace-nowrap cursor-pointer"
                    >
                      {copiedKey === 'pin-saved' ? 'Saved' : 'Update PIN'}
                    </button>
                  </div>
                </form>

                {/* Quiet Route Summary */}
                <div className="pt-3 border-t border-white/[0.07] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[#8B949E] whitespace-nowrap">LAN Route</span>
                    <button
                      type="button"
                      onClick={() => copyText('lan', lanUrl)}
                      className="font-mono text-[#D1D5DB] hover:text-white truncate cursor-pointer"
                    >
                      {copiedKey === 'lan' ? 'Copied LAN URL' : lanUrl}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-[#8B949E] whitespace-nowrap">Tunnel Route</span>
                    <button
                      type="button"
                      onClick={() => copyText('tunnel', hostConfig.tunnelUrl)}
                      className="font-mono text-[#D1D5DB] hover:text-white truncate cursor-pointer"
                    >
                      {copiedKey === 'tunnel' ? 'Copied Tunnel URL' : hostConfig.tunnelUrl}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Section 2: Connected Devices Table */}
          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                  Connected Devices
                </h2>
                <p className="text-xs text-[#8B949E] mt-0.5">
                  Sesi WebSocket aktif dengan pemutusan server-side langsung.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={deviceQuery}
                    onChange={(e) => setDeviceQuery(e.target.value)}
                    placeholder="Filter IP / device"
                    className="h-9 w-40 sm:w-48 pl-8 pr-3 rounded-lg bg-[#0B0C0E] border border-white/[0.08] text-xs text-[#F3F4F6] placeholder:text-[#4B5563] focus:outline-none focus:border-[#2F81F7]"
                  />
                </div>
                <button
                  type="button"
                  onClick={onSimulateJoin}
                  className="h-9 px-3 rounded-lg bg-[#181B20] border border-white/[0.09] text-xs font-medium text-[#D1D5DB] hover:text-white inline-flex items-center gap-1 whitespace-nowrap cursor-pointer"
                  title="Simulate a device connecting"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Test Client
                </button>
              </div>
            </div>

            {filteredDevices.length === 0 ? (
              <div className="py-10 text-center border-t border-white/[0.07]">
                <p className="text-sm text-[#9CA3AF]">Belum ada perangkat terhubung.</p>
                <p className="text-xs text-[#6B7280] mt-1">
                  Scan QR code di atas atau klik &ldquo;Test Client&rdquo; untuk simulasi sesi.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto -mx-6 px-6">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-y border-white/[0.07] text-[11px] font-medium text-[#6B7280]">
                      <th className="py-2.5 pr-4">Device</th>
                      <th className="py-2.5 px-3">IP Address</th>
                      <th className="py-2.5 px-3">Route</th>
                      <th className="py-2.5 px-3 text-right">RTT</th>
                      <th className="py-2.5 pl-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {filteredDevices.map((dev) => (
                      <tr key={dev.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3 pr-4">
                          <div className="font-medium text-[#F3F4F6] whitespace-nowrap">{dev.device}</div>
                          <div className="text-[11px] text-[#6B7280] whitespace-nowrap">
                            {dev.ssid} · since {dev.connectedAt}
                          </div>
                        </td>
                        <td className="py-3 px-3 font-mono text-[#D1D5DB] tabular-nums whitespace-nowrap">
                          {dev.ip}
                        </td>
                        <td className="py-3 px-3 text-[#9CA3AF] whitespace-nowrap">{dev.route}</td>
                        <td className="py-3 px-3 text-right font-mono text-[#22C55E] tabular-nums whitespace-nowrap">
                          {dev.latencyMs} ms
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onDisconnectDevice(dev.id)}
                            className="h-8 px-2.5 rounded-lg text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/15 inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Kick
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right 5 Columns: Stream Pipeline & Host Maintenance */}
        <div className="lg:col-span-5 space-y-8">
          {/* Section 3: Stream Pipeline Controls */}
          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-6 space-y-6">
            <div>
              <h2 className="font-display text-base font-semibold text-[#F3F4F6]">
                Stream Pipeline Optimization
              </h2>
              <p className="text-xs text-[#8B949E] mt-0.5">
                Perubahan langsung disinkronkan ke viewport Remote Desk.
              </p>
            </div>

            {/* Resolution Scale */}
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">Resolution Scale</span>
                <span className="font-mono text-[#F3F4F6] tabular-nums">
                  {RESOLUTION_MAP[streamSettings.preset].label} ({RESOLUTION_MAP[streamSettings.preset].percent})
                </span>
              </div>
              <div className="grid grid-cols-4 gap-1.5 p-1 bg-[#0B0C0E] border border-white/[0.07] rounded-xl">
                {(['low', 'hd', 'sd', 'full'] as ResolutionPreset[]).map((preset) => {
                  const active = streamSettings.preset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onUpdateSettings({ preset, scale: RESOLUTION_MAP[preset].scale })
                      }
                      className={`h-9 rounded-lg text-xs font-mono font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2F81F7] text-white'
                          : 'text-[#8B949E] hover:text-[#F3F4F6]'
                      }`}
                    >
                      {RESOLUTION_MAP[preset].percent}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[#6B7280] mt-1.5">
                {RESOLUTION_MAP[streamSettings.preset].desc}
              </p>
            </div>

            {/* Target FPS */}
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">Target Frame Rate</span>
                <span className="font-mono text-[#F3F4F6] tabular-nums">{streamSettings.fps} FPS</span>
              </div>
              <input
                type="range"
                min={15}
                max={60}
                step={5}
                value={streamSettings.fps}
                onChange={(e) => onUpdateSettings({ fps: Number(e.target.value) })}
                className="w-full studio-slider"
              />
              <div className="flex justify-between text-[11px] font-mono text-[#6B7280] mt-1 tabular-nums">
                <span>15 fps</span>
                <span>30 fps</span>
                <span>60 fps</span>
              </div>
            </div>

            {/* JPEG Quality */}
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">JPEG Compression Quality</span>
                <span className="font-mono text-[#F3F4F6] tabular-nums">{streamSettings.quality}%</span>
              </div>
              <input
                type="range"
                min={30}
                max={90}
                step={5}
                value={streamSettings.quality}
                onChange={(e) => onUpdateSettings({ quality: Number(e.target.value) })}
                className="w-full studio-slider"
              />
              <div className="flex justify-between text-[11px] font-mono text-[#6B7280] mt-1 tabular-nums">
                <span>30% (Fast)</span>
                <span>62% (Optimal)</span>
                <span>90% (Crisp)</span>
              </div>
            </div>

            {/* Feature Toggles */}
            <div className="pt-4 border-t border-white/[0.07] space-y-4">
              {[
                {
                  key: 'dirtyFrameSkip' as const,
                  title: 'Dirty-Frame Skip (Adler32)',
                  desc: 'Tahan transmisi saat layar diam untuk hemat bandwidth hingga 70%.',
                  value: streamSettings.dirtyFrameSkip,
                },
                {
                  key: 'dpiAware' as const,
                  title: 'Per-Monitor DPI v2 Anti-Crop',
                  desc: 'Mencegah layar terpotong pada display scaling Windows 125%–150%.',
                  value: streamSettings.dpiAware,
                },
                {
                  key: 'antiSleep' as const,
                  title: 'Prevent Laptop Sleep',
                  desc: 'Menjaga layar dan sistem tetap aktif selama sesi monitoring berjalan.',
                  value: streamSettings.antiSleep,
                },
              ].map((item) => (
                <div key={item.key} className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-[#F3F4F6]">{item.title}</div>
                    <div className="text-[11px] text-[#6B7280] mt-0.5 leading-relaxed">{item.desc}</div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={item.value}
                    onClick={() => onUpdateSettings({ [item.key]: !item.value })}
                    className={`w-10 h-5.5 rounded-full transition-colors p-0.5 shrink-0 cursor-pointer ${
                      item.value ? 'bg-[#2F81F7]' : 'bg-white/[0.14]'
                    }`}
                  >
                    <div
                      className={`w-4.5 h-4.5 rounded-full bg-white transition-transform ${
                        item.value ? 'translate-x-4.5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Section 4: Host Identity & Release Version */}
          <section className="bg-[#121418] border border-white/[0.08] rounded-2xl p-6">
            <div className="flex items-center gap-4 pb-5 border-b border-white/[0.07]">
              <div className="w-14 h-14 rounded-xl overflow-hidden border border-white/[0.1] bg-[#181B20] shrink-0 flex items-center justify-center">
                {!avatarFailed ? (
                  <img
                    src={CAT_AVATAR_URL}
                    alt="aizztea host mascot"
                    referrerPolicy="no-referrer"
                    onError={() => setAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="font-display font-bold text-sm text-[#9CA3AF]">AZ</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="font-display text-base font-semibold text-[#F3F4F6] truncate">
                  MirroringASD
                </div>
                <div className="text-xs font-mono text-[#8B949E] mt-0.5 tabular-nums">
                  v{hostConfig.version} · {hostConfig.buildDate}
                </div>
                <div className="text-xs text-[#6B7280] mt-0.5 truncate">
                  aizz-SolDev/monitoring-app
                </div>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between gap-3">
              <div className="text-xs text-[#8B949E]">
                {updateStatus === 'idle' && 'Siap memeriksa versi terbaru dari GitHub.'}
                {updateStatus === 'checking' && 'Memeriksa VERSION.txt...'}
                {updateStatus === 'updating' && 'Mengunduh & memasang pembaruan otomatis...'}
                {updateStatus === 'available' && (
                  <span className="inline-flex items-center gap-1.5 text-[#38BDF8]">
                    Versi baru tersedia (v{remoteVer})!
                  </span>
                )}
                {updateStatus === 'latest' && (
                  <span className="inline-flex items-center gap-1.5 text-[#22C55E]">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Versi terbaru terpasang (v{hostConfig.version})
                  </span>
                )}
              </div>
              {updateStatus === 'available' ? (
                <button
                  type="button"
                  onClick={handleInstallUpdate}
                  className="h-9 px-3.5 rounded-lg bg-[#2F81F7] text-xs font-medium text-white hover:bg-[#1F6FEB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Install Update v{remoteVer}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleCheckUpdate}
                  disabled={updateStatus === 'checking' || updateStatus === 'updating'}
                  className="h-9 px-3.5 rounded-lg bg-[#181B20] border border-white/[0.09] text-xs font-medium text-[#E5E7EB] hover:bg-[#20242D] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${updateStatus === 'checking' || updateStatus === 'updating' ? 'animate-spin' : ''}`} />
                  Check Update
                </button>
              )}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
};
