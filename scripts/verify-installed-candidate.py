"""Opt-in M10 installed-package smoke, restricted to a clean hosted Windows VM.

No release publication, user-machine operation, sign-in or tray Quit claim.
The production bundle is built without the runtimeVisual/physical overrides.
"""
import argparse
import ctypes
from ctypes import wintypes
from contextlib import closing
import csv
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def sha256(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def payload_match(raw, installed, marker):
    if raw == installed:
        return {"relation": "identical"}
    require(len(raw) == len(installed), "installed executable size differs")
    offset = next(i for i, (a, b) in enumerate(zip(raw, installed)) if a != b)
    require(raw[offset:offset + 3] == b"UNK"
            and installed[offset:offset + 3] == marker
            and raw[:offset] == installed[:offset]
            and raw[offset + 3:] == installed[offset + 3:],
            "differences are not the expected Tauri bundle-format marker")
    return {"relation": "bundle-marker-only", "offset": offset,
            "marker": marker.decode("ascii")}


def startup_ready(snapshot, prior_startups, schema):
    return bool(snapshot and snapshot["schema"] == schema
                and len(snapshot["startups"]) >= len(prior_startups) + 1)


def self_test():
    require(payload_match(b"aUNKz", b"aMSIz", b"MSI")["offset"] == 1, "MSI marker")
    require(payload_match(b"aUNKz", b"aNSSz", b"NSS")["offset"] == 1, "NSIS marker")
    require(payload_match(b"same", b"same", b"MSI")["relation"] == "identical", "same")
    for raw, installed in [(b"aUNKz", b"bMSIz"), (b"aUNKz", b"aNSSz"),
                           (b"aUNKz", b"aMSI"), (b"aXYZz", b"aMSIz")]:
        try:
            payload_match(raw, installed, b"MSI")
        except RuntimeError:
            continue
        raise RuntimeError("unexpected payload accepted")
    require(not startup_ready({"schema": 11, "startups": ["old"]}, ["old"], 11),
            "old startup row must not satisfy new process readiness")
    require(startup_ready({"schema": 11, "startups": ["old", "new"]}, ["old"], 11),
            "fresh startup row")
    require(not startup_ready({"schema": 10, "startups": ["old", "new"]}, ["old"], 11),
            "old schema must not satisfy readiness")
    print("Installed payload identity and startup admission guards: PASS")


def wait_for(label, predicate, timeout=40):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        result = predicate()
        if result:
            return result
        time.sleep(0.25)
    raise RuntimeError(label + " timed out")


def registry_entries():
    import winreg
    base = r"Software\Microsoft\Windows\CurrentVersion\Uninstall"
    found = {}
    for hive_name, hive in [("HKCU", winreg.HKEY_CURRENT_USER),
                            ("HKLM", winreg.HKEY_LOCAL_MACHINE)]:
        for view in (winreg.KEY_WOW64_32KEY, winreg.KEY_WOW64_64KEY):
            access = winreg.KEY_READ | view
            try:
                root = winreg.OpenKey(hive, base, 0, access)
            except FileNotFoundError:
                continue
            with root:
                for index in range(winreg.QueryInfoKey(root)[0]):
                    key = winreg.EnumKey(root, index)
                    with winreg.OpenKey(root, key, 0, access) as item:
                        def value(name):
                            try:
                                return winreg.QueryValueEx(item, name)[0]
                            except FileNotFoundError:
                                return None
                        if str(value("DisplayName")).casefold() == "narro":
                            record = {"hive": hive_name, "key": key,
                                      "version": value("DisplayVersion"),
                                      "installLocation": value("InstallLocation"),
                                      "windowsInstaller": value("WindowsInstaller"),
                                      "uninstallString": value("UninstallString")}
                            found[(hive_name, key, record["uninstallString"])] = record
    return list(found.values())


def db_snapshot(db):
    if not db.is_file():
        return None
    try:
        with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=2)) as c:
            c.execute("BEGIN")
            return {
                "schema": c.execute("PRAGMA user_version").fetchone()[0],
                "quickCheck": [r[0] for r in c.execute("PRAGMA quick_check")],
                "foreignKeyViolations": len(c.execute("PRAGMA foreign_key_check").fetchall()),
                "startups": [r[0] for r in c.execute("SELECT id FROM _diagnostic_startup ORDER BY id")],
                "tasks": [list(r) for r in c.execute("SELECT id,list_id,title FROM tasks ORDER BY id")],
                "sessions": c.execute("SELECT COUNT(*) FROM sessions").fetchone()[0],
                "checkpoints": c.execute("SELECT COUNT(*) FROM timer_runtime_checkpoint").fetchone()[0],
            }
    except sqlite3.OperationalError:
        # Startup can still be migrating or briefly writing.
        return None


