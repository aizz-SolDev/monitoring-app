import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Copy,
  Check,
  Wifi,
  Globe,
  Eye,
  EyeOff,
  RefreshCw,
  CheckCircle2,
  Laptop,
  Smartphone,
  Power,
  ShieldCheck,
} from 'lucide-react';
import {
  ConnectedDevice,
  HostConfig,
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
}

const QUALITY_OPTIONS: { id: ResolutionPreset; label: string; scale: number; hint: string }[] = [
  { id: 'low', label: 'Hemat', scale: 0.35, hint: 'Irit kuota' },
  { id: 'hd', label: 'Cepat', scale: 0.5, hint: 'Ringan & responsif' },
  { id: 'sd', label: 'Standar', scale: 0.75, hint: 'Seimbang (disarankan)' },
  { id: 'full', label: 'Tajam', scale: 1.0, hint: 'Resolusi penuh' },
];

const FPS_OPTIONS: { value: number; label: string }[] = [
  { value: 15, label: '15 FPS' },
  { value: 25, label: '25 FPS' },
  { value: 30, label: '30 FPS' },
];

export const HostConsoleView: React.FC<HostConsoleViewProps> = ({
  hostConfig,
  hostToken,
  onUpdateHostConfig,
  streamSettings,
  onUpdateSettings,
  devices,
  onDisconnectDevice,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showPin, setShowPin] = useState<boolean>(false);
  const [pinDraft, setPinDraft] = useState<string>(hostConfig.pin);
  const [updateStatus, setUpdateStatus] = useState<'idle' | 'checking' | 'latest' | 'available' | 'updating'>('idle');
  const [remoteVer, setRemoteVer] = useState<string>('');

  useEffect(() => {
    setPinDraft(hostConfig.pin);
  }, [hostConfig.pin]);

  const lanUrl = `http://${hostConfig.localIp}:${hostConfig.port}`;
  const hasTunnel = Boolean(hostConfig.tunnelUrl);
  const activeUrl =
    hostConfig.activeLinkType === 'tunnel' && hasTunnel ? hostConfig.tunnelUrl : lanUrl;

  useEffect(() => {
    let mounted = true;
    QRCode.toDataURL(activeUrl, {
      width: 196,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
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
    if (!value) return;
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

  const currentQualityHint =
    QUALITY_OPTIONS.find((q) => q.id === streamSettings.preset)?.hint || 'Seimbang (disarankan)';

  return (
    <main className="max-w-[960px] mx-auto px-4 sm:px-6 py-7">
      {/* Header Judul & Update */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div>
          <h1 className="text-xl font-semibold text-[#F3F4F6] tracking-tight">
            Bagikan Layar Laptop Ini
          </h1>
          <p className="text-sm text-[#9CA3AF] mt-0.5">
            Scan QR atau buka link di HP maupun laptop lain untuk langsung kontrol.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {updateStatus === 'available' ? (
            <button
              type="button"
              onClick={handleInstallUpdate}
              className="h-9 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Update ke v{remoteVer}
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCheckUpdate}
              disabled={updateStatus === 'checking' || updateStatus === 'updating'}
              className="h-9 px-3.5 rounded-lg bg-[#161A23] hover:bg-[#1E2330] border border-white/[0.1] text-xs font-medium text-[#E5E7EB] inline-flex items-center gap-2 cursor-pointer disabled:opacity-60 transition-colors"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  updateStatus === 'checking' || updateStatus === 'updating' ? 'animate-spin' : ''
                }`}
              />
              {updateStatus === 'checking'
                ? 'Mengecek...'
                : updateStatus === 'updating'
                ? 'Memasang update...'
                : updateStatus === 'latest'
                ? `Sudah Terbaru (v${hostConfig.version})`
                : `Cek Update (v${hostConfig.version})`}
            </button>
          )}
        </div>
      </div>

      {/* 2-Column Clean Utility Layout */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-5 mt-6">
        {/* Kolom Kiri: Cara Sambung */}
        <section className="md:col-span-6 bg-[#13161D] border border-white/[0.08] rounded-2xl p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center justify-between gap-2 mb-4">
              <h2 className="text-sm font-semibold text-[#F3F4F6]">Cara Sambung</h2>
              <div className="inline-flex p-0.5 rounded-lg bg-[#0D0F14] border border-white/[0.07]">
                <button
                  type="button"
                  onClick={() => onUpdateHostConfig({ activeLinkType: 'tunnel' })}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    hostConfig.activeLinkType === 'tunnel'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  <Globe className="w-3.5 h-3.5" />
                  Internet
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateHostConfig({ activeLinkType: 'lan' })}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                    hostConfig.activeLinkType === 'lan'
                      ? 'bg-[#2563EB] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  <Wifi className="w-3.5 h-3.5" />
                  WiFi Lokal
                </button>
              </div>
            </div>

            {/* QR Code */}
            <div className="bg-[#0D0F14] border border-white/[0.06] rounded-xl p-5 flex flex-col items-center text-center">
              <div className="bg-white p-2.5 rounded-xl shadow-sm">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="QR Akses" className="w-40 h-40 block" />
                ) : (
                  <div className="w-40 h-40 flex items-center justify-center text-xs text-slate-500">
                    Membuat QR...
                  </div>
                )}
              </div>
              <p className="text-xs text-[#9CA3AF] mt-3">
                {hostConfig.activeLinkType === 'tunnel'
                  ? 'Bisa diakses dari mana saja pakai internet'
                  : 'Khusus HP / laptop di jaringan WiFi yang sama'}
              </p>
            </div>

            {/* Link Aktif + Tombol Salin */}
            <div className="mt-4">
              <div className="text-xs text-[#9CA3AF] mb-1.5">
                {hostConfig.activeLinkType === 'tunnel' ? 'Link Internet' : 'Link WiFi Lokal'}
              </div>
              <div className="flex items-center gap-2">
                <div className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-[#0D0F14] border border-white/[0.08] flex items-center">
                  <span className="text-xs font-mono text-[#93C5FD] truncate">
                    {hostConfig.activeLinkType === 'tunnel' && !hasTunnel
                      ? 'Menyiapkan link internet...'
                      : activeUrl}
                  </span>
                </div>
                <button
                  type="button"
                  disabled={hostConfig.activeLinkType === 'tunnel' && !hasTunnel}
                  onClick={() => copyText('link', activeUrl)}
                  className="h-10 px-3.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-50 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                >
                  {copiedKey === 'link' ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      Tersalin
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Salin Link
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* PIN Masuk */}
          <form onSubmit={handleSavePin} className="pt-4 border-t border-white/[0.07]">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs text-[#9CA3AF]">PIN Masuk (minimal 4 angka)</label>
              {copiedKey === 'pin-saved' && (
                <span className="text-xs text-[#4ADE80] inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  PIN disimpan
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type={showPin ? 'text' : 'password'}
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  maxLength={8}
                  className="w-full h-10 pl-3 pr-9 rounded-lg bg-[#0D0F14] border border-white/[0.08] text-sm font-mono tracking-widest text-white focus:outline-none focus:border-[#3B82F6]"
                />
                <button
                  type="button"
                  onClick={() => setShowPin((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9CA3AF] hover:text-white cursor-pointer"
                  aria-label="Lihat atau sembunyikan PIN"
                >
                  {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <button
                type="submit"
                className="h-10 px-4 rounded-lg bg-[#1E2330] hover:bg-[#272D3D] border border-white/[0.1] text-xs font-medium text-[#E5E7EB] shrink-0 cursor-pointer transition-colors"
              >
                Simpan PIN
              </button>
            </div>
          </form>
        </section>

        {/* Kolom Kanan: Pengaturan Gambar + Perangkat Terhubung */}
        <div className="md:col-span-6 flex flex-col gap-5">
          {/* Pengaturan Gambar */}
          <section className="bg-[#13161D] border border-white/[0.08] rounded-2xl p-5">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-[#F3F4F6]">Pengaturan Gambar</h2>
              <span className="text-xs text-[#9CA3AF]">{currentQualityHint}</span>
            </div>

            <div className="space-y-4">
              <div>
                <div className="text-xs text-[#9CA3AF] mb-2">Kejernihan Layar</div>
                <div className="grid grid-cols-4 gap-2">
                  {QUALITY_OPTIONS.map((q) => {
                    const active = streamSettings.preset === q.id;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => onUpdateSettings({ preset: q.id, scale: q.scale })}
                        className={`py-2 px-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                            : 'bg-[#0D0F14] border-white/[0.08] text-[#CBD5E1] hover:bg-[#191E2A]'
                        }`}
                      >
                        {q.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs text-[#9CA3AF] mb-2">Kehalusan Gerakan</div>
                <div className="grid grid-cols-3 gap-2">
                  {FPS_OPTIONS.map((f) => {
                    const active = streamSettings.fps === f.value;
                    return (
                      <button
                        key={f.value}
                        type="button"
                        onClick={() => onUpdateSettings({ fps: f.value })}
                        className={`py-2 px-2 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          active
                            ? 'bg-[#2563EB] border-[#3B82F6] text-white'
                            : 'bg-[#0D0F14] border-white/[0.08] text-[#CBD5E1] hover:bg-[#191E2A]'
                        }`}
                      >
                        {f.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3.5 border-t border-white/[0.07] flex items-center gap-2 text-xs text-[#9CA3AF]">
              <ShieldCheck className="w-4 h-4 text-[#4ADE80] shrink-0" />
              <span>Laptop otomatis tetap menyala (Anti-Sleep) selama aplikasi terbuka.</span>
            </div>
          </section>

          {/* Perangkat Terhubung */}
          <section className="bg-[#13161D] border border-white/[0.08] rounded-2xl p-5 flex-1 flex flex-col">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-sm font-semibold text-[#F3F4F6]">Perangkat yang Masuk</h2>
              <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-[#1E2330] text-[#CBD5E1]">
                {devices.length} aktif
              </span>
            </div>

            {devices.length === 0 ? (
              <div className="flex-1 min-h-[140px] bg-[#0D0F14] border border-dashed border-white/[0.08] rounded-xl flex flex-col items-center justify-center text-center px-4 py-6">
                <Smartphone className="w-6 h-6 text-[#4B5563] mb-2" />
                <div className="text-xs font-medium text-[#CBD5E1]">Belum ada perangkat terhubung</div>
                <div className="text-xs text-[#6B7280] mt-1">
                  HP atau laptop yang masuk akan langsung muncul di sini.
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {devices.map((dev) => (
                  <div
                    key={dev.id}
                    className="bg-[#0D0F14] border border-white/[0.08] rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-lg bg-[#161A23] flex items-center justify-center text-[#93C5FD] shrink-0">
                        {/iphone|android|mobile/i.test(dev.device) ? (
                          <Smartphone className="w-4 h-4" />
                        ) : (
                          <Laptop className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[#F3F4F6] truncate">{dev.device}</div>
                        <div className="text-[11px] text-[#9CA3AF] truncate">
                          {dev.route === 'Cloudflare Tunnel' ? 'Internet' : 'WiFi'} · {dev.ip}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDisconnectDevice(dev.id)}
                      className="h-8 px-3 rounded-lg bg-[#DC2626]/15 hover:bg-[#DC2626] text-[#F87171] hover:text-white border border-[#DC2626]/30 text-xs font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    >
                      <Power className="w-3.5 h-3.5" />
                      Putuskan
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
};
