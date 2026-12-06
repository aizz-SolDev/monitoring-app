import os
import sys

# PyInstaller --noconsole sets sys.stdout and sys.stderr to None
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')
import io
import time
import json
import socket
import asyncio
import ctypes
from typing import Set

import mss
from PIL import Image
import pyautogui
from pynput.keyboard import Controller as KeyboardController, Key
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse

# --------------------------------------------------------------------------- #
# Helper direktori aplikasi (kompatibel script biasa dan PyInstaller .exe)
# --------------------------------------------------------------------------- #
def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------- #
# DPI Awareness – Wajib diaktifkan agar Windows tidak memotong (crop) layar
# saat display scaling diatur ke 125%, 150%, dsb.
# --------------------------------------------------------------------------- #
def init_dpi_awareness():
    if os.name == 'nt':
        try:
            # Per-Monitor v2 (Windows 10 1607+)
            ctypes.windll.user32.SetProcessDpiAwarenessContext(-4)
        except Exception:
            try:
                # Per-Monitor (Windows 8.1+)
                ctypes.windll.shcore.SetProcessDpiAwareness(2)
            except Exception:
                try:
                    # System DPI Aware (Windows Vista+)
                    ctypes.windll.user32.SetProcessDPIAware()
                except Exception:
                    pass

init_dpi_awareness()

# PyAutoGUI config
pyautogui.FAILSAFE = False
pyautogui.PAUSE = 0.001

keyboard_ctrl = KeyboardController()
ACCESS_PIN = "1234"
PORT = 8765

app = FastAPI()

def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        IP = s.getsockname()[0]
    except Exception:
        IP = '127.0.0.1'
    finally:
        s.close()
    return IP


# --------------------------------------------------------------------------- #
# Client tracking
# --------------------------------------------------------------------------- #
connected_clients: dict = {}


# --------------------------------------------------------------------------- #
# Screen streaming
# --------------------------------------------------------------------------- #
class StreamManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self.running = False
        self.sct = None
        self.fps = 25
        self.quality = 55
        self.scale = 0.75
        self.selected_monitor_idx = 1

    def get_monitors(self):
        with mss.mss() as sct:
            monitors_info = []
            for idx, m in enumerate(sct.monitors):
                if idx == 0:
                    monitors_info.append({"index": 0, "name": "Semua Layar (Gabungan)", "w": m["width"], "h": m["height"]})
                else:
                    monitors_info.append({"index": idx, "name": f"Layar {idx}", "w": m["width"], "h": m["height"]})
            return monitors_info

    async def start(self):
        self.running = True
        self.sct = mss.mss()
        while self.running:
            if not self.active_connections:
                await asyncio.sleep(0.1)
                continue

            t_start = time.perf_counter()
            try:
                if self.selected_monitor_idx >= len(self.sct.monitors):
                    self.selected_monitor_idx = 1
                monitor = self.sct.monitors[self.selected_monitor_idx]
                sct_img = self.sct.grab(monitor)
                img = Image.frombytes("RGB", sct_img.size, sct_img.bgra, "raw", "BGRX")

                # Resolusi fisik asli (tanpa crop)
                orig_w = monitor["width"]
                orig_h = monitor["height"]

                # Apply user-selected resolution scale (Low 35%, HD 50%, SD 75%, Full 100%)
                if self.scale != 1.0:
                    target_w = max(1, int(orig_w * self.scale))
                    target_h = max(1, int(orig_h * self.scale))
                    img = img.resize((target_w, target_h), Image.Resampling.BILINEAR)

                buffer = io.BytesIO()
                img.save(buffer, format="JPEG", quality=self.quality, optimize=False)
                frame_bytes = buffer.getvalue()

                dead_sockets = set()
                for ws in self.active_connections:
                    try:
                        await ws.send_bytes(frame_bytes)
                    except Exception:
                        dead_sockets.add(ws)
                for dead in dead_sockets:
                    self.active_connections.discard(dead)

            except Exception:
                pass

            elapsed = time.perf_counter() - t_start
            sleep_time = max(0.005, (1.0 / self.fps) - elapsed)
            await asyncio.sleep(sleep_time)


stream_manager = StreamManager()


# --------------------------------------------------------------------------- #
# Audio capture (WASAPI loopback)
# --------------------------------------------------------------------------- #
AUDIO_SAMPLE_RATE = 44100
AUDIO_CHANNELS = 2
AUDIO_CHUNK = 2048