def visible_main(pid):
    user32 = ctypes.WinDLL("user32", use_last_error=True)
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumWindows.argtypes = [callback_type, wintypes.LPARAM]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    result = []
    @callback_type
    def visit(hwnd, _):
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and user32.IsWindowVisible(hwnd):
            title = ctypes.create_unicode_buffer(256)
            user32.GetWindowTextW(hwnd, title, len(title))
            if title.value == "Narro":
                result.append(int(hwnd))
        return True
    require(user32.EnumWindows(visit, 0), "EnumWindows failed")
    require(len(result) <= 1, "multiple visible Main windows in the same process")
    return result[0] if result else None


def installed_lifecycle(exe, db, expected_tasks, prior_startups, output, label, schema):
    processes = []
    try:
        with (output / (label + "-app.log")).open("wb") as log:
            app = subprocess.Popen([str(exe)], cwd=exe.parent, stdout=log, stderr=subprocess.STDOUT)
            processes.append(app)
            def ready():
                require(app.poll() is None, "installed Narro exited during launch")
                snapshot = db_snapshot(db)
                hwnd = visible_main(app.pid)
                if hwnd and startup_ready(snapshot, prior_startups, schema):
                    return snapshot, hwnd
                return None
            snapshot, first_hwnd = wait_for("installed startup and visible Main", ready, 60)
            require(snapshot["quickCheck"] == ["ok"] and snapshot["foreignKeyViolations"] == 0,
                    "database integrity failure")
            require(snapshot["tasks"] == expected_tasks and snapshot["sessions"] == 0
                    and snapshot["checkpoints"] == 0, "data identity or idle startup mismatch")
            require(len(snapshot["startups"]) == len(prior_startups) + 1
                    and set(prior_startups).issubset(snapshot["startups"]), "unexpected startup history")
            result = {"pid": app.pid, "startup": snapshot, "mainHwnd": first_hwnd}

            if label == "msi":
                # Ordinary native caption-close path and installed EXE single-instance relaunch.
                # This does NOT invoke or grade the notification-area tray menu.
                user32 = ctypes.WinDLL("user32", use_last_error=True)
                user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT,
                                                wintypes.WPARAM, wintypes.LPARAM]
                user32.IsWindow.argtypes = [wintypes.HWND]
                require(user32.PostMessageW(first_hwnd, 0x0010, 0, 0), "Main WM_CLOSE failed")
                def closed():
                    require(app.poll() is None, "Main close exited the application")
                    return not user32.IsWindow(first_hwnd)
                wait_for("Main native destruction", closed)
                second = subprocess.Popen([str(exe)], cwd=exe.parent, stdout=log,
                                          stderr=subprocess.STDOUT)
                processes.append(second)
                require(second.wait(timeout=25) == 0, "secondary invocation did not exit cleanly")
                reopened, new_hwnd = wait_for("same-PID Main recreation", ready)
                require(new_hwnd != first_hwnd, "Main HWND not recreated")
                require(reopened == snapshot, "single-instance recreation changed database identity")
                result["mainRecreation"] = {"samePid": app.pid, "newHwnd": new_hwnd,
                                            "secondPid": second.pid, "secondExit": 0}
            return result
    finally:
        # Terminate only owned processes on the disposable VM. Not a normal Quit verdict.
        for process in reversed(processes):
            if process.poll() is None:
                process.terminate()
                process.wait(timeout=15)


def run_command(args, label):
    result = subprocess.run([str(x) for x in args], timeout=240, check=False)
    require(result.returncode == 0, label + " exit code " + str(result.returncode))


