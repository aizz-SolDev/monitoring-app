import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  MousePointerClick,
  Keyboard,
  Gamepad2,
  SlidersHorizontal,
  EyeOff,
  Eye,
  Volume2,
  VolumeX,
  RotateCcw,
  Lock,
  Wifi,
  Globe,
  Send,
  X,
  ArrowUp,
  ArrowDown,
  CornerDownLeft,
  Monitor,
  Layers,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import {
  ConnectionMode,
  ConnectionState,
  HostConfig,
  MonitorIndex,
  RESOLUTION_MAP,
  ResolutionPreset,
  StreamSettings,
} from '../types';

interface RemoteDeskViewProps {
  hostConfig: HostConfig;
  streamSettings: StreamSettings;
  onUpdateSettings: (partial: Partial<StreamSettings>) => void;
  connectionMode: ConnectionMode;
  setConnectionMode: (mode: ConnectionMode) => void;
  connectionState: ConnectionState;
  setConnectionState: (state: ConnectionState) => void;
  liveHostUrl: string;
  setLiveHostUrl: (url: string) => void;
}

interface ClickRipple {
  x: number;
  y: number;
  button: string;
  ts: number;
}

const CAT_AVATAR_URL = '/bg_next.jpg';

export const RemoteDeskView: React.FC<RemoteDeskViewProps> = ({
  hostConfig,
  streamSettings,
  onUpdateSettings,
  connectionMode,
  setConnectionMode,
  connectionState,
  setConnectionState,
  liveHostUrl,
  setLiveHostUrl,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  // WebSocket refs for live mode
  const streamWsRef = useRef<WebSocket | null>(null);
  const controlWsRef = useRef<WebSocket | null>(null);
  const audioWsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const isDecodingRef = useRef<boolean>(false);
  const sessionTokenRef = useRef<string>('');

  // Auth inputs
  const [pinInput, setPinInput] = useState<string>(hostConfig.pin);
  const [authError, setAuthError] = useState<string>('');

  // Remote viewport state
  const [monitorIdx, setMonitorIdx] = useState<MonitorIndex>(1);
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [chromeVisible, setChromeVisible] = useState<boolean>(true);
  const [activeSheet, setActiveSheet] = useState<'none' | 'keyboard' | 'stream'>('none');
  const [gamepadActive, setGamepadActive] = useState<boolean>(false);
  const [quickText, setQuickText] = useState<string>('');
  const [rttMs, setRttMs] = useState<number>(12);
  const [measuredFps, setMeasuredFps] = useState<number>(streamSettings.fps);
  const [audioStatus, setAudioStatus] = useState<string>('Inactive');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  // Simulated desktop state (kept in refs for 60fps canvas rendering without React re-render overhead)
  const simCursorRef = useRef<{ x: number; y: number }>({ x: 0.48, y: 0.46 });
  const simScrollRef = useRef<number>(0);
  const simRipplesRef = useRef<ClickRipple[]>([]);
  const simStartMenuRef = useRef<boolean>(false);
  const simDesktopMinimizedRef = useRef<boolean>(false);
  const simTerminalLinesRef = useRef<string[]>([
    'MirroringASD · Host Session Ready',
    `Display DPI: Per-Monitor v2 (Anti-Crop 100%)`,
    `Mode: HP (Touch) + Laptop-to-Laptop (Full Keyboard & Mouse)`,
    'Move pointer, click, drag, scroll, or type directly on your keyboard.',
  ]);
  const catImgRef = useRef<HTMLImageElement | null>(null);

  // Multi-touch pinch & pan refs
  const touchStateRef = useRef({
    pinching: false,
    initialDist: 0,
    initialScale: 1,
    startTime: 0,
    moved: false,
    startClientX: 0,
    startClientY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  // Analog gamepad refs
  const [leftKnob, setLeftKnob] = useState({ x: 0, y: 0 });
  const [rightKnob, setRightKnob] = useState({ x: 0, y: 0 });
  const stickDeltaRef = useRef({ lx: 0, ly: 0, ry: 0 });

  // Preload user's cat wallpaper image once
  useEffect(() => {
    const img = new Image();
    img.src = CAT_AVATAR_URL;
    img.onload = () => {
      catImgRef.current = img;
    };
  }, []);

  const pushTerminalLog = useCallback((line: string) => {
    const now = new Date();
    const ts = now.toTimeString().slice(0, 8);
    simTerminalLinesRef.current = [
      ...simTerminalLinesRef.current.slice(-14),
      `[${ts}] ${line}`,
    ];
  }, []);

  // Send control message (live WebSocket OR simulated desktop)
  const sendControl = useCallback(
    (payload: Record<string, any>) => {
      if (connectionMode === 'live') {
        const ws = controlWsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        }
        return;
      }

      // Interactive Preview Mode handling
      switch (payload.type) {
        case 'mouse_move':
          simCursorRef.current = { x: payload.x, y: payload.y };
          break;
        case 'mouse_click':
        case 'mouse_down': {
          simRipplesRef.current.push({
            x: simCursorRef.current.x,
            y: simCursorRef.current.y,
            button: payload.button || 'left',
            ts: performance.now(),
          });
          if (payload.type === 'mouse_click' || payload.type === 'mouse_down') {
            const px = Math.round(simCursorRef.current.x * (monitorIdx === 0 ? 3840 : 1920));
            const py = Math.round(simCursorRef.current.y * 1080);
            pushTerminalLog(`mouse_${payload.button || 'left'} @ (${px}, ${py})`);
            // Toggle Start menu if clicking bottom-left corner
            if (simCursorRef.current.x < 0.08 && simCursorRef.current.y > 0.91) {
              simStartMenuRef.current = !simStartMenuRef.current;
            } else if (simStartMenuRef.current && simCursorRef.current.y < 0.91) {
              simStartMenuRef.current = false;
            }
          }
          break;
        }
        case 'mouse_scroll': {
          const delta = Number(payload.delta || 0);
          simScrollRef.current = Math.max(0, Math.min(480, simScrollRef.current - delta * 0.25));
          pushTerminalLog(`scroll ${delta > 0 ? 'up' : 'down'} (offset ${Math.round(simScrollRef.current)}px)`);
          break;
        }
        case 'key_press': {
          const k = String(payload.key || '');
          if (k === 'win_key') {
            simStartMenuRef.current = !simStartMenuRef.current;
          } else if (k === 'win_d') {
            simDesktopMinimizedRef.current = !simDesktopMinimizedRef.current;
          }
          pushTerminalLog(`key_press: ${k}`);
          break;
        }
        case 'key_combo': {
          const combo = [...(payload.mods || []), payload.key].join('+');
          pushTerminalLog(`hotkey: ${combo}`);
          break;
        }
        case 'type_text': {
          pushTerminalLog(`typed: "${payload.text}"`);
          break;
        }
        case 'select_monitor': {
          pushTerminalLog(`switched active display -> ${payload.index === 0 ? 'Combined' : `Display ${payload.index}`}`);
          break;
        }
        case 'set_resolution': {
          pushTerminalLog(`stream scale -> ${payload.preset.toUpperCase()}`);
          break;
        }
      }
    },
    [connectionMode, monitorIdx, pushTerminalLog]
  );

  // Close live sockets cleanly
  const cleanupSockets = useCallback(() => {
    if (streamWsRef.current) {
      streamWsRef.current.onclose = null;
      streamWsRef.current.close();
      streamWsRef.current = null;
    }
    if (controlWsRef.current) {
      controlWsRef.current.onclose = null;
      controlWsRef.current.close();
      controlWsRef.current = null;
    }
    if (audioWsRef.current) {
      try {
        audioWsRef.current.send('stop');
        audioWsRef.current.close();
      } catch {
        // ignore
      }
      audioWsRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {
        // ignore
      }
      audioCtxRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => cleanupSockets();
  }, [cleanupSockets]);

  // Connect live WebSockets to real server.py
  const connectLiveHost = useCallback(
    (targetUrl: string, pin: string) => {
      cleanupSockets();
      setAuthError('');
      setConnectionState('connecting');

      let parsed: URL;
      try {
        const normalized = /^https?:\/\//i.test(targetUrl) ? targetUrl : `http://${targetUrl}`;
        parsed = new URL(normalized);
      } catch {
        setAuthError('Format Host URL tidak valid (contoh: http://192.168.0.102:8765)');
        setConnectionState('locked');
        return;
      }

      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const baseWs = `${wsProto}//${parsed.host}`;

      const openStreamSocket = (token: string) => {
        const sWs = new WebSocket(`${baseWs}/ws/stream?token=${encodeURIComponent(token)}`);
        sWs.binaryType = 'blob';
        streamWsRef.current = sWs;

        let frameCounter = 0;
        let lastFpsTs = performance.now();

        sWs.onmessage = async (event) => {
          if (!(event.data instanceof Blob) || isDecodingRef.current) return;
          isDecodingRef.current = true;
          try {
            const bmp = await createImageBitmap(event.data);
            const canvas = canvasRef.current;
            if (canvas) {
              if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
                canvas.width = bmp.width;
                canvas.height = bmp.height;
              }
              const ctx = canvas.getContext('2d', { alpha: false });
              ctx?.drawImage(bmp, 0, 0);
            }
            bmp.close();
            frameCounter += 1;
            const now = performance.now();
            if (now - lastFpsTs >= 1000) {
              setMeasuredFps(frameCounter);
              frameCounter = 0;
              lastFpsTs = now;
            }
          } catch {
            // ignore corrupted partial frame
          } finally {
            isDecodingRef.current = false;
          }
        };
      };

      const cWs = new WebSocket(`${baseWs}/ws/control`);
      controlWsRef.current = cWs;

      const failTimeout = window.setTimeout(() => {
        if (cWs.readyState !== WebSocket.OPEN) {
          setAuthError('Tidak dapat menjangkau server host. Pastikan server.py aktif atau gunakan Preview Mode.');
          setConnectionState('locked');
          cleanupSockets();
        }
      }, 5000);

      cWs.onopen = () => {
        window.clearTimeout(failTimeout);
        cWs.send(JSON.stringify({ type: 'auth', pin }));
      };

      cWs.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.status === 'auth_ok') {
            sessionTokenRef.current = data.token || '';
            setConnectionState('connected');
            setAuthError('');
            cWs.send(JSON.stringify({ type: 'set_device', device: navigator.platform || 'Web Console' }));
            openStreamSocket(sessionTokenRef.current);
          } else if (data.status === 'auth_fail') {
            setAuthError('PIN ditolak oleh host.');
            setConnectionState('locked');
            cleanupSockets();
          } else if (data.status === 'auth_locked') {
            setAuthError(data.message || 'Terlalu banyak percobaan PIN. Coba lagi nanti.');
            setConnectionState('locked');
            cleanupSockets();
          } else if (data.type === 'pong' && data.ts) {
            setRttMs(Math.max(1, Math.round(performance.now() - data.ts)));
          }
        } catch {
          // ignore
        }
      };

      cWs.onerror = () => {
        window.clearTimeout(failTimeout);
        setAuthError('Koneksi WebSocket gagal. Cek alamat LAN / Tunnel atau CORS host.');
        setConnectionState('locked');
      };

      cWs.onclose = (ev) => {
        window.clearTimeout(failTimeout);
        if (ev.code === 4001) {
          setAuthError('Sesi diputus oleh host.');
          setConnectionState('locked');
          cleanupSockets();
        }
      };
    },
    [cleanupSockets, setConnectionState]
  );

  useEffect(() => {
    if (connectionMode === 'live' && connectionState === 'locked') {
      const saved = localStorage.getItem('remote_pin');
      if (saved) {
        setPinInput(saved);
        connectLiveHost(liveHostUrl || window.location.origin, saved);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Live ping loop
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const id = window.setInterval(() => {
      if (connectionMode === 'live') {
        const ws = controlWsRef.current;
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
        }
      } else {
        setRttMs(9 + Math.floor(Math.random() * 6));
        setMeasuredFps(streamSettings.fps);
      }
    }, 2200);
    return () => window.clearInterval(id);
  }, [connectionMode, connectionState, streamSettings.fps]);

  // Simulated 60fps interactive desktop renderer (active in preview mode)
  useEffect(() => {
    if (connectionMode !== 'preview' || connectionState !== 'connected') return;
    let rafId = 0;
    let lastDraw = 0;

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      const minInterval = 1000 / Math.max(10, streamSettings.fps);
      if (now - lastDraw < minInterval) return;
      lastDraw = now;

      const canvas = canvasRef.current;
      if (!canvas) return;

      const baseW = monitorIdx === 0 ? 1920 : 1280;
      const baseH = monitorIdx === 0 ? 540 : 720;
      const targetW = Math.max(320, Math.round(baseW * streamSettings.scale));
      const targetH = Math.max(180, Math.round(baseH * streamSettings.scale));

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      ctx.save();
      ctx.scale(targetW / baseW, targetH / baseH);

      // Matte industrial desktop wallpaper
      const grad = ctx.createLinearGradient(0, 0, baseW, baseH);
      grad.addColorStop(0, '#0D1015');
      grad.addColorStop(0.6, '#11161F');
      grad.addColorStop(1, '#0B0D11');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, baseW, baseH);

      // Subtle architectural alignment grid
      ctx.strokeStyle = 'rgba(255,255,255,0.03)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < baseW; gx += 64) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, baseH);
        ctx.stroke();
      }
      for (let gy = 0; gy < baseH; gy += 64) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(baseW, gy);
        ctx.stroke();
      }

      const drawDisplay1 = (ox: number, w: number, h: number) => {
        // Desktop shortcut column
        const icons = ['Projects', 'Server Logs', 'Cloudflared', 'Assets'];
        icons.forEach((label, i) => {
          const iy = 32 + i * 74;
          ctx.fillStyle = 'rgba(255,255,255,0.06)';
          ctx.strokeStyle = 'rgba(255,255,255,0.1)';
          ctx.beginPath();
          ctx.roundRect(ox + 26, iy, 40, 40, 8);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#9CA3AF';
          ctx.font = '500 11px "Plus Jakarta Sans", sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(label, ox + 46, iy + 55);
        });
        ctx.textAlign = 'left';

        if (!simDesktopMinimizedRef.current) {
          // Window 1: Live Input Terminal
          const wx = ox + 116;
          const wy = 48;
          const ww = Math.min(620, w - 160);
          const wh = Math.min(390, h - 140);

          ctx.fillStyle = '#12151B';
          ctx.strokeStyle = 'rgba(255,255,255,0.12)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(wx, wy, ww, wh, 10);
          ctx.fill();
          ctx.stroke();

          // Title bar
          ctx.fillStyle = '#181C24';
          ctx.beginPath();
          ctx.roundRect(wx, wy, ww, 34, [10, 10, 0, 0]);
          ctx.fill();
          ctx.fillStyle = '#E5E7EB';
          ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
          ctx.fillText('MirroringASD · Remote Input Stream', wx + 14, wy + 21);

          // Live log lines
          ctx.font = '400 12px "JetBrains Mono", monospace';
          const lines = simTerminalLinesRef.current;
          lines.forEach((line, idx) => {
            const ly = wy + 60 + idx * 21;
            if (ly < wy + wh - 16) {
              ctx.fillStyle = idx === lines.length - 1 ? '#60A5FA' : '#9CA3AF';
              ctx.fillText(line, wx + 16, ly);
            }
          });

          // Window 2: Scrollable Document + Cat Mascot Preview
          if (w > 900) {
            const bx = ox + 762;
            const by = 84;
            const bw = w - 800;
            const bh = h - 170;

            ctx.fillStyle = '#141820';
            ctx.strokeStyle = 'rgba(255,255,255,0.11)';
            ctx.beginPath();
            ctx.roundRect(bx, by, bw, bh, 10);
            ctx.fill();
            ctx.stroke();

            ctx.fillStyle = '#1B202B';
            ctx.beginPath();
            ctx.roundRect(bx, by, bw, 34, [10, 10, 0, 0]);
            ctx.fill();
            ctx.fillStyle = '#D1D5DB';
            ctx.font = '600 12px "Plus Jakarta Sans", sans-serif';
            ctx.fillText('Host Preview · Scrollable Canvas', bx + 14, by + 21);

            // Clipped scrollable body
            ctx.save();
            ctx.beginPath();
            ctx.rect(bx + 1, by + 35, bw - 2, bh - 36);
            ctx.clip();

            const scrollOff = simScrollRef.current;
            if (catImgRef.current) {
              const imgH = 170;
              ctx.drawImage(catImgRef.current, bx + 16, by + 50 - scrollOff, bw - 32, imgH);
            }
            ctx.fillStyle = '#F3F4F6';
            ctx.font = '600 14px "Bricolage Grotesque", sans-serif';
            ctx.fillText('Host Workstation · Display 1', bx + 16, by + 244 - scrollOff);

            ctx.fillStyle = '#8B949E';
            ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
            const notes = [
              'DPI Scaling: 125% compensated',
              `Resolution Scale: ${Math.round(streamSettings.scale * 100)}%`,
              `Target FPS: ${streamSettings.fps} fps`,
              `JPEG Quality: ${streamSettings.quality}%`,
              `Dirty-Frame Skip: ${streamSettings.dirtyFrameSkip ? 'On' : 'Off'}`,
              'Use scroll wheel or right rail to pan.',
              'Pinch with two fingers to zoom up to 5x.',
              'Try Keyboard or Gamepad from bottom dock.',
            ];
            notes.forEach((n, idx) => {
              ctx.fillText(n, bx + 16, by + 272 + idx * 24 - scrollOff);
            });
            ctx.restore();
          }
        }
      };

      const drawDisplay2 = (ox: number, w: number, h: number) => {
        ctx.fillStyle = '#12151B';
        ctx.strokeStyle = 'rgba(255,255,255,0.1)';
        ctx.beginPath();
        ctx.roundRect(ox + 36, 40, w - 72, h - 110, 10);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#F3F4F6';
        ctx.font = '600 15px "Bricolage Grotesque", sans-serif';
        ctx.fillText('Display 2 · Encoder Telemetry', ox + 58, 76);

        // Real-time animated waveform simulating frame encode latency
        ctx.strokeStyle = '#2F81F7';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const chartX = ox + 58;
        const chartY = 180;
        const chartW = w - 116;
        for (let i = 0; i <= 60; i++) {
          const px = chartX + (i / 60) * chartW;
          const wave = Math.sin(now * 0.003 + i * 0.35) * 18 + Math.cos(now * 0.0017 + i * 0.18) * 10;
          const py = chartY + wave;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();

        ctx.fillStyle = '#8B949E';
        ctx.font = '400 12px "JetBrains Mono", monospace';
        ctx.fillText(`PIPELINE: ThreadPoolExecutor + Adler32 Delta`, ox + 58, 250);
        ctx.fillText(`BITRATE EST: ${(streamSettings.scale * streamSettings.fps * (streamSettings.quality / 100) * 0.14).toFixed(2)} Mbps`, ox + 58, 276);
        ctx.fillText(`AUDIO LOOPBACK: ${streamSettings.audioEnabled ? 'ACTIVE 44.1kHz STEREO' : 'STANDBY'}`, ox + 58, 302);
      };

      if (monitorIdx === 1) {
        drawDisplay1(0, baseW, baseH);
      } else if (monitorIdx === 2) {
        drawDisplay2(0, baseW, baseH);
      } else {
        drawDisplay1(0, baseW / 2, baseH);
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        ctx.moveTo(baseW / 2, 0);
        ctx.lineTo(baseW / 2, baseH);
        ctx.stroke();
        drawDisplay2(baseW / 2, baseW / 2, baseH);
      }

      // Windows-style minimalist taskbar
      const tbH = 44;
      ctx.fillStyle = 'rgba(13, 15, 19, 0.94)';
      ctx.fillRect(0, baseH - tbH, baseW, tbH);
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(0, baseH - tbH);
      ctx.lineTo(baseW, baseH - tbH);
      ctx.stroke();

      // Start button indicator
      ctx.fillStyle = simStartMenuRef.current ? '#2F81F7' : 'rgba(255,255,255,0.12)';
      ctx.beginPath();
      ctx.roundRect(14, baseH - 34, 24, 24, 5);
      ctx.fill();

      // Live clock on taskbar
      const clockStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      ctx.fillStyle = '#D1D5DB';
      ctx.font = '500 12px "JetBrains Mono", monospace';
      ctx.textAlign = 'right';
      ctx.fillText(clockStr, baseW - 18, baseH - 18);
      ctx.textAlign = 'left';

      // Start menu popup if toggled via Win key or click
      if (simStartMenuRef.current) {
        ctx.fillStyle = 'rgba(18, 20, 26, 0.96)';
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.beginPath();
        ctx.roundRect(14, baseH - 270, 250, 216, 10);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#F3F4F6';
        ctx.font = '600 13px "Bricolage Grotesque", sans-serif';
        ctx.fillText('Start · MirroringASD', 30, baseH - 242);
        ['Terminal', 'File Explorer', 'Task Manager', 'Cloudflared Tunnel', 'Host Settings'].forEach((item, idx) => {
          ctx.fillStyle = '#9CA3AF';
          ctx.font = '400 12px "Plus Jakarta Sans", sans-serif';
          ctx.fillText(item, 30, baseH - 210 + idx * 30);
        });
      }

      // Click ripples
      simRipplesRef.current = simRipplesRef.current.filter((r) => now - r.ts < 420);
      simRipplesRef.current.forEach((r) => {
        const progress = (now - r.ts) / 420;
        const radius = 6 + progress * 24;
        ctx.strokeStyle =
          r.button === 'right'
            ? `rgba(239, 68, 68, ${1 - progress})`
            : `rgba(47, 129, 247, ${1 - progress})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(r.x * baseW, r.y * baseH, radius, 0, Math.PI * 2);
        ctx.stroke();
      });

      // Crisp remote cursor arrow
      const cx = simCursorRef.current.x * baseW;
      const cy = simCursorRef.current.y * baseH;
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#0B0C0E';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx, cy + 16);
      ctx.lineTo(cx + 4.5, cy + 12.5);
      ctx.lineTo(cx + 8.5, cy + 19);
      ctx.lineTo(cx + 11, cy + 17.5);
      ctx.lineTo(cx + 7, cy + 11);
      ctx.lineTo(cx + 12.5, cy + 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.restore();
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [connectionMode, connectionState, monitorIdx, streamSettings]);

  // Analog gamepad continuous movement loop
  useEffect(() => {
    if (!gamepadActive || connectionState !== 'connected') return;
    const id = window.setInterval(() => {
      const { lx, ly, ry } = stickDeltaRef.current;
      if (Math.hypot(lx, ly) > 0.08) {
        const nextX = Math.max(0, Math.min(1, simCursorRef.current.x + lx * 0.012));
        const nextY = Math.max(0, Math.min(1, simCursorRef.current.y + ly * 0.012));
        simCursorRef.current = { x: nextX, y: nextY };
        sendControl({ type: 'mouse_move', x: nextX, y: nextY });
      }
      if (Math.abs(ry) > 0.12) {
        sendControl({ type: 'mouse_scroll', delta: -ry * 160 });
      }
    }, 28);
    return () => window.clearInterval(id);
  }, [gamepadActive, connectionState, sendControl]);

  // Desktop / Laptop-to-Laptop full keyboard forwarding when connected
  useEffect(() => {
    if (connectionState !== 'connected') return;
    const specialMap: Record<string, string> = {
      Enter: 'enter',
      Backspace: 'backspace',
      Tab: 'tab',
      Escape: 'esc',
      ' ': 'space',
      ArrowUp: 'up',
      ArrowDown: 'down',
      ArrowLeft: 'left',
      ArrowRight: 'right',
      Delete: 'delete',
      Home: 'home',
      End: 'end',
      PageUp: 'pageup',
      PageDown: 'pagedown',
      F1: 'f1',
      F2: 'f2',
      F3: 'f3',
      F4: 'f4',
      F5: 'f5',
      F6: 'f6',
      F7: 'f7',
      F8: 'f8',
      F9: 'f9',
      F10: 'f10',
      F11: 'f11',
      F12: 'f12',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      if (e.ctrlKey || e.altKey) {
        const mods: string[] = [];
        if (e.ctrlKey) mods.push('ctrl');
        if (e.altKey) mods.push('alt');
        if (e.shiftKey) mods.push('shift');
        sendControl({ type: 'key_combo', mods, key: specialMap[e.key] || e.key.toLowerCase() });
      } else if (specialMap[e.key]) {
        sendControl({ type: 'key_press', key: specialMap[e.key] });
      } else if (e.key.length === 1) {
        sendControl({ type: 'type_text', text: e.key });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [connectionState, sendControl]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      viewportRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  // Helpers
  const getNormalizedCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0.5, y: 0.5 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const resetZoom = () => {
    setZoomScale(1);
    setPan({ x: 0, y: 0 });
  };

  const handleSwitchMonitor = (idx: MonitorIndex) => {
    setMonitorIdx(idx);
    resetZoom();
    sendControl({ type: 'select_monitor', index: idx });
  };

  const handleResolutionSelect = (preset: ResolutionPreset) => {
    onUpdateSettings({ preset, scale: RESOLUTION_MAP[preset].scale });
    sendControl({ type: 'set_resolution', preset });
  };

  const handleToggleAudio = (enabled: boolean) => {
    onUpdateSettings({ audioEnabled: enabled });
    if (!enabled) {
      if (audioWsRef.current) {
        try {
          audioWsRef.current.send('stop');
          audioWsRef.current.close();
        } catch {
          // ignore
        }
        audioWsRef.current = null;
      }
      if (audioCtxRef.current) {
        try {
          audioCtxRef.current.close();
        } catch {
          // ignore
        }
        audioCtxRef.current = null;
      }
      setAudioStatus('Inactive');
      return;
    }

    if (connectionMode === 'preview') {
      try {
        const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
        const ctx = new AudioCtor();
        audioCtxRef.current = ctx;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 440;
        gain.gain.setValueAtTime(0.03, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.25);
        setAudioStatus('Active · 44.1 kHz Stereo (Preview)');
      } catch {
        setAudioStatus('Active · Audio Ready');
      }
      return;
    }

    // Live WASAPI loopback stream
    try {
      const parsed = new URL(/^https?:\/\//i.test(liveHostUrl) ? liveHostUrl : `http://${liveHostUrl}`);
      const wsProto = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
      const AudioCtor = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioCtor({ sampleRate: 44100 });
      audioCtxRef.current = ctx;
      let nextSchedule = ctx.currentTime + 0.08;

      const ws = new WebSocket(`${wsProto}//${parsed.host}/ws/audio?token=${encodeURIComponent(sessionTokenRef.current)}`);
      ws.binaryType = 'arraybuffer';
      audioWsRef.current = ws;
      setAudioStatus('Connecting audio...');

      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'audio_init') {
            setAudioStatus(`Active · ${msg.sample_rate} Hz ${msg.channels}ch`);
          } else if (msg.type === 'audio_error') {
            setAudioStatus(`Error: ${msg.message}`);
            onUpdateSettings({ audioEnabled: false });
          }
          return;
        }
        const pcm = new Int16Array(ev.data);
        const frames = pcm.length / 2;
        const buffer = ctx.createBuffer(2, frames, 44100);
        for (let ch = 0; ch < 2; ch++) {
          const chData = buffer.getChannelData(ch);
          for (let i = 0; i < frames; i++) {
            chData[i] = pcm[i * 2 + ch] / 32768;
          }
        }
        const now = ctx.currentTime;
        if (nextSchedule < now) nextSchedule = now + 0.04;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(nextSchedule);
        nextSchedule += buffer.duration;
      };
    } catch {
      setAudioStatus('Audio connection failed');
      onUpdateSettings({ audioEnabled: false });
    }
  };

  const handleAuthSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) {
      setAuthError('Masukkan PIN terlebih dahulu.');
      return;
    }
    if (connectionMode === 'preview') {
      if (pinInput.trim() !== hostConfig.pin) {
        setAuthError(`PIN tidak cocok. PIN host saat ini: ${hostConfig.pin}`);
        return;
      }
      setAuthError('');
      setConnectionState('connected');
    } else {
      localStorage.setItem('remote_pin', pinInput.trim());
      connectLiveHost(liveHostUrl || window.location.origin, pinInput.trim());
    }
  };

  // Mouse handlers on viewport
  const lastMoveTsRef = useRef<number>(0);
  const handleViewportMouseMove = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const now = performance.now();
    if (now - lastMoveTsRef.current < 16) return;
    lastMoveTsRef.current = now;
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
  };

  const handleViewportMouseDown = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    e.preventDefault();
    const coords = getNormalizedCoords(e.clientX, e.clientY);
    sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
    const btnMap: Record<number, string> = { 0: 'left', 1: 'middle', 2: 'right' };
    sendControl({ type: 'mouse_down', button: btnMap[e.button] || 'left' });
  };

  const handleViewportMouseUp = (e: React.MouseEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const btnMap: Record<number, string> = { 0: 'left', 1: 'middle', 2: 'right' };
    sendControl({ type: 'mouse_up', button: btnMap[e.button] || 'left' });
  };

  const handleViewportWheel = (e: React.WheelEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    if (e.ctrlKey) {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoomScale((prev) => Math.max(1, Math.min(5, Number((prev * factor).toFixed(2)))));
    } else {
      sendControl({ type: 'mouse_scroll', delta: e.deltaY < 0 ? 120 : -120 });
    }
  };

  // Touch handlers (Pinch-to-Zoom + Pan + Tap-to-Click)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 2) {
      ts.pinching = true;
      ts.initialDist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      ts.initialScale = zoomScale;
    } else if (e.touches.length === 1) {
      ts.pinching = false;
      ts.startTime = Date.now();
      ts.moved = false;
      ts.startClientX = e.touches[0].clientX;
      ts.startClientY = e.touches[0].clientY;
      ts.startPanX = pan.x;
      ts.startPanY = pan.y;
      const coords = getNormalizedCoords(e.touches[0].clientX, e.touches[0].clientY);
      sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 2 && ts.initialDist > 0) {
      const dist = Math.hypot(
        e.touches[0].clientX - e.touches[1].clientX,
        e.touches[0].clientY - e.touches[1].clientY
      );
      setZoomScale(Math.max(1, Math.min(5, ts.initialScale * (dist / ts.initialDist))));
    } else if (e.touches.length === 1) {
      ts.moved = true;
      if (zoomScale > 1.05) {
        setPan({
          x: ts.startPanX + (e.touches[0].clientX - ts.startClientX),
          y: ts.startPanY + (e.touches[0].clientY - ts.startClientY),
        });
      } else {
        const coords = getNormalizedCoords(e.touches[0].clientX, e.touches[0].clientY);
        sendControl({ type: 'mouse_move', x: coords.x, y: coords.y });
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (connectionState !== 'connected') return;
    if ((e.target as HTMLElement).closest('[data-ui-chrome="true"]')) return;
    const ts = touchStateRef.current;
    if (e.touches.length === 0 && !ts.moved && Date.now() - ts.startTime < 280) {
      sendControl({ type: 'mouse_click', button: 'left' });
    }
  };

  // Scroll rail drag handler
  const scrollRailYRef = useRef<number | null>(null);
  const handleScrollRailPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    scrollRailYRef.current = e.clientY;
  };
  const handleScrollRailPointerMove = (e: React.PointerEvent) => {
    if (scrollRailYRef.current === null) return;
    const dy = scrollRailYRef.current - e.clientY;
    if (Math.abs(dy) > 6) {
      sendControl({ type: 'mouse_scroll', delta: dy > 0 ? 120 : -120 });
      scrollRailYRef.current = e.clientY;
    }
  };
  const handleScrollRailPointerUp = () => {
    scrollRailYRef.current = null;
  };

  // Virtual Analog Stick pointer helper (works on touch + desktop mouse)
  const makeStickHandlers = (side: 'left' | 'right') => {
    const MAX_R = 42;
    const updateFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dx = e.clientX - cx;
      const dy = e.clientY - cy;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, MAX_R);
      const angle = Math.atan2(dy, dx);
      const kx = Math.cos(angle) * clamped;
      const ky = Math.sin(angle) * clamped;
      if (side === 'left') {
        setLeftKnob({ x: kx, y: ky });
        stickDeltaRef.current.lx = kx / MAX_R;
        stickDeltaRef.current.ly = ky / MAX_R;
      } else {
        setRightKnob({ x: kx, y: ky });
        stickDeltaRef.current.ry = ky / MAX_R;
      }
    };

    return {
      onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        updateFromPointer(e);
      },
      onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.buttons === 0 && e.pointerType === 'mouse') return;
        e.stopPropagation();
        updateFromPointer(e);
      },
      onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        if (side === 'left') {
          setLeftKnob({ x: 0, y: 0 });
          stickDeltaRef.current.lx = 0;
          stickDeltaRef.current.ly = 0;
        } else {
          setRightKnob({ x: 0, y: 0 });
          stickDeltaRef.current.ry = 0;
        }
      },
    };
  };

  const handleSendQuickText = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!quickText.trim()) return;
    sendControl({ type: 'type_text', text: quickText });
    setQuickText('');
  };

  return (
    <div
      ref={viewportRef}
      onMouseMove={handleViewportMouseMove}
      onMouseDown={handleViewportMouseDown}
      onMouseUp={handleViewportMouseUp}
      onContextMenu={(e) => e.preventDefault()}
      onWheel={handleViewportWheel}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      className="relative w-full h-[calc(100dvh-56px)] bg-[#07080A] overflow-hidden select-none touch-none flex items-center justify-center"
    >
      {/* Auth & Connection Gate */}
      {connectionState !== 'connected' && (
        <div
          data-ui-chrome="true"
          className="absolute inset-0 z-40 bg-[#0B0C0E]/95 backdrop-blur-sm flex items-center justify-center p-5"
        >
          <div className="w-full max-w-md bg-[#121418] border border-white/[0.08] rounded-2xl p-6 sm:p-7">
            <div className="flex items-center gap-3.5 mb-6">
              <div className="w-11 h-11 rounded-xl overflow-hidden border border-white/[0.1] bg-[#181B20] shrink-0">
                <img
                  src={CAT_AVATAR_URL}
                  alt="Host mascot"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="min-w-0">
                <h1 className="font-display text-lg font-semibold tracking-tight text-[#F3F4F6] truncate">
                  Connect to Remote Host
                </h1>
                <p className="text-xs text-[#8B949E] truncate">
                  {hostConfig.hostName} · Port {hostConfig.port}
                </p>
              </div>
            </div>

            {/* Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#0B0C0E] border border-white/[0.07] rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setConnectionMode('preview');
                  setAuthError('');
                }}
                className={`h-9 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  connectionMode === 'preview'
                    ? 'bg-[#1D2129] text-[#F3F4F6]'
                    : 'text-[#8B949E] hover:text-[#F3F4F6]'
                }`}
              >
                Interactive Preview
              </button>
              <button
                type="button"
                onClick={() => {
                  setConnectionMode('live');
                  setAuthError('');
                }}
                className={`h-9 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  connectionMode === 'live'
                    ? 'bg-[#1D2129] text-[#F3F4F6]'
                    : 'text-[#8B949E] hover:text-[#F3F4F6]'
                }`}
              >
                Live WebSocket Host
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-4">
              {connectionMode === 'live' && (
                <div>
                  <label className="block text-xs font-medium text-[#9CA3AF] mb-1.5">
                    Host Endpoint (LAN IP atau Cloudflare Tunnel)
                  </label>
                  <input
                    type="text"
                    value={liveHostUrl}
                    onChange={(e) => setLiveHostUrl(e.target.value)}
                    placeholder="https://xxxx.trycloudflare.com"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#0B0C0E] border border-white/[0.1] text-sm font-mono text-[#F3F4F6] placeholder:text-[#4B5563] focus:outline-none focus:border-[#2F81F7]"
                  />
                  <div className="flex items-center gap-3 mt-2 text-xs text-[#8B949E]">
                    <button
                      type="button"
                      onClick={() => setLiveHostUrl(`http://${hostConfig.localIp}:${hostConfig.port}`)}
                      className="inline-flex items-center gap-1 hover:text-[#F3F4F6] transition-colors"
                    >
                      <Wifi className="w-3.5 h-3.5" />
                      Gunakan LAN
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => setLiveHostUrl(hostConfig.tunnelUrl)}
                      className="inline-flex items-center gap-1 hover:text-[#F3F4F6] transition-colors"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      Gunakan Tunnel
                    </button>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#9CA3AF]">Access PIN</label>
                  {connectionMode === 'preview' && (
                    <span className="text-xs font-mono text-[#6B7280] tabular-nums">
                      Default: {hostConfig.pin}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#6B7280] absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={8}
                    value={pinInput}
                    onChange={(e) => setPinInput(e.target.value)}
                    placeholder="••••"
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#0B0C0E] border border-white/[0.1] text-base font-mono tracking-[0.35em] text-[#F3F4F6] focus:outline-none focus:border-[#2F81F7]"
                  />
                </div>
              </div>

              {authError && (
                <p className="text-xs text-[#EF4444] leading-relaxed">{authError}</p>
              )}

              <button
                type="submit"
                disabled={connectionState === 'connecting'}
                className="w-full h-11 rounded-xl bg-[#2F81F7] hover:bg-[#256FE0] active:scale-[0.99] text-sm font-semibold text-white transition-all disabled:opacity-60 cursor-pointer"
              >
                {connectionState === 'connecting'
                  ? 'Connecting...'
                  : connectionMode === 'preview'
                    ? 'Start Remote Session'
                    : 'Connect to Live Host'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Top Display Switcher Bar */}
      <div
        data-ui-chrome="true"
        className={`absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 p-1 rounded-xl bg-[#121418]/92 backdrop-blur-md border border-white/[0.09] transition-all duration-200 max-w-[94vw] ${
          chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-4 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => handleSwitchMonitor(1)}
          className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            monitorIdx === 1 ? 'bg-[#20242D] text-[#F3F4F6]' : 'text-[#8B949E] hover:text-[#F3F4F6]'
          }`}
        >
          <Monitor className="w-3.5 h-3.5" />
          Display 1
        </button>
        <button
          type="button"
          onClick={() => handleSwitchMonitor(2)}
          className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            monitorIdx === 2 ? 'bg-[#20242D] text-[#F3F4F6]' : 'text-[#8B949E] hover:text-[#F3F4F6]'
          }`}
        >
          <Monitor className="w-3.5 h-3.5" />
          Display 2
        </button>
        <button
          type="button"
          onClick={() => handleSwitchMonitor(0)}
          className={`h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            monitorIdx === 0 ? 'bg-[#20242D] text-[#F3F4F6]' : 'text-[#8B949E] hover:text-[#F3F4F6]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          Combined
        </button>

        <div className="hidden sm:flex items-center gap-1.5 pl-2 pr-2.5 ml-1 border-l border-white/[0.08] text-[11px] font-mono text-[#8B949E] tabular-nums whitespace-nowrap">
          <span className="text-[#22C55E]">Live</span>
          <span aria-hidden="true">·</span>
          <span>{measuredFps} FPS</span>
          <span aria-hidden="true">·</span>
          <span>{rttMs} ms</span>
          <span aria-hidden="true">·</span>
          <span>{Math.round(streamSettings.scale * 100)}%</span>
        </div>

        {zoomScale > 1.01 && (
          <button
            type="button"
            onClick={resetZoom}
            className="h-8 px-2.5 rounded-lg text-xs font-mono text-[#60A5FA] hover:bg-white/[0.06] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
            title="Reset Zoom"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            {Math.round(zoomScale * 100)}%
          </button>
        )}

        <button
          type="button"
          onClick={toggleFullscreen}
          className="h-8 w-8 rounded-lg text-[#9CA3AF] hover:text-[#F3F4F6] hover:bg-white/[0.06] inline-flex items-center justify-center shrink-0 cursor-pointer"
          title={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen (Laptop Mode)'}
        >
          {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
        </button>
      </div>

      {/* Main Zoomable / Pannable Canvas Surface */}
      <div
        style={{
          transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoomScale})`,
        }}
        className="will-change-transform flex items-center justify-center w-full h-full p-2 sm:p-4"
      >
        <canvas
          ref={canvasRef}
          className="max-w-full max-h-full w-auto h-auto rounded-lg border border-white/[0.08] shadow-2xl cursor-crosshair bg-[#0D1015]"
        />
      </div>

      {/* Right-Edge Tactile Scroll Rail */}
      <div
        data-ui-chrome="true"
        onPointerDown={handleScrollRailPointerDown}
        onPointerMove={handleScrollRailPointerMove}
        onPointerUp={handleScrollRailPointerUp}
        onPointerCancel={handleScrollRailPointerUp}
        title="Drag vertically to scroll remote window"
        className={`absolute right-3 top-1/2 -translate-y-1/2 z-20 w-8 h-32 rounded-xl bg-[#121418]/85 backdrop-blur-md border border-white/[0.09] flex flex-col items-center justify-between py-2.5 text-[#8B949E] hover:text-[#F3F4F6] cursor-ns-resize touch-none transition-opacity duration-200 ${
          chromeVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <ArrowUp className="w-3.5 h-3.5" />
        <span className="text-[9px] font-mono tracking-wider">SCR</span>
        <ArrowDown className="w-3.5 h-3.5" />
      </div>

      {/* Virtual Dual Analog Gamepad Overlay */}
      {gamepadActive && (
        <div data-ui-chrome="true" className="absolute inset-0 z-20 pointer-events-none">
          {/* Left Analog Stick (Cursor Move) */}
          <div className="pointer-events-auto absolute left-5 bottom-20 flex flex-col items-center gap-2">
            <span className="text-[10px] font-mono text-[#8B949E]">Move</span>
            <div
              {...makeStickHandlers('left')}
              className="w-28 h-28 rounded-full bg-[#121418]/80 backdrop-blur-md border border-white/[0.14] relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
            >
              <div
                style={{ transform: `translate3d(${leftKnob.x}px, ${leftKnob.y}px, 0)` }}
                className="w-11 h-11 rounded-full bg-[#2F81F7]/85 border border-[#60A5FA] shadow-lg pointer-events-none"
              />
            </div>
          </div>

          {/* Right Analog Stick (Scroll) + Mouse Trigger Buttons */}
          <div className="pointer-events-auto absolute right-5 bottom-20 flex flex-col items-end gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onPointerDown={() => sendControl({ type: 'mouse_down', button: 'left' })}
                onPointerUp={() => sendControl({ type: 'mouse_up', button: 'left' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-[#22C55E]/60 text-xs font-mono font-semibold text-[#22C55E] active:bg-[#22C55E] active:text-black cursor-pointer"
              >
                L
              </button>
              <button
                type="button"
                onClick={() => sendControl({ type: 'mouse_click', button: 'middle' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-white/[0.16] text-xs font-mono font-semibold text-[#D1D5DB] active:bg-white/20 cursor-pointer"
              >
                M
              </button>
              <button
                type="button"
                onPointerDown={() => sendControl({ type: 'mouse_down', button: 'right' })}
                onPointerUp={() => sendControl({ type: 'mouse_up', button: 'right' })}
                className="w-11 h-11 rounded-full bg-[#121418]/90 border border-[#EF4444]/60 text-xs font-mono font-semibold text-[#EF4444] active:bg-[#EF4444] active:text-white cursor-pointer"
              >
                R
              </button>
            </div>
            <div className="flex flex-col items-center gap-2">
              <span className="text-[10px] font-mono text-[#8B949E]">Scroll</span>
              <div
                {...makeStickHandlers('right')}
                className="w-28 h-28 rounded-full bg-[#121418]/80 backdrop-blur-md border border-white/[0.14] relative flex items-center justify-center touch-none cursor-grab active:cursor-grabbing"
              >
                <div
                  style={{ transform: `translate3d(${rightKnob.x}px, ${rightKnob.y}px, 0)` }}
                  className="w-11 h-11 rounded-full bg-[#20242D] border border-white/[0.28] shadow-lg pointer-events-none"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Ergonomic Control Dock */}
      <div
        data-ui-chrome="true"
        className={`absolute bottom-3.5 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 p-1.5 rounded-2xl bg-[#121418]/92 backdrop-blur-md border border-white/[0.09] transition-all duration-200 ${
          chromeVisible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-16 pointer-events-none'
        }`}
      >
        <button
          type="button"
          onClick={() => sendControl({ type: 'mouse_click', button: 'left' })}
          className="h-10 px-3 rounded-xl text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.07] active:bg-[#2F81F7] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
        >
          <MousePointerClick className="w-4 h-4" />
          <span>Click</span>
        </button>
        <button
          type="button"
          onClick={() => sendControl({ type: 'mouse_click', button: 'right' })}
          className="h-10 px-3 rounded-xl text-xs font-medium text-[#E5E7EB] hover:bg-white/[0.07] active:bg-[#2F81F7] whitespace-nowrap cursor-pointer"
        >
          Right
        </button>

        <div className="w-px h-5 bg-white/[0.08] mx-0.5" />

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'keyboard' ? 'none' : 'keyboard'))}
          className={`h-10 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeSheet === 'keyboard'
              ? 'bg-[#2F81F7] text-white'
              : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
        >
          <Keyboard className="w-4 h-4" />
          <span className="hidden sm:inline">Keyboard</span>
        </button>

        <button
          type="button"
          onClick={() => setGamepadActive((v) => !v)}
          className={`h-10 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            gamepadActive ? 'bg-[#2F81F7] text-white' : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
        >
          <Gamepad2 className="w-4 h-4" />
          <span className="hidden sm:inline">Gamepad</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSheet((s) => (s === 'stream' ? 'none' : 'stream'))}
          className={`h-10 px-3 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeSheet === 'stream'
              ? 'bg-[#2F81F7] text-white'
              : 'text-[#E5E7EB] hover:bg-white/[0.07]'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          <span className="hidden sm:inline">Stream</span>
        </button>

        <div className="hidden md:flex items-center gap-0.5 pl-1 ml-0.5 border-l border-white/[0.08]">
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
            className="w-9 h-10 rounded-xl flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/[0.07] cursor-pointer"
            title="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setZoomScale((z) => Math.min(5, Number((z + 0.25).toFixed(2))))}
            className="w-9 h-10 rounded-xl flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/[0.07] cursor-pointer"
            title="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Corner Chrome Visibility Toggle */}
      <button
        type="button"
        data-ui-chrome="true"
        onClick={() => setChromeVisible((v) => !v)}
        title={chromeVisible ? 'Hide Controls' : 'Show Controls'}
        className="absolute bottom-3.5 right-3.5 z-30 w-10 h-10 rounded-xl bg-[#121418]/90 backdrop-blur-md border border-white/[0.1] flex items-center justify-center text-[#9CA3AF] hover:text-[#F3F4F6] cursor-pointer"
      >
        {chromeVisible ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
      </button>

      {/* Bottom Sheet: Keyboard & Shortcuts */}
      {activeSheet === 'keyboard' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg bg-[#121418] border-t border-x border-white/[0.1] rounded-t-2xl p-5 shadow-2xl"
        >
          <div className="w-10 h-1 rounded-full bg-white/[0.15] mx-auto mb-4" />
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Keyboard & Shortcuts
            </h2>
            <button
              type="button"
              onClick={() => setActiveSheet('none')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B949E] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-4 gap-2 mb-4">
            {[
              { label: 'Win', key: 'win_key' },
              { label: 'Enter', key: 'enter' },
              { label: 'Bksp', key: 'backspace' },
              { label: 'Esc', key: 'esc' },
              { label: 'Tab', key: 'tab' },
              { label: 'Ctrl+C', key: 'copy' },
              { label: 'Ctrl+V', key: 'paste' },
              { label: 'Desktop', key: 'win_d' },
              { label: 'Alt+F4', key: 'alt_f4' },
              { label: 'TaskMgr', key: 'task_mgr' },
              { label: 'Up', key: 'up' },
              { label: 'Down', key: 'down' },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => sendControl({ type: 'key_press', key: item.key })}
                className="h-10 rounded-lg bg-[#181B20] border border-white/[0.08] text-xs font-mono text-[#E5E7EB] hover:bg-[#222731] active:bg-[#2F81F7] active:text-white transition-colors cursor-pointer"
              >
                {item.label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSendQuickText} className="flex items-center gap-2">
            <input
              type="text"
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder="Ketik teks untuk dikirim ke host..."
              className="flex-1 h-11 px-3.5 rounded-xl bg-[#0B0C0E] border border-white/[0.1] text-sm text-[#F3F4F6] placeholder:text-[#4B5563] focus:outline-none focus:border-[#2F81F7]"
            />
            <button
              type="submit"
              className="h-11 px-4 rounded-xl bg-[#2F81F7] hover:bg-[#256FE0] text-sm font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              Kirim
            </button>
            <button
              type="button"
              onClick={() => sendControl({ type: 'key_press', key: 'enter' })}
              title="Send Enter"
              className="h-11 w-11 rounded-xl bg-[#181B20] border border-white/[0.08] text-[#D1D5DB] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <CornerDownLeft className="w-4 h-4" />
            </button>
          </form>
        </div>
      )}

      {/* Bottom Sheet: Stream Quality & Audio Loopback */}
      {activeSheet === 'stream' && (
        <div
          data-ui-chrome="true"
          className="absolute bottom-0 left-1/2 -translate-x-1/2 z-30 w-full max-w-lg bg-[#121418] border-t border-x border-white/[0.1] rounded-t-2xl p-5 shadow-2xl"
        >
          <div className="w-10 h-1 rounded-full bg-white/[0.15] mx-auto mb-4" />
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-sm font-semibold text-[#F3F4F6]">
              Stream Quality & Audio
            </h2>
            <button
              type="button"
              onClick={() => setActiveSheet('none')}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[#8B949E] hover:text-white hover:bg-white/[0.06] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-5">
            <div>
              <div className="flex items-center justify-between text-xs mb-2">
                <span className="text-[#9CA3AF]">Resolution Scale</span>
                <span className="font-mono text-[#E5E7EB] tabular-nums">
                  {RESOLUTION_MAP[streamSettings.preset].label} · {RESOLUTION_MAP[streamSettings.preset].percent}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                {(['low', 'hd', 'sd', 'full'] as ResolutionPreset[]).map((preset) => {
                  const cfg = RESOLUTION_MAP[preset];
                  const active = streamSettings.preset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => handleResolutionSelect(preset)}
                      className={`py-2.5 px-2 rounded-xl border text-center transition-colors cursor-pointer ${
                        active
                          ? 'bg-[#2F81F7]/15 border-[#2F81F7] text-[#F3F4F6]'
                          : 'bg-[#181B20] border-white/[0.08] text-[#9CA3AF] hover:text-[#F3F4F6]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{cfg.label}</div>
                      <div className="text-[11px] font-mono opacity-75 mt-0.5 tabular-nums">{cfg.percent}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between py-3 border-t border-white/[0.07]">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#181B20] border border-white/[0.08] flex items-center justify-center text-[#D1D5DB]">
                  {streamSettings.audioEnabled ? (
                    <Volume2 className="w-4 h-4 text-[#22C55E]" />
                  ) : (
                    <VolumeX className="w-4 h-4 text-[#6B7280]" />
                  )}
                </div>
                <div>
                  <div className="text-sm font-medium text-[#F3F4F6]">Host Audio Loopback</div>
                  <div className="text-xs text-[#8B949E]">{audioStatus}</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={streamSettings.audioEnabled}
                onClick={() => handleToggleAudio(!streamSettings.audioEnabled)}
                className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer ${
                  streamSettings.audioEnabled ? 'bg-[#22C55E]' : 'bg-white/[0.14]'
                }`}
              >
                <div
                  className={`w-5 h-5 rounded-full bg-white transition-transform ${
                    streamSettings.audioEnabled ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <p className="text-xs text-[#6B7280]">
              Per-Monitor DPI v2 aktif — layar dan koordinat kursor presisi 100% tanpa crop pada scaling Windows 125%–150%.
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
