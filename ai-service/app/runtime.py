"""Keep ML library caches and upload spool files inside this service directory."""

import os
import tempfile

from app.config import SERVICE_ROOT


def configure_runtime() -> None:
    root = SERVICE_ROOT / ".runtime"
    for key, directory in {
        "YOLO_CONFIG_DIR": "ultralytics",
        "MPLCONFIGDIR": "matplotlib",
        "TORCH_HOME": "torch",
        "XDG_CACHE_HOME": "cache",
        "TMPDIR": "tmp",
    }.items():
        path = root / directory
        path.mkdir(parents=True, exist_ok=True)
        os.environ[key] = str(path)
    tempfile.tempdir = str(root / "tmp")
    os.environ["YOLO_AUTOINSTALL"] = "false"
    os.environ["YOLO_OFFLINE"] = "true"
