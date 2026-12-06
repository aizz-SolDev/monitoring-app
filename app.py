import os
import sys

# PyInstaller --noconsole sets sys.stdout and sys.stderr to None
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')
import json
import socket
import threading
import subprocess
import ctypes
import requests
import tkinter as tk
from tkinter import messagebox, ttk
from datetime import datetime
import qrcode
from PIL import Image, ImageTk, ImageOps
import server
import uvicorn

# --------------------------------------------------------------------------- #
# Cegah sleep / screen-off selama app berjalan (Windows only)
# --------------------------------------------------------------------------- #
ES_CONTINUOUS        = 0x80000000
ES_SYSTEM_REQUIRED   = 0x00000001
ES_DISPLAY_REQUIRED  = 0x00000002

def prevent_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        )

def allow_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS)

# --------------------------------------------------------------------------- #
# Helper direktori aplikasi (kompatibel script biasa dan PyInstaller .exe)
# --------------------------------------------------------------------------- #
def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------- #
# Baca version + timestamp (read-only saat runtime, di-update saat build)
# --------------------------------------------------------------------------- #
VERSION_FILE = os.path.join(get_app_dir(), "VERSION.txt")

def get_version_info():
    """Baca versi & tanggal build dari VERSION.txt tanpa mengubahnya saat dibuka."""
    if os.path.exists(VERSION_FILE):
        try:
            with open(VERSION_FILE, "r", encoding="utf-8") as f:
                raw = f.read().strip()
            parts = raw.split("|", 1)
            ver_str = parts[0].strip() or "0.0.1"
            time_str = parts[1].strip() if len(parts) > 1 else "-"
            return ver_str, time_str
        except Exception:
            pass
    return "0.0.1", "-"

VERSION, UPDATE_TIME = get_version_info()

# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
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

ACCESS_PIN = "1234"

# Resolution presets (label -> scale value sent to server)
RESOLUTION_PRESETS = {
    "HD (50%)": 0.50,
    "SD (75%)": 0.75,
    "Full (100%)": 1.0,
}