def _find_loopback_device():
    """Return the index of a WASAPI loopback/stereo-mix input device, or None."""
    try:
        import sounddevice as sd
        for i, d in enumerate(sd.query_devices()):
            name = d.get('name', '').lower()
            if d.get('max_input_channels', 0) > 0:
                if any(k in name for k in ('stereo mix', 'loopback', 'what u hear', 'wave out mix', 'mixagem')):
                    return i
        # Fallback: try default input
        return None
    except Exception:
        return None


@app.on_event("startup")
async def startup_event():
    asyncio.create_task(stream_manager.start())


# --------------------------------------------------------------------------- #
# REST endpoints
# --------------------------------------------------------------------------- #
@app.get("/api/monitors")
def get_monitors_list():
    return stream_manager.get_monitors()


@app.get("/api/clients")
def get_clients():
    return [
        {"ip": info["ip"], "ssid": info.get("ssid", "Unknown"), "device": info.get("device", "Unknown")}
        for info in connected_clients.values()
    ]


@app.delete("/api/clients/{ip}")
def delete_client(ip: str):
    if ip in connected_clients:
        del connected_clients[ip]
        return JSONResponse(content={"status": "removed", "ip": ip})
    return JSONResponse(content={"status": "not_found", "ip": ip}, status_code=404)


@app.post("/api/settings")
def update_settings(payload: dict):
    """Update stream quality settings from GUI."""
    if "scale" in payload:
        stream_manager.scale = max(0.25, min(1.0, float(payload["scale"])))
    if "fps" in payload:
        stream_manager.fps = max(5, min(60, int(payload["fps"])))
    if "quality" in payload:
        stream_manager.quality = max(20, min(95, int(payload["quality"])))
    return {"status": "ok", "scale": stream_manager.scale, "fps": stream_manager.fps, "quality": stream_manager.quality}


@app.post("/api/pin")
def update_pin(payload: dict):
    global ACCESS_PIN
    new_pin = str(payload.get("pin", "")).strip()
    if len(new_pin) >= 4:
        ACCESS_PIN = new_pin
        return {"status": "ok", "pin": ACCESS_PIN}
    return JSONResponse(content={"status": "error", "message": "PIN minimal 4 karakter"}, status_code=400)


@app.get("/api/host-info")
def get_host_info():
    base_dir = get_app_dir()
    tunnel = None
    try:
        with open(os.path.join(base_dir, "tunnel.json"), "r", encoding="utf-8") as f:
            tunnel = json.load(f).get("url")
    except Exception:
        pass

    ver, build_date = "0.0.30", "-"
    try:
        with open(os.path.join(base_dir, "VERSION.txt"), "r", encoding="utf-8") as f:
            parts = f.read().strip().split("|", 1)
            ver = parts[0].strip() or ver
            if len(parts) > 1:
                build_date = parts[1].strip()
    except Exception:
        pass

    preset = "sd"
    if stream_manager.scale <= 0.4:
        preset = "low"
    elif stream_manager.scale <= 0.6:
        preset = "hd"
    elif stream_manager.scale >= 0.95:
        preset = "full"

    return {
        "hostName": socket.gethostname(),
        "localIp": get_local_ip(),
        "port": PORT,
        "tunnelUrl": tunnel or "",
        "pin": ACCESS_PIN,
        "version": ver,
        "buildDate": build_date,
        "settings": {
            "preset": preset,
            "scale": stream_manager.scale,
            "fps": stream_manager.fps,
            "quality": stream_manager.quality,
        },
        "clients": [
            {
                "id": info["ip"],
                "ip": info["ip"],
                "ssid": info.get("ssid", "Unknown"),
                "device": info.get("device", "Unknown"),
                "route": "Cloudflare Tunnel" if str(info["ip"]).startswith("127.") else "WiFi LAN",
                "active": True,
            }
            for info in connected_clients.values()
        ],
    }


@app.get("/api/check-update")
def api_check_update():
    import requests
    base_dir = get_app_dir()
    local_ver = "0.0.30"
    try:
        with open(os.path.join(base_dir, "VERSION.txt"), "r", encoding="utf-8") as f:
            local_ver = f.read().strip().split("|")[0].strip()
    except Exception:
        pass
    try:
        r = requests.get("https://raw.githubusercontent.com/aizz-SolDev/monitoring-app/main/VERSION.txt", timeout=5)
        r.raise_for_status()
        remote_ver = r.text.strip().split("|")[0].strip()
        remote_t = tuple(map(int, remote_ver.split(".")))
        local_t = tuple(map(int, local_ver.split(".")))
        return {"hasUpdate": remote_t > local_t, "remoteVersion": remote_ver, "localVersion": local_ver}
    except Exception as e:
        return {"hasUpdate": False, "remoteVersion": local_ver, "localVersion": local_ver, "error": str(e)}


