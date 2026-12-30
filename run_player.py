"""Launch this checkout with local dependencies. Never edit the installed package."""
from pathlib import Path
import sys


def reserve_windows_port(port):
    """Keep a per-session handle until process exit, including during startup."""
    import ctypes
    from ctypes import wintypes

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    create = kernel.CreateMutexW
    create.argtypes = (wintypes.LPVOID, wintypes.BOOL, wintypes.LPCWSTR)
    create.restype = wintypes.HANDLE
    ctypes.set_last_error(0)
    handle = create(None, False, f"Local\\PiKaraokePlayer-{int(port)}")
    error = ctypes.get_last_error()
    if not handle:
        raise ctypes.WinError(error)
    if error == 183:  # ERROR_ALREADY_EXISTS
        kernel.CloseHandle(wintypes.HANDLE(handle))
        print(f"PiKaraoke уже запущен на порту {port}.")
        sys.exit(0)
    return handle


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    from pikaraoke.app import args, main

    if sys.platform == "win32":
        instance = reserve_windows_port(args.port)

    main()
