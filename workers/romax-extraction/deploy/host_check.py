"""Check of a prepared host with SYNTHETIC files only. No credential, database or network.

    python3 host_check.py read     as romax-work, with romax-box running: one file through each of the four readers
    python3 host_check.py scan     as romax-scan, with romax-clamd running: a clean file and the EICAR test file
Prints one PASS/FAIL line per check and exits 1 on any failure.
"""
import grp
import hashlib
import json
import os
import pwd
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))


def report(name, action):
    try:
        action()
    except Exception as exc:  # the class is enough: synthetic files, but keep the output to fixed words
        code = getattr(exc, "code", exc.args[0] if type(exc).__name__ == "ScanFailure" else "")
        print("FAIL %s: %s %s" % (name, type(exc).__name__, code), flush=True)
        return False
    print("PASS %s" % name, flush=True)
    return True


def read_checks():
    import pdf_fixtures
    import text_fixtures
    import xlsx_fixtures
    from secure_pipeline import DOCX, PDF, TXT, XLSX
    from worker_service import RemoteRunner

    runner = RemoteRunner("/run/romax-box/box.sock", pwd.getpwnam("romax-box").pw_uid)
    files = {"txt": (TXT, "Alcance: revision ficticia\nCantidad: 2\n".encode()), "docx": (DOCX, text_fixtures.document()),
             "pdf": (PDF, pdf_fixtures.document()), "xlsx": (XLSX, xlsx_fixtures.workbook())}

    def one(mime, data):
        answer = json.loads(runner(mime, data))
        if not isinstance(answer, dict) or not answer:
            raise ValueError("empty answer")

    return [report("reader " + kind, lambda m=mime, d=data: one(m, d)) for kind, (mime, data) in files.items()]


def scan_checks():
    from clamav_guard import ScanFailure, scan

    settings = {"socket_path": "/run/clamav/clamd.ctl", "service_uid": pwd.getpwnam("clamav").pw_uid,
                "service_gid": grp.getgrnam("romax-av").gr_gid}

    def run(data):
        return scan(data, hashlib.sha256(data).hexdigest(), **settings)

    def clean():
        run(b"synthetic clean file\n")

    def eicar():
        # The public antivirus test string, assembled so this file is not flagged itself.
        data = (r"X5O!P%@AP[4\PZX54(P^)7CC)7}$" + "EICAR-STANDARD-ANTIVIRUS-TEST-FILE" + "!$H+H*").encode()
        try:
            run(data)
        except ScanFailure as exc:
            if str(exc) == "malware_detected":
                return
            raise
        raise ValueError("the test virus was not detected")

    return [report("clamd accepts a clean file", clean), report("clamd stops the test virus", eicar)]


if __name__ == "__main__":
    checks = {"read": read_checks, "scan": scan_checks}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    if not checks:
        sys.exit("use: host_check.py read|scan")
    sys.exit(0 if all(checks()) else 1)