@app.post("/api/trigger-update")
def api_trigger_update():
    import tempfile, subprocess, threading, requests
    url = "https://github.com/aizz-SolDev/monitoring-app/releases/latest/download/Setup_MONITORING_by_aizztea.exe"
    def _do():
        try:
            tmp_exe = os.path.join(tempfile.gettempdir(), "Setup_MONITORING_by_aizztea.exe")
            with requests.get(url, stream=True, timeout=60) as resp:
                resp.raise_for_status()
                with open(tmp_exe, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=65536):
                        if chunk:
                            f.write(chunk)
            subprocess.Popen([tmp_exe, "--auto-update", get_app_dir()])
            time.sleep(0.5)
            os._exit(0)
        except Exception:
            pass
    threading.Thread(target=_do, daemon=True).start()
    return {"status": "updating"}


@app.get("/bg_next.jpg")
def get_cat_bg():
    base_dir = get_app_dir()
    p = os.path.join(base_dir, "bg_next.jpg")
    if not os.path.exists(p):
        p = os.path.join(getattr(sys, '_MEIPASS', base_dir), "bg_next.jpg")
    if os.path.exists(p):
        return FileResponse(p, media_type="image/jpeg")
    return JSONResponse(content={"error": "not found"}, status_code=404)


@app.get("/api/endpoints")
def get_endpoints():
    local = f"http://{get_local_ip()}:{PORT}"
    tunnel = None
    try:
        base_dir = get_app_dir()
        with open(os.path.join(base_dir, "tunnel.json"), "r", encoding="utf-8") as f:
            data = json.load(f)
            tunnel = data.get("url")
    except Exception:
        pass
    return {"local": local, "tunnel": tunnel}


@app.get("/")
def get_index():
    base_dir = get_app_dir()
    html_path = os.path.join(base_dir, "index.html")
    if not os.path.exists(html_path):
        # Fallback jika ada di _MEIPASS
        html_path = os.path.join(getattr(sys, '_MEIPASS', base_dir), "index.html")
    with open(html_path, "r", encoding="utf-8") as f:
        return HTMLResponse(content=f.read())


