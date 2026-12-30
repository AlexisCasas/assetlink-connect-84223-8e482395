"""Host measurements sent with the heartbeat. Numbers only; a value that cannot be read is left out."""
import os
import shutil
import time

from capacity_guard import MeasureError, read_mem_available_mib, _read

SIGNATURES = "/var/lib/clamav"


def signatures_age_hours(folder=SIGNATURES, clock=time.time):
    """Age of the newest daily signature file. The scanner separately refuses signatures over 48 hours."""
    found = []
    for name in ("daily.cld", "daily.cvd"):
        try:
            found.append(os.path.getmtime(os.path.join(folder, name)))
        except OSError:
            continue
    return round(max(0.0, clock() - max(found)) / 3600, 1) if found else None


def measure(read=_read, usage=shutil.disk_usage, folder=SIGNATURES):
    values = {}
    try:
        values["mem_available_mib"] = int(read_mem_available_mib(read))
    except MeasureError:
        pass
    try:
        disk = usage("/")
        values["disk_free_percent"] = round(100.0 * disk.free / disk.total, 1)
    except (OSError, ZeroDivisionError):
        pass
    age = signatures_age_hours(folder)
    if age is not None:
        values["signatures_age_hours"] = age
    return values
