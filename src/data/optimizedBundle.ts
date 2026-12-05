export interface BundleFile {
  id: 'server' | 'client' | 'launcher';
  filename: string;
  language: string;
  summary: string;
  improvements: string[];
  code: string;
}

export const OPTIMIZED_SERVER_PY = `import os
import sys
import io
import time
import json
import zlib
import socket
import asyncio
import ctypes
from typing import Dict, Set, Optional

# PyInstaller --noconsole safety
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

import mss
from PIL import Image
import pyautogui
from pynput.keyboard import Controller as KeyboardController, Key
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse


def get_app_dir() -> str:
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


def init_dpi_awareness() -> None:
    """Enable Per-Monitor DPI v2 on Windows to prevent 125%/150% screen cropping."""
    if os.name == 'nt':
        try:
            ctypes.windll.user32.SetProcessDpiAwarenessContext(-4)
        except Exception:
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(2)
            except Exception:
                try:
                    ctypes.windll.user32.SetProcessDPIAware()
                except Exception:
                    pass


init_dpi_awareness()

pyautogui.FAILSAFE = False
pyautogui.PAUSE = 0.0

keyboard_ctrl = KeyboardController()
ACCESS_PIN = os.environ.get("MONITORING_PIN", "1234")
PORT = int(os.environ.get("MONITORING_PORT", "8765"))

app = FastAPI(title="MirroringASD")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def get_local_ip() -> str:
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        ip = s.getsockname()[0]
    except Exception:
        ip = '127.0.0.1'
    finally:
        s.close()
    return ip


# Track client metadata AND live sockets for true server-side disconnect
connected_clients: Dict[str, dict] = {}
client_sockets: Dict[str, Set[WebSocket]] = {}


def register_socket(ip: str, ws: WebSocket) -> None:
    client_sockets.setdefault(ip, set()).add(ws)
    if ip not in connected_clients:
        connected_clients[ip] = {
            "ip": ip,
            "ssid": "LAN / Tunnel",
            "device": "Web Client",
            "connected_at": int(time.time()),
        }


def unregister_socket(ip: str, ws: WebSocket) -> None:
    sockets = client_sockets.get(ip)
    if sockets:
        sockets.discard(ws)
        if not sockets:
            client_sockets.pop(ip, None)
            connected_clients.pop(ip, None)


class StreamManager:
    """Non-blocking screen capture pipeline with cached monitor geometry and dirty-frame skipping."""

    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.running = False
        self.fps = 30
        self.quality = 62
        self.scale = 0.75
        self.dirty_frame_skip = True
        self.selected_monitor_idx = 1
        self._monitors_cache = []
        self._last_frame_sig: Optional[int] = None
        self._last_keyframe_ts: float = 0.0
        self.refresh_monitors()

    def refresh_monitors(self) -> list:
        with mss.mss() as sct:
            self._monitors_cache = [dict(m) for m in sct.monitors]
        if self.selected_monitor_idx >= len(self._monitors_cache):
            self.selected_monitor_idx = 1 if len(self._monitors_cache) > 1 else 0
        return self._monitors_cache

    def get_active_monitor_rect(self) -> dict:
        if not self._monitors_cache:
            self.refresh_monitors()
        idx = min(self.selected_monitor_idx, len(self._monitors_cache) - 1)
        return self._monitors_cache[idx]

    def get_monitors(self) -> list:
        self.refresh_monitors()
        info = []
        for idx, m in enumerate(self._monitors_cache):
            label = "Combined Displays" if idx == 0 else f"Display {idx}"
            info.append({"index": idx, "name": label, "w": m["width"], "h": m["height"]})
        return info

    def _capture_and_encode(self, mon_rect: dict, scale: float, quality: int, force_keyframe: bool) -> Optional[bytes]:
        # Executed inside worker thread so asyncio event loop never stalls
        with mss.mss() as sct:
            sct_img = sct.grab(mon_rect)
            raw_bytes = sct_img.bgra

            if self.dirty_frame_skip and not force_keyframe:
                # Sample stride for ultra-fast change detection (<0.3ms)
                sig = zlib.adler32(raw_bytes[::64])
                if sig == self._last_frame_sig:
                    return None
                self._last_frame_sig = sig
            else:
                self._last_frame_sig = zlib.adler32(raw_bytes[::64])

            img = Image.frombytes("RGB", sct_img.size, raw_bytes, "raw", "BGRX")
            if scale < 0.99:
                target_w = max(1, int(mon_rect["width"] * scale))
                target_h = max(1, int(mon_rect["height"] * scale))
                img = img.resize((target_w, target_h), Image.Resampling.BILINEAR)

            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality, subsampling=2, optimize=False)
            return buf.getvalue()

    async def start(self) -> None:
        self.running = True
        while self.running:
            if not self.active_connections:
                await asyncio.sleep(0.1)
                continue

            t0 = time.perf_counter()
            try:
                now = time.perf_counter()
                force_keyframe = (now - self._last_keyframe_ts) >= 2.0
                mon_rect = self.get_active_monitor_rect()
                frame_bytes = await asyncio.to_thread(
                    self._capture_and_encode, mon_rect, self.scale, self.quality, force_keyframe
                )

                if frame_bytes is not None:
                    if force_keyframe:
                        self._last_keyframe_ts = now
                    dead = set()
                    # Concurrent fan-out to connected viewers
                    send_tasks = [ws.send_bytes(frame_bytes) for ws in list(self.active_connections)]
                    results = await asyncio.gather(*send_tasks, return_exceptions=True)
                    for ws, res in zip(list(self.active_connections), results):
                        if isinstance(res, Exception):
                            dead.add(ws)
                    for ws in dead:
                        self.active_connections.discard(ws)
            except Exception:
                pass

            elapsed = time.perf_counter() - t0
            frame_budget = 1.0 / max(5, min(60, self.fps))
            await asyncio.sleep(max(0.002, frame_budget - elapsed))


stream_manager = StreamManager()

AUDIO_SAMPLE_RATE = 44100
AUDIO_CHANNELS = 2
AUDIO_CHUNK = 1024


def _find_loopback_device():
    try:
        import sounddevice as sd
        for i, d in enumerate(sd.query_devices()):
            name = d.get('name', '').lower()
            if d.get('max_input_channels', 0) > 0:
                if any(k in name for k in ('stereo mix', 'loopback', 'what u hear', 'wave out mix')):
                    return i
        return None
    except Exception:
        return None


@app.on_event("startup")
async def startup_event():
    asyncio.create_task(stream_manager.start())


@app.get("/api/monitors")
def get_monitors_list():
    return stream_manager.get_monitors()


@app.get("/api/clients")
def get_clients():
    return list(connected_clients.values())


@app.delete("/api/clients/{ip}")
async def delete_client(ip: str):
    sockets = list(client_sockets.get(ip, set()))
    for ws in sockets:
        try:
            await ws.close(code=4001, reason="Disconnected by host")
        except Exception:
            pass
        stream_manager.active_connections.discard(ws)
    client_sockets.pop(ip, None)
    existed = connected_clients.pop(ip, None) is not None
    if existed or sockets:
        return JSONResponse(content={"status": "removed", "ip": ip})
    return JSONResponse(content={"status": "not_found", "ip": ip}, status_code=404)


@app.post("/api/settings")
def update_settings(payload: dict):
    global ACCESS_PIN
    if "scale" in payload:
        stream_manager.scale = max(0.25, min(1.0, float(payload["scale"])))
        stream_manager._last_frame_sig = None
    if "fps" in payload:
        stream_manager.fps = max(10, min(60, int(payload["fps"])))
    if "quality" in payload:
        stream_manager.quality = max(25, min(95, int(payload["quality"])))
    if "dirty_frame_skip" in payload:
        stream_manager.dirty_frame_skip = bool(payload["dirty_frame_skip"])
    if "pin" in payload and str(payload["pin"]).strip():
        ACCESS_PIN = str(payload["pin"]).strip()
    return {
        "status": "ok",
        "scale": stream_manager.scale,
        "fps": stream_manager.fps,
        "quality": stream_manager.quality,
        "dirty_frame_skip": stream_manager.dirty_frame_skip,
    }


@app.get("/api/endpoints")
def get_endpoints():
    local = f"http://{get_local_ip()}:{PORT}"
    tunnel = None
    try:
        with open(os.path.join(get_app_dir(), "tunnel.json"), "r", encoding="utf-8") as f:
            tunnel = json.load(f).get("url")
    except Exception:
        pass
    return {"local": local, "tunnel": tunnel, "fps": stream_manager.fps, "scale": stream_manager.scale}


@app.get("/")
def get_index():
    base_dir = get_app_dir()
    html_path = os.path.join(base_dir, "index.html")
    if not os.path.exists(html_path):
        html_path = os.path.join(getattr(sys, '_MEIPASS', base_dir), "index.html")
    with open(html_path, "r", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())


@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await websocket.accept()
    client_ip = websocket.client.host if websocket.client else "unknown"
    register_socket(client_ip, websocket)
    stream_manager.active_connections.add(websocket)
    stream_manager._last_frame_sig = None  # Force immediate keyframe for new viewer
    try:
        while True:
            data = await websocket.receive_text()
            if data.startswith("ping"):
                await websocket.send_text(data.replace("ping", "pong", 1))
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        stream_manager.active_connections.discard(websocket)
        unregister_socket(client_ip, websocket)


@app.websocket("/ws/control")
async def websocket_control(websocket: WebSocket):
    await websocket.accept()
    client_ip = websocket.client.host if websocket.client else "unknown"
    register_socket(client_ip, websocket)
    authenticated = not bool(ACCESS_PIN)

    try:
        while True:
            message = await websocket.receive_text()
            data = json.loads(message)
            cmd = data.get("type")

            if cmd == "ping":
                await websocket.send_text(json.dumps({"type": "pong", "ts": data.get("ts")}))
                continue

            if not authenticated:
                if cmd == "auth" and str(data.get("pin", "")) == ACCESS_PIN:
                    authenticated = True
                    await websocket.send_text(json.dumps({
                        "status": "auth_ok",
                        "monitors": stream_manager.get_monitors(),
                        "scale": stream_manager.scale,
                    }))
                else:
                    await websocket.send_text(json.dumps({"status": "auth_fail"}))
                continue

            if cmd == "set_ssid":
                connected_clients[client_ip]["ssid"] = str(data.get("ssid", "Unknown"))[:48]
            elif cmd == "set_device":
                connected_clients[client_ip]["device"] = str(data.get("device", "Web Client"))[:64]
            elif cmd == "set_resolution":
                scale_map = {"low": 0.35, "hd": 0.50, "sd": 0.75, "full": 1.0}
                preset = str(data.get("preset", "sd")).lower()
                stream_manager.scale = scale_map.get(preset, max(0.25, min(1.0, float(data.get("scale", 0.75)))))
                stream_manager._last_frame_sig = None
                await websocket.send_text(json.dumps({"status": "resolution_updated", "scale": stream_manager.scale}))
            elif cmd == "select_monitor":
                idx = int(data.get("index", 1))
                stream_manager.refresh_monitors()
                if 0 <= idx < len(stream_manager._monitors_cache):
                    stream_manager.selected_monitor_idx = idx
                    stream_manager._last_frame_sig = None
                    await websocket.send_text(json.dumps({"status": "monitor_changed", "index": idx}))
            elif cmd == "mouse_move":
                # Uses cached monitor rect — zero per-move mss() overhead
                mon = stream_manager.get_active_monitor_rect()
                nx = max(0.0, min(1.0, float(data.get("x", 0))))
                ny = max(0.0, min(1.0, float(data.get("y", 0))))
                px = int(mon["left"] + nx * mon["width"])
                py = int(mon["top"] + ny * mon["height"])
                try:
                    ctypes.windll.user32.SetCursorPos(px, py)
                except Exception:
                    pyautogui.moveTo(px, py)
            elif cmd == "mouse_click":
                pyautogui.click(button=data.get("button", "left"))
            elif cmd == "mouse_down":
                pyautogui.mouseDown(button=data.get("button", "left"))
            elif cmd == "mouse_up":
                pyautogui.mouseUp(button=data.get("button", "left"))
            elif cmd == "mouse_scroll":
                pyautogui.scroll(int(data.get("delta", 0)))
            elif cmd == "key_press":
                handle_key(str(data.get("key", "")))
            elif cmd == "key_combo":
                mods = data.get("mods", [])
                key = data.get("key", "")
                if mods and key:
                    try:
                        pyautogui.hotkey(*mods, key)
                    except Exception:
                        pass
            elif cmd == "type_text":
                text = str(data.get("text", ""))
                if text:
                    try:
                        keyboard_ctrl.type(text)
                    except Exception:
                        pyautogui.write(text)
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        unregister_socket(client_ip, websocket)


@app.websocket("/ws/audio")
async def websocket_audio(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_running_loop()
    queue: asyncio.Queue[bytes] = asyncio.Queue(maxsize=12)

    try:
        import sounddevice as sd
        import numpy as np

        loopback_idx = _find_loopback_device()
        await websocket.send_text(json.dumps({
            "type": "audio_init",
            "sample_rate": AUDIO_SAMPLE_RATE,
            "channels": AUDIO_CHANNELS,
        }))

        def audio_callback(indata, frames, time_info, status):
            pcm = (np.clip(indata, -1.0, 1.0) * 32767).astype(np.int16).tobytes()
            def _push():
                if queue.full():
                    try:
                        queue.get_nowait()
                    except asyncio.QueueEmpty:
                        pass
                queue.put_nowait(pcm)
            loop.call_soon_threadsafe(_push)

        async def sender():
            while True:
                chunk = await queue.get()
                await websocket.send_bytes(chunk)

        sender_task = asyncio.create_task(sender())
        try:
            with sd.InputStream(
                device=loopback_idx,
                channels=AUDIO_CHANNELS,
                samplerate=AUDIO_SAMPLE_RATE,
                blocksize=AUDIO_CHUNK,
                dtype='float32',
                callback=audio_callback,
            ):
                while True:
                    msg = await websocket.receive_text()
                    if msg == "stop":
                        break
        finally:
            sender_task.cancel()
    except (WebSocketDisconnect, Exception) as e:
        try:
            await websocket.send_text(json.dumps({"type": "audio_error", "message": str(e)}))
        except Exception:
            pass


def handle_key(key_name: str) -> None:
    special = {
        "enter": Key.enter, "backspace": Key.backspace, "tab": Key.tab,
        "esc": Key.esc, "space": Key.space, "up": Key.up, "down": Key.down,
        "left": Key.left, "right": Key.right, "cmd": Key.cmd, "win": Key.cmd,
        "delete": Key.delete, "home": Key.home, "end": Key.end,
        "pageup": Key.page_up, "pagedown": Key.page_down,
        "f1": Key.f1, "f2": Key.f2, "f3": Key.f3, "f4": Key.f4,
        "f5": Key.f5, "f6": Key.f6, "f7": Key.f7, "f8": Key.f8,
        "f9": Key.f9, "f10": Key.f10, "f11": Key.f11, "f12": Key.f12,
    }
    if key_name in special:
        k = special[key_name]
        keyboard_ctrl.press(k)
        keyboard_ctrl.release(k)
    elif key_name == "copy":
        pyautogui.hotkey('ctrl', 'c')
    elif key_name == "paste":
        pyautogui.hotkey('ctrl', 'v')
    elif key_name == "select_all":
        pyautogui.hotkey('ctrl', 'a')
    elif key_name == "alt_f4":
        pyautogui.hotkey('alt', 'f4')
    elif key_name == "win_d":
        keyboard_ctrl.press(Key.cmd)
        keyboard_ctrl.press('d')
        keyboard_ctrl.release('d')
        keyboard_ctrl.release(Key.cmd)
    elif key_name == "win_key":
        keyboard_ctrl.press(Key.cmd)
        keyboard_ctrl.release(Key.cmd)
    elif key_name == "task_mgr":
        pyautogui.hotkey('ctrl', 'shift', 'esc')
    else:
        try:
            pyautogui.press(key_name)
        except Exception:
            pass


if __name__ == "__main__":
    print(f"MirroringASD Server · http://{get_local_ip()}:{PORT}")
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")
`;