# --------------------------------------------------------------------------- #
# WebSocket – stream
# --------------------------------------------------------------------------- #
@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    await websocket.accept()
    client_ip = websocket.client.host
    if client_ip not in connected_clients:
        connected_clients[client_ip] = {"ip": client_ip, "ssid": "Unknown", "device": "Unknown"}
    stream_manager.active_connections.add(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        stream_manager.active_connections.discard(websocket)
    except Exception:
        stream_manager.active_connections.discard(websocket)


# --------------------------------------------------------------------------- #
# WebSocket – control
# --------------------------------------------------------------------------- #
@app.websocket("/ws/control")
async def websocket_control(websocket: WebSocket):
    await websocket.accept()
    client_ip = websocket.client.host
    if client_ip not in connected_clients:
        connected_clients[client_ip] = {"ip": client_ip, "ssid": "Unknown", "device": "Unknown"}
    authenticated = False if ACCESS_PIN else True

    try:
        while True:
            message = await websocket.receive_text()
            data = json.loads(message)
            cmd = data.get("type")

            if not authenticated:
                if cmd == "auth" and data.get("pin") == ACCESS_PIN:
                    authenticated = True
                    await websocket.send_text(json.dumps({"status": "auth_ok"}))
                else:
                    await websocket.send_text(json.dumps({"status": "auth_fail"}))
                continue

            # ----- Info update -----
            if cmd == "set_ssid":
                connected_clients[client_ip]["ssid"] = data.get("ssid", "Unknown")
                await websocket.send_text(json.dumps({"status": "ssid_updated"}))
                continue

            if cmd == "set_device":
                connected_clients[client_ip]["device"] = data.get("device", "Unknown")
                await websocket.send_text(json.dumps({"status": "device_updated"}))
                continue

            # ----- Resolution / stream settings -----
            if cmd == "set_resolution":
                scale_map = {
                    "hd": 0.50,
                    "sd": 0.75,
                    "full": 1.0,
                    "low": 0.35,
                }
                key = data.get("preset", "sd").lower()
                if key in scale_map:
                    stream_manager.scale = scale_map[key]
                elif "scale" in data:
                    stream_manager.scale = max(0.25, min(1.0, float(data["scale"])))
                await websocket.send_text(json.dumps({
                    "status": "resolution_updated",
                    "scale": stream_manager.scale
                }))
                continue

            # ----- Monitor selection -----
            if cmd == "select_monitor":
                idx = int(data.get("index", 1))
                with mss.mss() as sct:
                    if idx < len(sct.monitors):
                        stream_manager.selected_monitor_idx = idx
                        await websocket.send_text(json.dumps({"status": "monitor_changed", "index": idx}))
                continue

            # ----- Mouse / keyboard -----
            with mss.mss() as sct:
                cur_mon_idx = stream_manager.selected_monitor_idx
                if cur_mon_idx >= len(sct.monitors):
                    cur_mon_idx = 1
                mon = sct.monitors[cur_mon_idx]
                mon_left = mon["left"]
                mon_top = mon["top"]
                mon_w = mon["width"]
                mon_h = mon["height"]

            if cmd == "mouse_move":
                norm_x = max(0.0, min(1.0, float(data.get("x", 0))))
                norm_y = max(0.0, min(1.0, float(data.get("y", 0))))
                px = int(mon_left + (norm_x * mon_w))
                py = int(mon_top  + (norm_y * mon_h))
                try:
                    ctypes.windll.user32.SetCursorPos(px, py)
                except Exception:
                    pyautogui.moveTo(px, py)

            elif cmd == "mouse_click":
                button = data.get("button", "left")
                pyautogui.click(button=button)

            elif cmd == "mouse_down":
                button = data.get("button", "left")
                pyautogui.mouseDown(button=button)

            elif cmd == "mouse_up":
                button = data.get("button", "left")
                pyautogui.mouseUp(button=button)

            elif cmd == "mouse_scroll":
                delta = data.get("delta", 0)
                pyautogui.scroll(int(delta))

            elif cmd == "key_press":
                handle_key(data.get("key", ""))

            elif cmd == "key_combo":
                mods = data.get("mods", [])
                key  = data.get("key", "")
                if mods and key:
                    try:
                        pyautogui.hotkey(*mods, key)
                    except Exception:
                        pass

            elif cmd == "type_text":
                text = data.get("text", "")
                if text:
                    try:
                        keyboard_ctrl.type(text)
                    except Exception:
                        pyautogui.write(text)

    except WebSocketDisconnect:
        pass
    except Exception:
        pass


# --------------------------------------------------------------------------- #
# WebSocket – audio (WASAPI loopback)
# --------------------------------------------------------------------------- #
@app.websocket("/ws/audio")
async def websocket_audio(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_event_loop()

    try:
        import sounddevice as sd
        import numpy as np

        loopback_idx = _find_loopback_device()

        # Send a header so the browser knows the sample rate and channels
        header = json.dumps({
            "type": "audio_init",
            "sample_rate": AUDIO_SAMPLE_RATE,
            "channels": AUDIO_CHANNELS
        })
        await websocket.send_text(header)

        stream_active = True

        def audio_callback(indata, frames, time_info, status):
            if not stream_active:
                return
            # Convert to 16-bit PCM little-endian bytes
            pcm = (np.clip(indata, -1.0, 1.0) * 32767).astype(np.int16)
            asyncio.run_coroutine_threadsafe(
                websocket.send_bytes(pcm.tobytes()), loop
            )

        with sd.InputStream(
            device=loopback_idx,
            channels=AUDIO_CHANNELS,
            samplerate=AUDIO_SAMPLE_RATE,
            blocksize=AUDIO_CHUNK,
            dtype='float32',
            callback=audio_callback,
        ):
            while True:
                try:
                    msg = await asyncio.wait_for(websocket.receive_text(), timeout=30)
                    if msg == "stop":
                        break
                except asyncio.TimeoutError:
                    pass

        stream_active = False

    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_text(json.dumps({"type": "audio_error", "message": str(e)}))
        except Exception:
            pass


# --------------------------------------------------------------------------- #
# Key handler
# --------------------------------------------------------------------------- #
def handle_key(key_name: str):
    special_keys = {
        "enter": Key.enter,
        "backspace": Key.backspace,
        "tab": Key.tab,
        "esc": Key.esc,
        "space": Key.space,
        "up": Key.up,
        "down": Key.down,
        "left": Key.left,
        "right": Key.right,
        "cmd": Key.cmd,
        "win": Key.cmd,
    }
    if key_name in special_keys:
        k = special_keys[key_name]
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


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #
if __name__ == "__main__":
    local_ip = get_local_ip()
    print("\n" + "="*50)
    print(" [OK] iOS Web Remote Desktop Server")
    print(f" Akses Lokal: http://{local_ip}:{PORT}")
    print(f" Default PIN: {ACCESS_PIN}")
    print("="*50)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")