# --------------------------------------------------------------------------- #
# GUI
# --------------------------------------------------------------------------- #
class MonitoringAppGUI:
    def __init__(self, root):
        self.root = root
        self.root.title("MONITORING by aizztea")
        self.root.geometry("480x800")
        self.root.resizable(False, False)
        self.root.configure(bg="#0f172a")

        # Set custom icon (kucing 🐱)
        try:
            icon_path = os.path.join(get_app_dir(), "icon.ico")
            if os.path.exists(icon_path):
                self.root.iconbitmap(icon_path)
        except Exception:
            pass

        self.server_process = None
        self.tunnel_process = None
        self.local_ip = get_local_ip()
        self.port = 8765
        self.local_url = f"http://{self.local_ip}:{self.port}"
        self.tunnel_url = ""

        self.setup_ui()
        self.start_backend_services()
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

        # Cegah laptop sleep selama app berjalan
        prevent_sleep()

        # Otomatis pastikan shortcut ada di Desktop komputer ini
        self.ensure_desktop_shortcut()

        # Cek update di background (tidak memblokir UI)
        threading.Thread(target=self._check_update, daemon=True).start()

    def ensure_desktop_shortcut(self):
        """Otomatis buat shortcut di Desktop komputer siapa pun jika belum ada."""
        if os.name != 'nt':
            return
        try:
            desktop = os.path.join(os.path.expanduser("~"), "Desktop")
            if not os.path.exists(desktop):
                return
            lnk_path = os.path.join(desktop, "Run MONITORING by aizztea.lnk")
            if os.path.exists(lnk_path):
                return
            base_dir = os.path.dirname(os.path.abspath(__file__))
            bat_path = os.path.join(base_dir, "Run MONITORING by aizztea.bat")
            icon_path = os.path.join(base_dir, "icon.ico")
            ps_script = (
                f'$sh = New-Object -ComObject WScript.Shell; '
                f'$s = $sh.CreateShortcut(\'{lnk_path}\'); '
                f'$s.TargetPath = \'{bat_path}\'; '
                f'$s.WorkingDirectory = \'{base_dir}\'; '
                f'$s.IconLocation = \'{icon_path},0\'; '
                f'$s.Description = \'MONITORING by aizztea - Remote Desktop\'; '
                f'$s.Save()'
            )
            subprocess.Popen(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script],
                creationflags=subprocess.CREATE_NO_WINDOW
            )
        except Exception:
            pass

    # ----------------------------------------------------------------------- #
    # UI setup
    # ----------------------------------------------------------------------- #
    def setup_ui(self):
        # Canvas background (foto kucing bg_next.jpg dengan overlay gelap)
        bg_canvas = tk.Canvas(self.root, width=480, height=800, highlightthickness=0, bd=0, bg="#0f172a")
        bg_canvas.pack(fill="both", expand=True)

        bg_path = os.path.join(get_app_dir(), "bg_next.jpg")
        if not os.path.exists(bg_path) and getattr(sys, '_MEIPASS', None):
            bg_path = os.path.join(sys._MEIPASS, "bg_next.jpg")
        if os.path.exists(bg_path):
            try:
                raw_bg = Image.open(bg_path).convert("RGBA")
                fitted = ImageOps.fit(raw_bg, (480, 800), Image.Resampling.LANCZOS)
                overlay = Image.new("RGBA", (480, 800), (15, 23, 42, 130))
                blended = Image.alpha_composite(fitted, overlay).convert("RGB")
                self.bg_photo = ImageTk.PhotoImage(blended)
                bg_canvas.create_image(0, 0, anchor="nw", image=self.bg_photo)
            except Exception:
                pass

        # Header
        header = tk.Frame(bg_canvas, bg="#1e293b", height=75)
        header.pack(fill="x")

        tk.Label(
            header,
            text="📱 MONITORING by aizztea",
            font=("Segoe UI", 16, "bold"),
            fg="#f8fafc", bg="#1e293b"
        ).pack(pady=(12, 2))

        tk.Label(
            header,
            text="Remote Control & Monitor iPhone 13 / Android",
            font=("Segoe UI", 9),
            fg="#38bdf8", bg="#1e293b"
        ).pack(pady=(0, 10))

        # Status dot
        status_box = tk.Frame(bg_canvas, bg="#1e293b", bd=1, relief="solid")
        status_box.pack(fill="x", padx=24, pady=(12, 10))
        self.status_dot = tk.Label(
            status_box,
            text="● SERVER LIVE & DUAL-LINK AKTIF",
            font=("Segoe UI", 10, "bold"),
            fg="#22c55e", bg="#1e293b"
        )
        self.status_dot.pack(pady=8)

        # QR Code
        qr_container = tk.Frame(bg_canvas, bg="#ffffff", bd=3, relief="solid")
        qr_container.pack(pady=4)
        self.qr_label = tk.Label(qr_container, bg="#ffffff")
        self.qr_label.pack(padx=8, pady=8)
        self.render_qr(self.local_url)

        # URL Entry
        url_frame = tk.Frame(bg_canvas, bg="#0f172a")
        url_frame.pack(fill="x", padx=24, pady=(10, 4))
        self.url_entry = tk.Entry(
            url_frame, font=("Segoe UI", 10), justify="center",
            bg="#1e293b", fg="#38bdf8", relief="flat"
        )
        self.url_entry.insert(0, self.local_url)
        self.url_entry.config(state="readonly")
        self.url_entry.pack(fill="x", ipady=6)

        btn_row = tk.Frame(url_frame, bg="#0f172a")
        btn_row.pack(fill="x", pady=(8, 0))

        tk.Button(
            btn_row, text="📋 Salin Link WiFi",
            font=("Segoe UI", 9, "bold"), bg="#2563eb", fg="#ffffff",
            activebackground="#1d4ed8", relief="flat", cursor="hand2",
            command=self.copy_local_url
        ).pack(side="left", fill="x", expand=True, padx=(0, 4), ipady=5)

        self.copy_tunnel_btn = tk.Button(
            btn_row, text="🌐 Salin Link Luar",
            font=("Segoe UI", 9, "bold"), bg="#7c3aed", fg="#ffffff",
            activebackground="#6d28d9", relief="flat", cursor="hand2",
            command=self.copy_tunnel_url, state="disabled"
        )
        self.copy_tunnel_btn.pack(side="right", fill="x", expand=True, padx=(4, 0), ipady=5)

        # PIN
        tk.Label(
            bg_canvas,
            text=f"🔑 PIN Keamanan: {ACCESS_PIN} (Auto-login di HP)",
            font=("Segoe UI", 10, "bold"), fg="#facc15", bg="#0f172a", padx=10, pady=2
        ).pack(pady=6)

        # Jalur akses
        dual_box = tk.LabelFrame(
            bg_canvas, text=" Jalur Akses Remote ",
            font=("Segoe UI", 9, "bold"), fg="#94a3b8", bg="#0f172a", padx=10, pady=8
        )
        dual_box.pack(fill="x", padx=24, pady=4)

        self.local_status_lbl = tk.Label(
            dual_box, text=f"• Jalur WiFi Kantor/Kos: {self.local_url}",
            font=("Segoe UI", 8), fg="#22c55e", bg="#0f172a", anchor="w"
        )
        self.local_status_lbl.pack(fill="x")

        self.tunnel_status_lbl = tk.Label(
            dual_box, text="• Jalur Luar Kantor: Menyiapkan Cloudflare Tunnel...",
            font=("Segoe UI", 8), fg="#eab308", bg="#0f172a", anchor="w"
        )
        self.tunnel_status_lbl.pack(fill="x")

        # ------------------------------------------------------------------- #
        # Settings box (resolusi + audio)
        # ------------------------------------------------------------------- #
        settings_box = tk.LabelFrame(
            bg_canvas, text=" ⚙️ Pengaturan Stream ",
            font=("Segoe UI", 9, "bold"), fg="#94a3b8", bg="#0f172a", padx=10, pady=8
        )
        settings_box.pack(fill="x", padx=24, pady=(6, 4))

        # Resolusi
        res_row = tk.Frame(settings_box, bg="#0f172a")
        res_row.pack(fill="x", pady=(2, 4))
        tk.Label(
            res_row, text="Resolusi:", font=("Segoe UI", 9),
            fg="#cbd5e1", bg="#0f172a"
        ).pack(side="left")

        self.res_var = tk.StringVar(value="SD (75%)")
        res_menu = ttk.Combobox(
            res_row, textvariable=self.res_var,
            values=list(RESOLUTION_PRESETS.keys()),
            state="readonly", width=14, font=("Segoe UI", 9)
        )
        res_menu.pack(side="left", padx=(8, 0))
        res_menu.bind("<<ComboboxSelected>>", self.on_resolution_change)

        # Info Audio & Resolusi
        tip_info = tk.Label(
            settings_box,
            text="✨ Resolusi & Audio kini dapat diatur langsung dari browser HP Anda.",
            font=("Segoe UI", 8),
            fg="#94a3b8",
            bg="#0f172a"
        )
        tip_info.pack(fill="x", pady=(2, 2))

        # ------------------------------------------------------------------- #
        # Versi
        # ------------------------------------------------------------------- #
        tk.Label(
            bg_canvas, text="💡 Scan QR Code di atas dengan Kamera HP untuk langsung mulai remote!",
            font=("Segoe UI", 8), fg="#94a3b8", bg="#0f172a",
            wraplength=420, justify="center", padx=8, pady=1
        ).pack(pady=(4, 2))

        ver_row = tk.Frame(bg_canvas, bg="#0f172a", padx=8, pady=2)
        ver_row.pack(pady=(3, 1))

        self.version_lbl = tk.Label(
            ver_row, text=f"Versi: {VERSION}  |  Update Terakhir: {UPDATE_TIME}",
            font=("Segoe UI", 8, "bold"), fg="#38bdf8", bg="#0f172a"
        )
        self.version_lbl.pack(side="left")

        self.check_update_btn = tk.Button(
            ver_row, text="🔄 Cek Update",
            font=("Segoe UI", 7, "bold"), bg="#1e293b", fg="#38bdf8",
            activebackground="#334155", activeforeground="#fff",
            relief="flat", cursor="hand2", padx=6, pady=1,
            command=self.manual_check_update
        )
        self.check_update_btn.pack(side="left", padx=(8, 0))

        # Indikator mode awake (cegah sleep)
        tk.Label(
            bg_canvas,
            text="☕ Mode Aktif: Laptop tidak akan sleep selama app berjalan",
            font=("Segoe UI", 8),
            fg="#22c55e",
            bg="#0f172a",
            wraplength=420,
            justify="center",
            padx=8, pady=1
        ).pack(pady=(2, 0))

        # ------------------------------------------------------------------- #
        # Perangkat terhubung
        # ------------------------------------------------------------------- #
        clients_box = tk.LabelFrame(
            bg_canvas, text=" 📡 Perangkat Terhubung ",
            font=("Segoe UI", 9, "bold"), fg="#a855f7", bg="#0f172a", padx=6, pady=6
        )
        clients_box.pack(fill="x", padx=24, pady=(8, 12))

        self.clients_listbox = tk.Listbox(
            clients_box, height=4,
            bg="#1e293b", fg="#c4b5fd",
            font=("Segoe UI", 9), relief="flat",
            selectbackground="#7c3aed", selectforeground="#fff"
        )
        self.clients_listbox.pack(fill="x")

        tk.Button(
            clients_box, text="🗑 Disconnect Perangkat Dipilih",
            font=("Segoe UI", 8, "bold"), bg="#dc2626", fg="#fff",
            activebackground="#b91c1c", relief="flat", cursor="hand2",
            command=self.disconnect_selected
        ).pack(fill="x", pady=(4, 0), ipady=4)

        # Start polling
        self.root.after(3000, self.update_clients)

    # ----------------------------------------------------------------------- #
    # Settings handlers
    # ----------------------------------------------------------------------- #
    def on_resolution_change(self, event=None):
        label = self.res_var.get()
        scale = RESOLUTION_PRESETS.get(label, 0.75)
        try:
            requests.post(
                f'http://{self.local_ip}:{self.port}/api/settings',
                json={"scale": scale}, timeout=3
            )
        except Exception:
            pass

    def on_audio_toggle(self):
        enabled = self.audio_var.get()
        messagebox.showinfo(
            "Suara",
            "Audio tidak tersedia melalui browser standar.\n"
            "Gunakan aplikasi native untuk streaming audio." if enabled else
            "Audio dinonaktifkan."
        )
        # Reset karena fitur belum tersedia
        self.audio_var.set(False)

    # ----------------------------------------------------------------------- #
    # Client list
    # ----------------------------------------------------------------------- #
    def update_clients(self):
        """Fetch connected clients from server and update the listbox."""
        try:
            resp = requests.get(
                f'http://{self.local_ip}:{self.port}/api/clients', timeout=5
            )
            if resp.status_code == 200:
                clients = resp.json()
                self.clients_listbox.delete(0, tk.END)
                if clients:
                    for c in clients:
                        ip = c.get('ip', '?')
                        ssid = c.get('ssid', 'Unknown')
                        device = c.get('device', 'Unknown')
                        self.clients_listbox.insert(
                            tk.END, f"  {device}  |  {ip}  |  {ssid}"
                        )
                else:
                    self.clients_listbox.insert(tk.END, "  — Belum ada perangkat —")
        except Exception:
            pass
        self.root.after(3000, self.update_clients)

    def disconnect_selected(self):
        sel = self.clients_listbox.curselection()
        if not sel:
            messagebox.showinfo("Info", "Pilih perangkat dari daftar terlebih dahulu.")
            return
        entry = self.clients_listbox.get(sel[0])
        # Format: "  Device  |  IP  |  SSID"
        parts = [p.strip() for p in entry.split("|")]
        if len(parts) < 2:
            return
        ip = parts[1].strip()
        try:
            requests.delete(
                f'http://{self.local_ip}:{self.port}/api/clients/{ip}', timeout=3
            )
            messagebox.showinfo("Disconnect", f"Perangkat {ip} telah di-remove.")
            self.update_clients()
        except Exception as e:
            messagebox.showerror("Error", str(e))

    # ----------------------------------------------------------------------- #
    # QR & URL
    # ----------------------------------------------------------------------- #
    def render_qr(self, data):
        qr = qrcode.QRCode(box_size=4, border=1)
        qr.add_data(data)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        self.qr_img = ImageTk.PhotoImage(img)
        self.qr_label.config(image=self.qr_img)

    def copy_local_url(self):
        self.root.clipboard_clear()
        self.root.clipboard_append(self.local_url)
        messagebox.showinfo("Berhasil", "Link WiFi berhasil disalin ke clipboard!")

    def copy_tunnel_url(self):
        if self.tunnel_url:
            self.root.clipboard_clear()
            self.root.clipboard_append(self.tunnel_url)
            messagebox.showinfo("Berhasil", "Link Luar Kantor (Cloudflare) berhasil disalin!")

    # ----------------------------------------------------------------------- #
    # Port cleanup
    # ----------------------------------------------------------------------- #
    def clean_port(self, port):
        try:
            cmd = (
                f'powershell -Command "Get-NetTCPConnection -LocalPort {port} '
                f'-ErrorAction SilentlyContinue | ForEach-Object '
                f'{{ Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }}"'
            )
            subprocess.run(cmd, shell=True, capture_output=True)
        except Exception:
            pass

    # ----------------------------------------------------------------------- #
    # Backend services
    # ----------------------------------------------------------------------- #
    def start_backend_services(self):
        self.clean_port(self.port)
        base_dir = get_app_dir()
        self.uvicorn_server = None

        # 1. Jalankan FastAPI server backend di background thread (terintegrasi langsung)
        def run_fastapi_server():
            try:
                config = uvicorn.Config(server.app, host="0.0.0.0", port=self.port, log_config=None)
                self.uvicorn_server = uvicorn.Server(config)
                self.uvicorn_server.run()
            except Exception as ex:
                try:
                    with open(os.path.join(base_dir, "server_error.log"), "w", encoding="utf-8") as f:
                        import traceback
                        f.write(traceback.format_exc())
                except Exception:
                    pass

        self.server_thread = threading.Thread(target=run_fastapi_server, daemon=True)
        self.server_thread.start()

        def launch_tunnel():
            try:
                cf_bin = os.path.join(base_dir, "cloudflared.exe")
                if not os.path.exists(cf_bin):
                    cf_bin = r"C:\Program Files (x86)\cloudflared\cloudflared.exe"

                self.tunnel_process = subprocess.Popen(
                    [cf_bin, "tunnel", "--url", f"http://localhost:{self.port}"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
                )

                for line in iter(self.tunnel_process.stdout.readline, ''):
                    if "trycloudflare.com" in line:
                        for part in line.split():
                            if "trycloudflare.com" in part and part.startswith("https://"):
                                self.tunnel_url = part.strip()
                                self.root.after(0, self.on_tunnel_ready)
                                break
                        if self.tunnel_url:
                            break
            except Exception as ex:
                err_str = str(ex)
                self.root.after(
                    0,
                    lambda: self.tunnel_status_lbl.config(
                        text=f"• Jalur Luar: Error ({err_str})", fg="#ef4444"
                    )
                )

        threading.Thread(target=launch_tunnel, daemon=True).start()

    def on_tunnel_ready(self):
        self.tunnel_status_lbl.config(
            text=f"• Jalur Luar Kantor: {self.tunnel_url} (Ready)", fg="#22c55e"
        )
        self.copy_tunnel_btn.config(state="normal")
        try:
            base_dir = get_app_dir()
            with open(os.path.join(base_dir, "tunnel.json"), "w") as f:
                json.dump({"url": self.tunnel_url}, f)
        except Exception:
            pass
        self.render_qr(self.tunnel_url)
        self.url_entry.config(state="normal")
        self.url_entry.delete(0, tk.END)
        self.url_entry.insert(0, self.tunnel_url)
        self.url_entry.config(state="readonly")

    # ----------------------------------------------------------------------- #
    # Check Update & Auto-Update 1-Klik
    # ----------------------------------------------------------------------- #
    REMOTE_VERSION_URL = "https://raw.githubusercontent.com/aizz-SolDev/monitoring-app/main/VERSION.txt"
    DIRECT_UPDATE_URL  = "https://github.com/aizz-SolDev/monitoring-app/releases/latest/download/Setup_MONITORING_by_aizztea.exe"

    def manual_check_update(self):
        self.check_update_btn.config(state="disabled", text="⏳ Mengecek...")
        threading.Thread(target=self._check_update, args=(True,), daemon=True).start()

    def _check_update(self, manual=False):
        try:
            r = requests.get(self.REMOTE_VERSION_URL, timeout=5)
            r.raise_for_status()
            remote = tuple(map(int, r.text.strip().split("|")[0].split(".")))
            local  = tuple(map(int, VERSION.split("|")[0].split(".")))
            if remote > local:
                def _ask():
                    ver_str = ".".join(map(str, remote))
                    if messagebox.askyesno(
                        "🔄 Update Tersedia",
                        f"Versi baru {ver_str} tersedia!\n"
                        f"Versi kamu: {VERSION.split('|')[0].strip()}\n\n"
                        "Update otomatis sekarang?"
                    ):
                        self._start_auto_update()
                self.root.after(0, _ask)
            elif manual:
                self.root.after(0, lambda: messagebox.showinfo(
                    "Cek Update",
                    f"Aplikasi sudah versi terbaru ({VERSION})."
                ))
        except Exception:
            if manual:
                self.root.after(0, lambda: messagebox.showwarning(
                    "Cek Update",
                    "Gagal memeriksa update.\nPastikan internet aktif & file VERSION.txt sudah ada di GitHub."
                ))
        finally:
            if manual:
                self.root.after(0, lambda: self.check_update_btn.config(
                    state="normal", text="🔄 Cek Update"
                ))

    def _start_auto_update(self):
        """Download installer terbaru & jalankan auto-update tanpa ribet."""
        win = tk.Toplevel(self.root)
        win.title("Mengunduh Update...")
        win.geometry("360x130")
        win.resizable(False, False)
        win.configure(bg="#0f172a")
        win.transient(self.root)
        win.grab_set()

        lbl = tk.Label(win, text="⏳ Menghubungkan ke server...", font=("Segoe UI", 9),
                       fg="#e2e8f0", bg="#0f172a")
        lbl.pack(pady=(20, 8))

        bar = ttk.Progressbar(win, length=300, mode="determinate")
        bar.pack(pady=(0, 12))

        def _download():
            import tempfile
            try:
                tmp_exe = os.path.join(tempfile.gettempdir(), "Setup_MONITORING_by_aizztea.exe")
                with requests.get(self.DIRECT_UPDATE_URL, stream=True, timeout=30) as resp:
                    resp.raise_for_status()
                    total = int(resp.headers.get("content-length", 0))
                    downloaded = 0
                    with open(tmp_exe, "wb") as f:
                        for chunk in resp.iter_content(chunk_size=65536):
                            if not chunk:
                                continue
                            f.write(chunk)
                            downloaded += len(chunk)
                            if total > 0:
                                pct = int(downloaded * 100 / total)
                                mb_done = downloaded / (1024 * 1024)
                                mb_tot  = total / (1024 * 1024)
                                self.root.after(0, lambda p=pct, d=mb_done, t=mb_tot: (
                                    bar.config(value=p),
                                    lbl.config(text=f"⬇️ Mengunduh update... {p}% ({d:.1f}/{t:.1f} MB)")
                                ))
                self.root.after(0, lambda: lbl.config(text="🚀 Memasang pembaruan..."))
                subprocess.Popen([tmp_exe, "--auto-update", get_app_dir()])
                self.root.after(300, self.on_close)
            except Exception as ex:
                err_msg = str(ex)
                self.root.after(0, lambda: (
                    win.destroy(),
                    messagebox.showerror("Gagal Update", f"Gagal mengunduh update:\n{err_msg}")
                ))

        threading.Thread(target=_download, daemon=True).start()

    def on_close(self):        # Kembalikan pengaturan sleep normal
        allow_sleep()
        if self.tunnel_process:
            try:
                self.tunnel_process.terminate()
            except Exception:
                pass
        if hasattr(self, 'uvicorn_server') and self.uvicorn_server:
            try:
                self.uvicorn_server.should_exit = True
            except Exception:
                pass
        self.clean_port(self.port)
        self.root.destroy()
        sys.exit(0)


def find_app_browser():
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for p in candidates:
        if os.path.exists(p):
            return p
    return None


def run_aistudio_desktop():
    import time
    port = 8765
    base_dir = get_app_dir()

    # Clean port 8765
    try:
        cmd = (
            f'powershell -Command "Get-NetTCPConnection -LocalPort {port} '
            f'-ErrorAction SilentlyContinue | ForEach-Object '
            f'{{ Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }}"'
        )
        subprocess.run(cmd, shell=True, capture_output=True)
    except Exception:
        pass

    prevent_sleep()

    # Remove stale tunnel.json before launching cloudflared
    tunnel_json_path = os.path.join(base_dir, "tunnel.json")
    if os.path.exists(tunnel_json_path):
        try:
            os.remove(tunnel_json_path)
        except Exception:
            pass

    # Start FastAPI server
    uvicorn_srv = [None]
    def _run_srv():
        try:
            config = uvicorn.Config(server.app, host="0.0.0.0", port=port, log_config=None)
            uvicorn_srv[0] = uvicorn.Server(config)
            uvicorn_srv[0].run()
        except Exception:
            pass
    threading.Thread(target=_run_srv, daemon=True).start()

    # Start Cloudflare Tunnel
    tunnel_proc = [None]
    def _run_tunnel():
        try:
            cf_bin = os.path.join(base_dir, "cloudflared.exe")
            if not os.path.exists(cf_bin):
                cf_bin = r"C:\Program Files (x86)\cloudflared\cloudflared.exe"
            tunnel_proc[0] = subprocess.Popen(
                [cf_bin, "tunnel", "--url", f"http://localhost:{port}"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
            )
            for line in iter(tunnel_proc[0].stdout.readline, ''):
                if "trycloudflare.com" in line:
                    for part in line.split():
                        if "trycloudflare.com" in part and part.startswith("https://"):
                            with open(os.path.join(base_dir, "tunnel.json"), "w", encoding="utf-8") as f:
                                json.dump({"url": part.strip()}, f)
                            break
                    break
        except Exception:
            pass
    threading.Thread(target=_run_tunnel, daemon=True).start()

    # Wait for FastAPI to be ready
    for _ in range(30):
        try:
            r = requests.get(
                f"http://127.0.0.1:{port}/api/host-info",
                headers={"X-Host-Token": server.HOST_SECRET},
                timeout=1,
            )
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.25)

    browser_exe = find_app_browser()
    if browser_exe:
        profile_dir = os.path.join(os.environ.get("LOCALAPPDATA", base_dir), "MONITORING_by_aizztea", "app_profile")
        os.makedirs(profile_dir, exist_ok=True)
        ui_proc = subprocess.Popen([
            browser_exe,
            f"--app=http://127.0.0.1:{port}/?host=1&ht={server.HOST_SECRET}",
            f"--user-data-dir={profile_dir}",
            "--window-size=1280,840",
            "--no-first-run",
            "--no-default-browser-check",
        ])
        ui_proc.wait()
        allow_sleep()
        if tunnel_proc[0]:
            try:
                tunnel_proc[0].terminate()
            except Exception:
                pass
        if uvicorn_srv[0]:
            try:
                uvicorn_srv[0].should_exit = True
            except Exception:
                pass
        sys.exit(0)
    return False


if __name__ == "__main__":
    try:
        if run_aistudio_desktop() is False:
            root = tk.Tk()
            app = MonitoringAppGUI(root)
            root.mainloop()
    except Exception as e:
        import traceback
        err_str = traceback.format_exc()
        try:
            with open(os.path.join(get_app_dir(), "app_error.log"), "w", encoding="utf-8") as f:
                f.write(err_str)
        except Exception:
            pass
        try:
            from tkinter import messagebox
            r = tk.Tk()
            r.withdraw()
            messagebox.showerror("Error Start MONITORING", f"Aplikasi gagal dibuka:\n\n{err_str}")
            r.destroy()
        except Exception:
            pass