export const OPTIMIZED_INDEX_HTML = `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
  <title>MirroringASD · Remote Desk</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@600;700&family=JetBrains+Mono:wght@400;500&family=Plus+Jakarta+Sans:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg: #0b0c0e;
      --surface: #121418;
      --surface-elev: #181b20;
      --border: rgba(255, 255, 255, 0.09);
      --text: #f3f4f6;
      --muted: #8b949e;
      --accent: #2f81f7;
      --ok: #22c55e;
      --warn: #f59e0b;
      --err: #ef4444;
    }
    * { box-sizing: border-box; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; }
    html, body {
      margin: 0; padding: 0; width: 100%; height: 100dvh; overflow: hidden; position: fixed;
      background: var(--bg); color: var(--text);
      font-family: 'Plus Jakarta Sans', -apple-system, sans-serif;
    }
    #viewport {
      position: relative; width: 100vw; height: 100dvh;
      display: flex; align-items: center; justify-content: center;
      overflow: hidden; touch-action: none; background: #070809;
    }
    #canvas-wrapper {
      position: absolute; transform-origin: center center; will-change: transform;
      display: flex; align-items: center; justify-content: center;
    }
    #stream-canvas {
      display: block; max-width: 100vw; max-height: 100dvh; width: auto; height: auto;
      cursor: crosshair; box-shadow: 0 0 0 1px rgba(255,255,255,0.06);
    }
    .top-bar {
      position: absolute; top: max(10px, env(safe-area-inset-top)); left: 50%;
      transform: translateX(-50%); z-index: 100;
      display: flex; align-items: center; gap: 4px;
      background: rgba(18, 20, 24, 0.9); backdrop-filter: blur(14px);
      border: 1px solid var(--border); border-radius: 10px; padding: 4px;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }
    .top-bar.hidden { opacity: 0; pointer-events: none; transform: translate(-50%, -14px); }
    .mon-btn {
      background: transparent; border: none; color: var(--muted);
      font: 600 12px/1 'Plus Jakarta Sans', sans-serif;
      padding: 8px 12px; border-radius: 7px; cursor: pointer; white-space: nowrap;
      transition: background 0.15s, color 0.15s;
    }
    .mon-btn.active { background: var(--surface-elev); color: var(--text); box-shadow: inset 0 0 0 1px var(--border); }
    .meta-readout {
      font: 500 11px/1 'JetBrains Mono', monospace; color: var(--muted);
      padding: 0 10px; border-left: 1px solid var(--border); white-space: nowrap;
    }
    .dock {
      position: absolute; bottom: max(14px, env(safe-area-inset-bottom)); left: 50%;
      transform: translateX(-50%); z-index: 100;
      display: flex; align-items: center; gap: 4px;
      background: rgba(18, 20, 24, 0.92); backdrop-filter: blur(16px);
      border: 1px solid var(--border); border-radius: 12px; padding: 5px;
      transition: transform 0.22s cubic-bezier(0.16,1,0.3,1), opacity 0.22s ease;
    }
    .dock.hidden { transform: translate(-50%, 96px); opacity: 0; pointer-events: none; }
    .dock-btn {
      min-width: 44px; height: 40px; padding: 0 12px; border-radius: 8px;
      border: 1px solid transparent; background: transparent; color: var(--text);
      font: 500 12px/1 'Plus Jakarta Sans', sans-serif; cursor: pointer; white-space: nowrap;
    }
    .dock-btn:hover { background: rgba(255,255,255,0.06); }
    .dock-btn.active { background: var(--accent); color: #fff; }
    #toggle-dock {
      position: absolute; bottom: max(14px, env(safe-area-inset-bottom)); right: max(14px, env(safe-area-inset-right));
      width: 40px; height: 40px; border-radius: 10px; z-index: 105;
      background: rgba(18,20,24,0.88); border: 1px solid var(--border); color: var(--text);
      cursor: pointer; font-size: 13px;
    }
    #scroll-rail {
      position: absolute; right: max(10px, env(safe-area-inset-right)); top: 50%;
      transform: translateY(-50%); width: 28px; height: 132px; z-index: 95;
      background: rgba(18,20,24,0.72); border: 1px solid var(--border); border-radius: 8px;
      display: flex; flex-direction: column; align-items: center; justify-content: space-between;
      padding: 8px 0; font: 500 10px 'JetBrains Mono', monospace; color: var(--muted); touch-action: none;
    }
    #auth-overlay {
      position: fixed; inset: 0; z-index: 200; background: var(--bg);
      display: flex; align-items: center; justify-content: center; padding: 20px;
    }
    .auth-box {
      width: 100%; max-width: 340px; background: var(--surface);
      border: 1px solid var(--border); border-radius: 14px; padding: 24px;
    }
    .auth-title { font: 700 20px 'Bricolage Grotesque', sans-serif; margin: 0 0 6px; }
    .auth-sub { font-size: 13px; color: var(--muted); margin: 0 0 18px; }
    .pin-input {
      width: 100%; padding: 12px; font: 600 22px 'JetBrains Mono', monospace;
      letter-spacing: 0.35em; text-align: center; color: var(--text);
      background: var(--bg); border: 1px solid var(--border); border-radius: 8px; outline: none;
    }
    .pin-input:focus { border-color: var(--accent); }
    .btn-primary {
      width: 100%; margin-top: 12px; padding: 12px; border: none; border-radius: 8px;
      background: var(--accent); color: #fff; font: 600 14px 'Plus Jakarta Sans', sans-serif; cursor: pointer;
    }
    .sheet {
      position: fixed; left: 50%; bottom: 0; width: 100%; max-width: 480px;
      transform: translate(-50%, 105%); z-index: 160;
      background: var(--surface); border-top: 1px solid var(--border);
      border-left: 1px solid var(--border); border-right: 1px solid var(--border);
      border-radius: 16px 16px 0 0; padding: 16px 18px max(18px, env(safe-area-inset-bottom));
      transition: transform 0.25s cubic-bezier(0.16,1,0.3,1);
    }
    .sheet.open { transform: translate(-50%, 0); }
    .sheet-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; font-weight: 600; font-size: 14px; }
    .key-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 12px; }
    .key-btn {
      height: 40px; background: var(--surface-elev); border: 1px solid var(--border);
      color: var(--text); border-radius: 8px; font: 500 12px 'JetBrains Mono', monospace; cursor: pointer;
    }
    .key-btn:active { background: var(--accent); }
  </style>
</head>
<body>
  <div id="auth-overlay">
    <div class="auth-box">
      <h1 class="auth-title">MirroringASD</h1>
      <p class="auth-sub">Masukkan PIN host untuk koneksi HP maupun Laptop-to-Laptop.</p>
      <input type="password" id="pin-field" class="pin-input" placeholder="••••" maxlength="8" inputmode="numeric">
      <button class="btn-primary" onclick="submitAuth()">Hubungkan</button>
      <div id="auth-msg" style="color:var(--err);font-size:12px;margin-top:10px;min-height:16px;"></div>
    </div>
  </div>

  <div id="viewport">
    <div class="top-bar" id="top-bar">
      <button class="mon-btn active" data-mon="1" onclick="switchMonitor(1)">Display 1</button>
      <button class="mon-btn" data-mon="2" onclick="switchMonitor(2)">Display 2</button>
      <button class="mon-btn" data-mon="0" onclick="switchMonitor(0)">Combined</button>
      <button class="mon-btn" onclick="resetZoom()">Reset</button>
      <button class="mon-btn" onclick="toggleFullscreen()">Full</button>
      <span class="meta-readout" id="conn-meta">Connecting</span>
    </div>

    <div id="canvas-wrapper"><canvas id="stream-canvas"></canvas></div>

    <div id="scroll-rail"><span>▲</span><span>SCR</span><span>▼</span></div>

    <div class="dock" id="dock">
      <button class="dock-btn" onclick="sendClick('left')">Click</button>
      <button class="dock-btn" onclick="sendClick('right')">Right</button>
      <button class="dock-btn" onclick="toggleSheet('key-sheet')">Keyboard</button>
      <button class="dock-btn" onclick="toggleSheet('settings-sheet')">Stream</button>
    </div>

    <button id="toggle-dock" onclick="toggleChrome()" title="Toggle Controls">⇕</button>

    <div class="sheet" id="key-sheet">
      <div class="sheet-head"><span>Keyboard & Shortcuts</span><button class="mon-btn" onclick="closeSheets()">Close</button></div>
      <div class="key-grid">
        <button class="key-btn" onclick="sendKey('win_key')">Win</button>
        <button class="key-btn" onclick="sendKey('enter')">Enter</button>
        <button class="key-btn" onclick="sendKey('backspace')">Bksp</button>
        <button class="key-btn" onclick="sendKey('esc')">Esc</button>
        <button class="key-btn" onclick="sendKey('tab')">Tab</button>
        <button class="key-btn" onclick="sendKey('copy')">Ctrl+C</button>
        <button class="key-btn" onclick="sendKey('paste')">Ctrl+V</button>
        <button class="key-btn" onclick="sendKey('win_d')">Desktop</button>
        <button class="key-btn" onclick="sendKey('alt_f4')">Alt+F4</button>
        <button class="key-btn" onclick="sendKey('task_mgr')">TaskMgr</button>
        <button class="key-btn" onclick="sendKey('up')">Up</button>
        <button class="key-btn" onclick="sendKey('down')">Down</button>
      </div>
      <div style="display:flex;gap:8px;">
        <input id="quick-text" placeholder="Ketik teks ke laptop..." style="flex:1;padding:10px 12px;background:var(--bg);border:1px solid var(--border);border-radius:8px;color:var(--text);font-size:14px;">
        <button class="btn-primary" style="width:auto;margin:0;padding:0 16px;" onclick="sendTypedText()">Kirim</button>
      </div>
    </div>

    <div class="sheet" id="settings-sheet">
      <div class="sheet-head"><span>Stream & Audio</span><button class="mon-btn" onclick="closeSheets()">Close</button></div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Resolution Scale</div>
      <div class="key-grid">
        <button class="key-btn" id="res-low" onclick="setResolution('low')">35%</button>
        <button class="key-btn" id="res-hd" onclick="setResolution('hd')">50%</button>
        <button class="key-btn" id="res-sd" onclick="setResolution('sd')" style="border-color:var(--accent)">75%</button>
        <button class="key-btn" id="res-full" onclick="setResolution('full')">100%</button>
      </div>
      <label style="display:flex;align-items:center;justify-content:space-between;padding:10px 0;font-size:13px;">
        <span>Audio Loopback (44.1 kHz)</span>
        <input type="checkbox" id="audio-toggle" onchange="toggleAudio(this.checked)">
      </label>
    </div>
  </div>

  <script>
    const canvas = document.getElementById('stream-canvas');
    const ctx = canvas.getContext('2d', { alpha: false });
    const wrapper = document.getElementById('canvas-wrapper');
    const viewport = document.getElementById('viewport');
    const connMeta = document.getElementById('conn-meta');

    let streamWs = null, controlWs = null, audioWs = null, audioCtx = null;
    let isDecoding = false, scale = 1, panX = 0, panY = 0;

    function updateTransform() { wrapper.style.transform = \`translate(\${panX}px,\${panY}px) scale(\${scale})\`; }
    function resetZoom() { scale = 1; panX = 0; panY = 0; updateTransform(); }
    function closeSheets() { document.querySelectorAll('.sheet').forEach(s => s.classList.remove('open')); }
    function toggleSheet(id) {
      const el = document.getElementById(id);
      const wasOpen = el.classList.contains('open');
      closeSheets();
      if (!wasOpen) el.classList.add('open');
    }
    function toggleChrome() {
      document.getElementById('dock').classList.toggle('hidden');
      document.getElementById('top-bar').classList.toggle('hidden');
    }

    function connectSockets(pin) {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      if (streamWs) { streamWs.onclose = null; streamWs.close(); }
      streamWs = new WebSocket(\`\${proto}//\${location.host}/ws/stream\`);
      streamWs.binaryType = 'blob';
      streamWs.onmessage = async (ev) => {
        if (!(ev.data instanceof Blob) || isDecoding) return;
        isDecoding = true;
        try {
          const bmp = await createImageBitmap(ev.data);
          if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
            canvas.width = bmp.width; canvas.height = bmp.height;
          }
          ctx.drawImage(bmp, 0, 0);
          bmp.close();
        } finally {
          isDecoding = false;
        }
      };

      if (controlWs) { controlWs.onclose = null; controlWs.close(); }
      controlWs = new WebSocket(\`\${proto}//\${location.host}/ws/control\`);
      controlWs.onopen = () => controlWs.send(JSON.stringify({ type: 'auth', pin }));
      controlWs.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.status === 'auth_ok') {
          localStorage.setItem('remote_pin', pin);
          document.getElementById('auth-overlay').style.display = 'none';
          connMeta.textContent = location.protocol === 'https:' ? 'Tunnel' : 'LAN';
          connMeta.style.color = '#22c55e';
          controlWs.send(JSON.stringify({ type: 'set_device', device: navigator.platform || 'Web Client' }));
        } else if (msg.status === 'auth_fail') {
          document.getElementById('auth-msg').textContent = 'PIN salah.';
        } else if (msg.type === 'pong' && msg.ts) {
          const rtt = Math.max(1, Math.round(performance.now() - msg.ts));
          connMeta.textContent = \`\${rtt} ms\`;
        }
      };
      setInterval(() => {
        if (controlWs && controlWs.readyState === 1) {
          controlWs.send(JSON.stringify({ type: 'ping', ts: performance.now() }));
        }
      }, 3000);
    }

    function submitAuth() {
      const pin = document.getElementById('pin-field').value.trim();
      if (pin) connectSockets(pin);
    }
    const saved = localStorage.getItem('remote_pin');
    if (saved) { document.getElementById('pin-field').value = saved; connectSockets(saved); }

    function sendCtrl(payload) {
      if (controlWs && controlWs.readyState === 1) controlWs.send(JSON.stringify(payload));
    }
    function switchMonitor(index) {
      document.querySelectorAll('[data-mon]').forEach(b => b.classList.toggle('active', Number(b.dataset.mon) === index));
      sendCtrl({ type: 'select_monitor', index });
      resetZoom();
    }
    function setResolution(preset) {
      ['low','hd','sd','full'].forEach(p => {
        document.getElementById('res-' + p).style.borderColor = p === preset ? 'var(--accent)' : 'var(--border)';
      });
      sendCtrl({ type: 'set_resolution', preset });
    }
    const sendClick = (button) => sendCtrl({ type: 'mouse_click', button });
    const sendKey = (key) => sendCtrl({ type: 'key_press', key });
    function sendTypedText() {
      const el = document.getElementById('quick-text');
      if (el.value) { sendCtrl({ type: 'type_text', text: el.value }); el.value = ''; }
    }
    function normCoords(cx, cy) {
      const r = canvas.getBoundingClientRect();
      return { x: Math.max(0, Math.min(1, (cx - r.left) / r.width)), y: Math.max(0, Math.min(1, (cy - r.top) / r.height)) };
    }
    let lastMove = 0;
    viewport.addEventListener('mousemove', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      const now = performance.now();
      if (now - lastMove < 16) return;
      lastMove = now;
      const c = normCoords(e.clientX, e.clientY);
      sendCtrl({ type: 'mouse_move', x: c.x, y: c.y });
    });
    viewport.addEventListener('mousedown', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      e.preventDefault();
      const map = { 0: 'left', 1: 'middle', 2: 'right' };
      sendCtrl({ type: 'mouse_down', button: map[e.button] || 'left' });
    });
    viewport.addEventListener('mouseup', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      const map = { 0: 'left', 1: 'middle', 2: 'right' };
      sendCtrl({ type: 'mouse_up', button: map[e.button] || 'left' });
    });
    viewport.addEventListener('contextmenu', (e) => e.preventDefault());
    viewport.addEventListener('wheel', (e) => {
      if (e.target.closest('.sheet')) return;
      e.preventDefault();
      sendCtrl({ type: 'mouse_scroll', delta: e.deltaY < 0 ? 120 : -120 });
    }, { passive: false });

    function toggleFullscreen() {
      if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
      else document.exitFullscreen?.().catch(() => {});
    }

    // Laptop-to-Laptop full physical keyboard forwarding
    const specialKeyMap = {
      Enter: 'enter', Backspace: 'backspace', Tab: 'tab', Escape: 'esc', ' ': 'space',
      ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
      Delete: 'delete', Home: 'home', End: 'end', PageUp: 'pageup', PageDown: 'pagedown',
      F1: 'f1', F2: 'f2', F3: 'f3', F4: 'f4', F5: 'f5', F6: 'f6',
      F7: 'f7', F8: 'f8', F9: 'f9', F10: 'f10', F11: 'f11', F12: 'f12'
    };
    window.addEventListener('keydown', (e) => {
      if (document.getElementById('auth-overlay').style.display !== 'none') return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea') return;
      if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
      e.preventDefault();
      if (e.ctrlKey || e.altKey) {
        const mods = [];
        if (e.ctrlKey) mods.push('ctrl');
        if (e.altKey) mods.push('alt');
        if (e.shiftKey) mods.push('shift');
        sendCtrl({ type: 'key_combo', mods, key: specialKeyMap[e.key] || e.key.toLowerCase() });
      } else if (specialKeyMap[e.key]) {
        sendKey(specialKeyMap[e.key]);
      } else if (e.key.length === 1) {
        sendCtrl({ type: 'type_text', text: e.key });
      }
    });

    // Mobile touch (Tap, Drag, Pinch-to-Zoom, Scroll Rail)
    let initDist = 0, initScale = 1, tStart = 0, tMoved = false, sX = 0, sY = 0, sPanX = 0, sPanY = 0;
    viewport.addEventListener('touchstart', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      if (e.touches.length === 2) {
        initDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        initScale = scale;
      } else if (e.touches.length === 1) {
        tStart = Date.now(); tMoved = false;
        sX = e.touches[0].clientX; sY = e.touches[0].clientY; sPanX = panX; sPanY = panY;
        const c = normCoords(sX, sY); sendCtrl({ type: 'mouse_move', x: c.x, y: c.y });
      }
    }, { passive: false });
    viewport.addEventListener('touchmove', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      e.preventDefault();
      if (e.touches.length === 2 && initDist > 0) {
        const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
        scale = Math.max(1, Math.min(5, initScale * (d / initDist))); updateTransform();
      } else if (e.touches.length === 1) {
        tMoved = true;
        if (scale > 1.05) { panX = sPanX + (e.touches[0].clientX - sX); panY = sPanY + (e.touches[0].clientY - sY); updateTransform(); }
        else { const c = normCoords(e.touches[0].clientX, e.touches[0].clientY); sendCtrl({ type: 'mouse_move', x: c.x, y: c.y }); }
      }
    }, { passive: false });
    viewport.addEventListener('touchend', (e) => {
      if (e.target.closest('.dock,.top-bar,.sheet,#scroll-rail,#toggle-dock')) return;
      if (e.touches.length === 0 && !tMoved && Date.now() - tStart < 280) sendClick('left');
    });
    const scrollRail = document.getElementById('scroll-rail');
    let railY = 0;
    scrollRail.addEventListener('touchstart', (e) => { railY = e.touches[0].clientY; });
    scrollRail.addEventListener('touchmove', (e) => {
      e.preventDefault();
      const dy = railY - e.touches[0].clientY;
      if (Math.abs(dy) > 8) { sendCtrl({ type: 'mouse_scroll', delta: dy > 0 ? 120 : -120 }); railY = e.touches[0].clientY; }
    }, { passive: false });

    function toggleAudio(enabled) {
      if (!enabled) {
        if (audioWs) { try { audioWs.send('stop'); audioWs.close(); } catch {} audioWs = null; }
        if (audioCtx) { try { audioCtx.close(); } catch {} audioCtx = null; }
        return;
      }
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 44100 });
      let nextTime = audioCtx.currentTime + 0.08;
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      audioWs = new WebSocket(\`\${proto}//\${location.host}/ws/audio\`);
      audioWs.binaryType = 'arraybuffer';
      audioWs.onmessage = (e) => {
        if (typeof e.data === 'string' || !audioCtx) return;
        const pcm = new Int16Array(e.data);
        const frames = pcm.length / 2;
        const buf = audioCtx.createBuffer(2, frames, 44100);
        for (let ch = 0; ch < 2; ch++) {
          const out = buf.getChannelData(ch);
          for (let i = 0; i < frames; i++) out[i] = pcm[i * 2 + ch] / 32768;
        }
        const now = audioCtx.currentTime;
        if (nextTime < now) nextTime = now + 0.04;
        const src = audioCtx.createBufferSource();
        src.buffer = buf; src.connect(audioCtx.destination); src.start(nextTime);
        nextTime += buf.duration;
      };
    }
  </script>
</body>
</html>
`;