def seed_disposable_data(db):
    # Test-only direct fixture after the installed process has stopped.
    now = datetime.now(timezone.utc).isoformat()
    list_id, task_id = str(uuid.uuid4()), str(uuid.uuid4())
    with sqlite3.connect(db) as c:
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("INSERT INTO lists(id,title,sort_rank,created_at,updated_at) VALUES(?,?,?,?,?)",
                  (list_id, "M10 hosted QA", 0, now, now))
        c.execute("INSERT INTO tasks(id,list_id,title,manual_lane,sort_rank,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                  (task_id, list_id, "M10 retained task", "today", 0, now, now))
    return [[task_id, list_id, "M10 retained task"]]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--release-dir", type=Path, default=Path("src-tauri/target/release"))
    parser.add_argument("--output", type=Path, default=Path("artifacts/installed-candidate"))
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    require(sys.platform == "win32" and os.environ.get("GITHUB_ACTIONS") == "true"
            and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted",
            "installer execution is restricted to GitHub-hosted disposable Windows runners")
    root = Path(__file__).resolve().parents[1]
    config = json.loads((root / "src-tauri/tauri.conf.json").read_text(encoding="utf-8"))
    require(config["identifier"] == "com.mariosg.Narro" and config["productName"] == "Narro",
            "unexpected production identity")
    schema = len(list((root / "src-tauri/migrations").glob("*.sql")))
    db = Path(os.environ["APPDATA"]) / config["identifier"] / "narro.db"
    roots = list(dict.fromkeys([Path(os.environ["LOCALAPPDATA"]) / "Narro",
             Path(os.environ["LOCALAPPDATA"]) / "Programs" / "Narro",
             Path(os.environ["ProgramFiles"]) / "Narro",
             Path(os.environ.get("ProgramFiles(x86)", os.environ["ProgramFiles"])) / "Narro"]))
    process_rows = csv.reader(subprocess.check_output(
        ["tasklist.exe", "/FI", "IMAGENAME eq narro.exe", "/FO", "CSV", "/NH"],
        text=True, errors="replace").splitlines())
    require(not any(row and row[0].casefold() == "narro.exe" for row in process_rows),
            "pre-existing Narro process; refusing to mutate")
    require(not db.parent.exists()
            and not (Path(os.environ["LOCALAPPDATA"]) / config["identifier"]).exists()
            and not registry_entries() and not any(p.exists() for p in roots),
            "pre-existing Narro installation/profile; refusing to mutate")
    args.output.mkdir(parents=True, exist_ok=True)
    standalone = args.release_dir / "narro.exe"
    raw = standalone.read_bytes()
    source = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    report = {"sourceSha": source, "run": os.environ.get("GITHUB_RUN_ID"),
              "runAttempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
              "standaloneSha256": sha256(standalone), "cases": {},
              "limits": ["hosted VM only", "forced owned-process cleanup, not normal Quit",
                         "no tray menu click or actual sign-in", "no physical HDMI",
                         "same-version cross-installer data retention, not version upgrade"]}
    expected_tasks, prior_startups = [], []
    try:
        for label, marker, glob in [("msi", b"MSI", "*.msi"), ("nsis", b"NSS", "*.exe")]:
            packages = list((args.release_dir / "bundle" / label).glob(glob))
            require(len(packages) == 1, "expected exactly one production " + label + " installer")
            package = packages[0].resolve()
            case = {"installerSha256": sha256(package), "installer": package.name, "status": "RUNNING"}
            report["cases"][label] = case
            require(not registry_entries(), "unexpected prior registration")
            if label == "msi":
                run_command(["msiexec.exe", "/i", package, "/qn", "/norestart",
                             "/l*v", (args.output / "msi-install.log").resolve()], "MSI install")
            else:
                run_command([package, "/S"], "NSIS install")
            registrations = wait_for(label + " registration", registry_entries, 60)
            require(len(registrations) == 1, "expected one Narro uninstall registration")
            require(str(registrations[0]["version"]) == str(config["version"]), "version mismatch")
            matches = wait_for(label + " installed executable",
                               lambda: [p / "narro.exe" for p in roots if (p / "narro.exe").is_file()], 60)
            require(len(matches) == 1, "installed executable not found uniquely in expected directories")
            exe = matches[0]
            case["registration"] = registrations[0]
            case["installedSha256"] = sha256(exe)
            case["payload"] = payload_match(raw, exe.read_bytes(), marker)
            observed = installed_lifecycle(exe, db, expected_tasks, prior_startups,
                                           args.output, label, schema)
            case["runtime"] = observed
            prior_startups = observed["startup"]["startups"]
            if label == "msi":
                expected_tasks = seed_disposable_data(db)
            if label == "msi":
                run_command(["msiexec.exe", "/x", package, "/qn", "/norestart",
                             "/l*v", (args.output / "msi-uninstall.log").resolve()], "MSI uninstall")
            else:
                uninstaller = exe.parent / "uninstall.exe"
                require(uninstaller.is_file(), "missing installed NSIS uninstaller")
                run_command([uninstaller, "/S"], "NSIS uninstall")
            wait_for(label + " removal", lambda: not exe.exists() and not registry_entries(), 60)
            retained = db_snapshot(db)
            require(retained and retained["tasks"] == expected_tasks
                    and retained["startups"] == prior_startups and retained["quickCheck"] == ["ok"]
                    and retained["foreignKeyViolations"] == 0, "uninstall lost or damaged synthetic data")
            case["retainedAfterUninstall"] = retained
            case["status"] = "PASS"
            print(label.upper() + " install, launch, data retention and uninstall: PASS", flush=True)
        report["status"] = "PASS"
    except Exception as error:
        report["status"] = "FAIL"
        report["error"] = str(error)
        raise
    finally:
        (args.output / "receipt.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        print(json.dumps(report, indent=2), flush=True)


if __name__ == "__main__":
    main()
