"""Entry point for the packaged iCloud Sync media engine."""

from __future__ import annotations

import argparse
import os
import signal
from multiprocessing import freeze_support

from api.server import serve


def parse_arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="iCloud Sync embedded media engine")
    parser.add_argument("--version", action="store_true", help="Print the engine version")
    return parser.parse_args()


def main() -> int:
    freeze_support()
    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)
    arguments = parse_arguments()
    if arguments.version:
        print("icloud-sync-media-engine 0.1.0")
        return 0
    token = os.environ.get("ICLOUD_ENGINE_TOKEN")
    ready_fd = os.environ.get("ICLOUD_ENGINE_READY_FD")
    if not token or not ready_fd:
        return 2
    serve(token)
    return 0


def _stop(_signum: int, _frame: object) -> None:
    raise SystemExit(0)


if __name__ == "__main__":
    raise SystemExit(main())