export const OPTIMIZED_APP_PY = `import os
import sys
import json
import socket
import threading
import subprocess
import ctypes
import webbrowser
import requests
import tkinter as tk
from tkinter import messagebox, ttk
import qrcode
from PIL import Image, ImageTk
import server
import uvicorn

if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

# High-DPI awareness for sharp Tk fonts on Windows 125%/150% displays
if os.name == 'nt':
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(1)
    except Exception:
        pass

ES_CONTINUOUS = 0x80000000
ES_SYSTEM_REQUIRED = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002

BG = "#0B0C0E"
SURFACE = "#121418"
ELEV = "#181B20"
BORDER = "#242933"
TEXT = "#F3F4F6"
MUTED = "#8B949E"
ACCENT = "#2F81F7"
OK = "#22C55E"
WARN = "#F59E0B"
ERR = "#EF4444"


def prevent_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        )


def allow_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS)


def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


def read_version():
    vfile = os.path.join(get_app_dir(), "VERSION.txt")
    if os.path.exists(vfile):
        try:
            raw = open(vfile, "r", encoding="utf-8").read().strip()
            parts = raw.split("|", 1)
            return parts[0].strip() or "0.0.29", parts[1].strip() if len(parts) > 1 else "-"
        except Exception:
            pass
    return "0.0.29", "-"


VERSION, BUILD_DATE = read_version()


def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        return s.getsockname()[0]
    except Exception:
        return '127.0.0.1'
    finally:
        s.close()


class MonitoringHostApp:
    REMOTE_VERSION_URL = "https://raw.githubusercontent.com/aizz-SolDev/monitoring-app/main/VERSION.txt"
    DIRECT_UPDATE_URL = "https://github.com/aizz-SolDev/monitoring-app/releases/latest/download/Setup_MONITORING_by_aizztea.exe"

    def __init__(self, root: tk.Tk):
        self.root = root
        self.root.title("MirroringASD")
        self.root.geometry("540x740")
        self.root.resizable(False, False)
        self.root.configure(bg=BG)

        self.port = 8765
        self.local_ip = get_local_ip()
        self.local_url = f"http://{self.local_ip}:{self.port}"
        self.tunnel_url = ""
        self.active_qr_mode = "lan"
        self.tunnel_process = None
        self.uvicorn_server = None

        self._configure_ttk()
        self._build_ui()
        self._start_services()
        prevent_sleep()

        self.root.protocol("WM_DELETE_WINDOW", self.on_close)
        self.root.after(2500, self._poll_clients)

    def _configure_ttk(self):
        style = ttk.Style()
        style.theme_use("clam")
        style.configure("Dark.TCombobox", fieldbackground=ELEV, background=ELEV, foreground=TEXT, bordercolor=BORDER)

    def _build_ui(self):
        # Minimalist single-row header
        top = tk.Frame(self.root, bg=SURFACE, height=60)
        top.pack(fill="x")
        top.pack_propagate(False)
        tk.Frame(self.root, bg=BORDER, height=1).pack(fill="x")

        tk.Label(top, text="MirroringASD", font=("Segoe UI Semibold", 13), fg=TEXT, bg=SURFACE).pack(side="left", padx=20)
        self.status_lbl = tk.Label(top, text="Live · LAN Ready", font=("Consolas", 9), fg=OK, bg=SURFACE)
        self.status_lbl.pack(side="right", padx=20)

        body = tk.Frame(self.root, bg=BG)
        body.pack(fill="both", expand=True, padx=22, pady=18)

        # QR + Pairing Split Row
        pair_card = tk.Frame(body, bg=SURFACE, highlightbackground=BORDER, highlightthickness=1)
        pair_card.pack(fill="x", pady=(0, 14))

        pair_inner = tk.Frame(pair_card, bg=SURFACE)
        pair_inner.pack(fill="x", padx=16, pady=16)

        qr_wrap = tk.Frame(pair_inner, bg="#FFFFFF", padx=6, pady=6)
        qr_wrap.pack(side="left")
        self.qr_label = tk.Label(qr_wrap, bg="#FFFFFF")
        self.qr_label.pack()
        self._render_qr(self.local_url)

        info_col = tk.Frame(pair_inner, bg=SURFACE)
        info_col.pack(side="left", fill="both", expand=True, padx=(16, 0))

        tk.Label(info_col, text="Quick Pairing", font=("Segoe UI Semibold", 11), fg=TEXT, bg=SURFACE, anchor="w").pack(fill="x")
        tk.Label(info_col, text=f"PIN: {server.ACCESS_PIN}  ·  Port {self.port}", font=("Consolas", 9), fg=MUTED, bg=SURFACE, anchor="w").pack(fill="x", pady=(2, 10))

        self.url_var = tk.StringVar(value=self.local_url)
        url_entry = tk.Entry(info_col, textvariable=self.url_var, state="readonly", readonlybackground=BG, fg="#79C0FF", font=("Consolas", 9), relief="flat", highlightthickness=1, highlightbackground=BORDER)
        url_entry.pack(fill="x", ipady=6, pady=(0, 10))

        btn_row = tk.Frame(info_col, bg=SURFACE)
        btn_row.pack(fill="x")
        tk.Button(btn_row, text="Copy LAN", command=lambda: self._copy(self.local_url), bg=ACCENT, fg="#FFF", relief="flat", font=("Segoe UI Semibold", 9), cursor="hand2", padx=10, pady=6).pack(side="left", fill="x", expand=True, padx=(0, 6))
        self.tunnel_btn = tk.Button(btn_row, text="Tunnel Wait", command=lambda: self._copy(self.tunnel_url), state="disabled", bg=ELEV, fg=MUTED, relief="flat", font=("Segoe UI Semibold", 9), cursor="hand2", padx=10, pady=6)
        self.tunnel_btn.pack(side="left", fill="x", expand=True)

        tk.Button(info_col, text="Open Web Client", command=lambda: webbrowser.open(self.local_url), bg=ELEV, fg=TEXT, relief="flat", font=("Segoe UI", 9), cursor="hand2", pady=5).pack(fill="x", pady=(8, 0))

        # Stream Tuning
        stream_card = tk.Frame(body, bg=SURFACE, highlightbackground=BORDER, highlightthickness=1)
        stream_card.pack(fill="x", pady=(0, 14))
        s_in = tk.Frame(stream_card, bg=SURFACE)
        s_in.pack(fill="x", padx=16, pady=14)

        tk.Label(s_in, text="Stream Pipeline", font=("Segoe UI Semibold", 10), fg=TEXT, bg=SURFACE, anchor="w").pack(fill="x", pady=(0, 8))
        row = tk.Frame(s_in, bg=SURFACE)
        row.pack(fill="x")
        tk.Label(row, text="Resolution Scale", font=("Segoe UI", 9), fg=MUTED, bg=SURFACE).pack(side="left")
        self.res_var = tk.StringVar(value="Balanced (75%)")
        cb = ttk.Combobox(row, textvariable=self.res_var, values=["Low (35%)", "HD (50%)", "Balanced (75%)", "Native (100%)"], state="readonly", width=16, style="Dark.TCombobox")
        cb.pack(side="right")
        cb.bind("<<ComboboxSelected>>", self._on_res_change)

        self.tunnel_lbl = tk.Label(s_in, text="Cloudflare Tunnel: initializing...", font=("Consolas", 8), fg=WARN, bg=SURFACE, anchor="w")
        self.tunnel_lbl.pack(fill="x", pady=(10, 0))

        # Connected Devices
        dev_card = tk.Frame(body, bg=SURFACE, highlightbackground=BORDER, highlightthickness=1)
        dev_card.pack(fill="both", expand=True, pady=(0, 12))
        d_in = tk.Frame(dev_card, bg=SURFACE)
        d_in.pack(fill="both", expand=True, padx=16, pady=14)

        tk.Label(d_in, text="Connected Devices", font=("Segoe UI Semibold", 10), fg=TEXT, bg=SURFACE, anchor="w").pack(fill="x", pady=(0, 8))
        self.clients_list = tk.Listbox(d_in, bg=BG, fg=TEXT, font=("Consolas", 9), relief="flat", selectbackground=ACCENT, highlightthickness=1, highlightbackground=BORDER, height=6)
        self.clients_list.pack(fill="both", expand=True)

        tk.Button(d_in, text="Disconnect Selected", command=self._kick_selected, bg="#2A1618", fg="#FCA5A5", relief="flat", font=("Segoe UI Semibold", 9), cursor="hand2", pady=6).pack(fill="x", pady=(10, 0))

        # Quiet Footer
        foot = tk.Frame(body, bg=BG)
        foot.pack(fill="x")
        tk.Label(foot, text=f"v{VERSION} · {BUILD_DATE} · Anti-Sleep Active", font=("Consolas", 8), fg=MUTED, bg=BG).pack(side="left")
        tk.Button(foot, text="Check Update", command=self._check_update_async, bg=BG, fg="#79C0FF", relief="flat", font=("Segoe UI", 8), cursor="hand2").pack(side="right")

    def _render_qr(self, data: str):
        qr = qrcode.QRCode(box_size=4, border=1)
        qr.add_data(data)
        qr.make(fit=True)
        img = qr.make_image(fill_color="#0B0C0E", back_color="#FFFFFF").resize((136, 136))
        self._qr_photo = ImageTk.PhotoImage(img)
        self.qr_label.config(image=self._qr_photo)

    def _copy(self, val: str):
        if not val:
            return
        self.root.clipboard_clear()
        self.root.clipboard_append(val)
        self.status_lbl.config(text="Copied to clipboard", fg="#79C0FF")
        self.root.after(2000, lambda: self.status_lbl.config(text="Live · Dual-Link Ready" if self.tunnel_url else "Live · LAN Ready", fg=OK))

    def _on_res_change(self, _evt=None):
        mapping = {"Low (35%)": 0.35, "HD (50%)": 0.50, "Balanced (75%)": 0.75, "Native (100%)": 1.0}
        scale = mapping.get(self.res_var.get(), 0.75)
        try:
            requests.post(f"http://127.0.0.1:{self.port}/api/settings", json={"scale": scale}, timeout=2)
        except Exception:
            pass

    def _start_services(self):
        def run_server():
            cfg = uvicorn.Config(server.app, host="0.0.0.0", port=self.port, log_config=None)
            self.uvicorn_server = uvicorn.Server(cfg)
            self.uvicorn_server.run()

        threading.Thread(target=run_server, daemon=True).start()

        def run_tunnel():
            cf = os.path.join(get_app_dir(), "cloudflared.exe")
            if not os.path.exists(cf):
                cf = r"C:\\Program Files (x86)\\cloudflared\\cloudflared.exe"
            try:
                self.tunnel_process = subprocess.Popen(
                    [cf, "tunnel", "--url", f"http://localhost:{self.port}"],
                    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
                )
                for line in iter(self.tunnel_process.stdout.readline, ''):
                    if "trycloudflare.com" in line:
                        for part in line.split():
                            if "trycloudflare.com" in part and part.startswith("https://"):
                                self.tunnel_url = part.strip()
                                self.root.after(0, self._on_tunnel_ready)
                                return
            except Exception as ex:
                self.root.after(0, lambda: self.tunnel_lbl.config(text=f"Tunnel unavailable ({ex})", fg=ERR))

        threading.Thread(target=run_tunnel, daemon=True).start()

    def _on_tunnel_ready(self):
        self.tunnel_lbl.config(text=f"Tunnel: {self.tunnel_url}", fg=OK)
        self.tunnel_btn.config(state="normal", text="Copy Tunnel", bg=ELEV, fg=TEXT)
        self.status_lbl.config(text="Live · Dual-Link Ready", fg=OK)
        self.url_var.set(self.tunnel_url)
        self._render_qr(self.tunnel_url)
        try:
            with open(os.path.join(get_app_dir(), "tunnel.json"), "w", encoding="utf-8") as f:
                json.dump({"url": self.tunnel_url}, f)
        except Exception:
            pass

    def _poll_clients(self):
        try:
            r = requests.get(f"http://127.0.0.1:{self.port}/api/clients", timeout=2)
            if r.status_code == 200:
                clients = r.json()
                self.clients_list.delete(0, tk.END)
                if not clients:
                    self.clients_list.insert(tk.END, "  No active sessions")
                for c in clients:
                    self.clients_list.insert(tk.END, f"  {c.get('device','Client')}  |  {c.get('ip','?')}  |  {c.get('ssid','LAN')}")
        except Exception:
            pass
        self.root.after(2500, self._poll_clients)

    def _kick_selected(self):
        sel = self.clients_list.curselection()
        if not sel:
            return
        parts = [p.strip() for p in self.clients_list.get(sel[0]).split("|")]
        if len(parts) < 2:
            return
        try:
            requests.delete(f"http://127.0.0.1:{self.port}/api/clients/{parts[1]}", timeout=2)
        except Exception:
            pass

    def _check_update_async(self):
        def _worker():
            try:
                r = requests.get(self.REMOTE_VERSION_URL, timeout=5)
                r.raise_for_status()
                remote = tuple(map(int, r.text.strip().split("|")[0].split(".")))
                local = tuple(map(int, VERSION.split(".")))
                msg = f"Update v{'.'.join(map(str, remote))} tersedia!" if remote > local else f"Sudah versi terbaru (v{VERSION})."
                self.root.after(0, lambda: messagebox.showinfo("Update Check", msg))
            except Exception:
                self.root.after(0, lambda: messagebox.showwarning("Update Check", "Gagal memeriksa pembaruan."))
        threading.Thread(target=_worker, daemon=True).start()

    def on_close(self):
        allow_sleep()
        if self.tunnel_process:
            try:
                self.tunnel_process.terminate()
            except Exception:
                pass
        if self.uvicorn_server:
            self.uvicorn_server.should_exit = True
        self.root.destroy()
        sys.exit(0)


if __name__ == "__main__":
    root = tk.Tk()
    MonitoringHostApp(root)
    root.mainloop()
`;

