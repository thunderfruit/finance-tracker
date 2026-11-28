#!/usr/bin/python3
"""Desktop app: starts the private local PostgreSQL and the API, shows them in a native window.

Run with the system python3 (it has GTK4 + WebKit). The server runs from the project venv.
Nothing listens outside this computer: the database has no network port, the API binds 127.0.0.1.
"""
import os, subprocess, sys, time, urllib.request
import gi
gi.require_version("Gtk", "4.0")
gi.require_version("WebKit", "6.0")
from gi.repository import Gtk, WebKit, GLib

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.expanduser("~/.local/share/finanzas")
PORT = 8731
# Without a session the page sends you to login.html by itself
URL = f"http://127.0.0.1:{PORT}/dashboard.html"


def start_backend():
    # Idempotent: pg_ctl start fails harmlessly if the cluster is already running
    subprocess.run(["pg_ctl", "-D", f"{DATA}/pgdata", "-l", f"{DATA}/pg.log", "-w", "start"],
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    env = dict(os.environ, DATABASE_URL=f"postgresql://finanzas@/finanzas?host={DATA}/run")
    return subprocess.Popen(
        [f"{ROOT}/venv/bin/uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(PORT)],
        cwd=f"{ROOT}/backend", env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def wait_ready(proc):
    for _ in range(100):
        if proc.poll() is not None:
            sys.exit("Server exited at start-up")
        try:
            urllib.request.urlopen(URL, timeout=1)
            return
        except OSError:
            time.sleep(0.2)
    sys.exit("Server did not start")


def keep_session(view, path):
    # WebKit forgets cookies on exit unless told where to store them; DATA is private (0700)
    view.get_network_session().get_cookie_manager().set_persistent_storage(
        path, WebKit.CookiePersistentStorage.SQLITE)


def on_activate(app, proc):
    win = Gtk.ApplicationWindow(application=app, title="Finanzas", default_width=1280, default_height=860)
    view = WebKit.WebView()
    keep_session(view, f"{DATA}/cookies.sqlite")
    view.load_uri(URL)
    win.set_child(view)
    win.present()


def main():
    proc = start_backend()
    try:
        wait_ready(proc)
        app = Gtk.Application(application_id="pe.adrastus.Finanzas")
        app.connect("activate", on_activate, proc)
        app.run([])
    finally:
        proc.terminate()
        subprocess.run(["pg_ctl", "-D", f"{DATA}/pgdata", "-m", "fast", "stop"],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


if __name__ == "__main__":
    main()