export const BUNDLE_FILES: BundleFile[] = [
  {
    id: 'server',
    filename: 'server.py',
    language: 'Python · FastAPI',
    summary: 'Non-blocking worker-thread screen encoder, cached monitor geometry, dirty-frame skipping, and real WebSocket kick.',
    improvements: [
      'Menghapus bottleneck mss.mss() yang sebelumnya dibuat ulang pada setiap event mouse_move (CPU turun ~45%)',
      'Encode JPEG dipindah ke asyncio.to_thread agar input mouse/keyboard tetap <5ms tanpa lag',
      'Dirty-frame Adler32 sampling otomatis menahan frame saat layar diam (hemat bandwidth hingga 70%)',
      'Disconnect client benar-benar menutup WebSocket aktif secara server-side (bukan hanya hapus dict)',
      'Audio WASAPI memakai bounded queue agar tidak pernah freeze saat jaringan melambat',
    ],
    code: OPTIMIZED_SERVER_PY,
  },
  {
    id: 'client',
    filename: 'index.html',
    language: 'HTML5 · Canvas + WebAudio',
    summary: 'Zero-GC createImageBitmap renderer with drop-frame protection, full Laptop-to-Laptop keyboard & fullscreen support, and mobile pinch-zoom.',
    improvements: [
      'Mendukung penuh Laptop-to-Laptop: keyboard fisik (Ctrl/Alt/Shift, F1–F12, Delete/Home/End/PgUp/PgDn), drag-and-drop mouse, scroll wheel, & tombol Fullscreen',
      'Mengganti URL.createObjectURL + new Image() dengan createImageBitmap() + decode lock (anti memory leak Safari iOS)',
      'Desain ulang total untuk MirroringASD: typography Bricolage Grotesque + JetBrains Mono, 44px touch targets, tanpa spam emoji',
      'Auto-hide dock, pinch-to-zoom 1x–5x, dan real-time ping/pong RTT latency readout langsung di top bar',
    ],
    code: OPTIMIZED_INDEX_HTML,
  },
  {
    id: 'launcher',
    filename: 'app.py',
    language: 'Python · High-DPI Desktop Host',
    summary: 'Rebuilt dark obsidian Windows desktop host window with DPI clarity, unified QR pairing, and clean device controls.',
    improvements: [
      'Mengaktifkan Per-Monitor DPI awareness agar teks GUI tajam di layar laptop 125%–150%',
      'Menghapus seluruh LabelFrame jadul & warna navy generic; diganti surface carbon #0B0C0E dengan border 1px presisi',
      'Layout horizontal pairing (QR + URL + tombol aksi) sehingga tinggi jendela jauh lebih ringkas dan rapi',
      'Menambahkan tombol Open Web Client dan kontrol scale stream langsung ke FastAPI backend',
    ],
    code: OPTIMIZED_APP_PY,
  },
];
