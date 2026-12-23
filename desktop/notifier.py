"""Avisa que a auditoria terminou quando o app não está na frente: ícone piscando na barra de tarefas e notificação do Windows.

Sem som e sem dados de clientes (só totais). Usa apenas a API do Windows, sem bibliotecas novas. Qualquer falha aqui é só
registrada no log: o aviso nunca atrapalha a auditoria.
"""
from __future__ import annotations

import logging
import os
import sys
import threading
from typing import Callable

logger = logging.getLogger("telecel-both")

TITLE_LIMIT, MESSAGE_LIMIT = 60, 240  # o Windows aceita até 63 e 255 caracteres
_lock = threading.Lock()
_current: "_Notification | None" = None


def clean(text: object, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def notify(window_handle: int, title: object, message: object, on_click: Callable[[], None]) -> bool:
    """True = o aviso foi dado. Com o app na frente não avisa: o resultado já está na tela."""
    global _current
    if sys.platform != "win32" or not window_handle or is_in_front():
        return False
    flash(window_handle)
    with _lock:
        if _current is not None:
            _current.close()
        _current = _Notification(clean(title, TITLE_LIMIT), clean(message, MESSAGE_LIMIT), on_click)
        _current.start()
    return True


def dismiss() -> None:
    """Ao fechar o app: tira o ícone do aviso."""
    global _current
    with _lock:
        if _current is not None:
            _current.close()
            _current.join(3)
            _current = None


def is_in_front() -> bool:
    import ctypes
    from ctypes import wintypes
    user32, owner = ctypes.WinDLL("user32"), wintypes.DWORD()
    user32.GetForegroundWindow.restype = wintypes.HWND
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), ctypes.byref(owner))
    return owner.value == os.getpid()


def flash(window_handle: int) -> None:
    """Pisca o ícone na barra de tarefas até o usuário voltar ao app."""
    import ctypes
    from ctypes import wintypes

    class FlashInfo(ctypes.Structure):
        _fields_ = [("cbSize", wintypes.UINT), ("hwnd", wintypes.HWND), ("dwFlags", wintypes.DWORD),
                    ("uCount", wintypes.UINT), ("dwTimeout", wintypes.DWORD)]

    # FLASHW_ALL | FLASHW_TIMERNOFG: janela e botão da barra, até a janela vir para a frente.
    info = FlashInfo(ctypes.sizeof(FlashInfo), window_handle, 0x3 | 0xC, 0, 0)
    ctypes.WinDLL("user32").FlashWindowEx(ctypes.byref(info))


def bring_to_front(window_handle: int) -> None:
    """Põe a janela na frente das outras, sem deixá-la presa no topo.

    Não usar window.on_top do pywebview: ele mexe na janela a partir de outra linha de execução e pode travar o app com a
    janela por cima de tudo. Aqui os pedidos são assíncronos (nunca esperam a tela)."""
    import ctypes
    from ctypes import wintypes
    user32 = ctypes.WinDLL("user32")
    for name in ("IsIconic", "SetForegroundWindow"):
        getattr(user32, name).argtypes = [wintypes.HWND]
    user32.ShowWindowAsync.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    if user32.IsIconic(window_handle):
        user32.ShowWindowAsync(window_handle, 9)  # SW_RESTORE
    # O Windows pode negar o foco a quem está em segundo plano; subir e soltar do topo ao menos põe a janela na frente.
    for position in (-1, -2):  # HWND_TOPMOST, HWND_NOTOPMOST
        user32.SetWindowPos(window_handle, position, 0, 0, 0, 0, 0x4000 | 0x10 | 0x2 | 0x1)  # ASYNC, NOACTIVATE, NOMOVE, NOSIZE
    user32.SetForegroundWindow(window_handle)


class _Notification(threading.Thread):
    """Ícone temporário ao lado do relógio que mostra a notificação. Sai quando o usuário clica ou volta ao app."""

    CLASS_NAME = "TelecelBothAviso"
    WM_CLOSE, WM_DESTROY, WM_TIMER, WM_TRAY = 0x10, 0x2, 0x113, 0x8000 + 1
    NIN_BALLOONSHOW, NIN_BALLOONUSERCLICK, WM_LBUTTONUP = 0x402, 0x405, 0x202

    def __init__(self, title: str, message: str, on_click: Callable[[], None]) -> None:
        super().__init__(name="both-aviso", daemon=True)
        self._title, self._message, self._on_click = title, message, on_click
        self._window, self._ready = 0, threading.Event()

    def close(self) -> None:
        self._ready.wait(2)
        if self._window:
            import ctypes
            from ctypes import wintypes
            user32 = ctypes.WinDLL("user32")
            user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
            user32.PostMessageW(self._window, self.WM_CLOSE, 0, 0)

    def run(self) -> None:
        try:
            self._show()
        except Exception as exc:  # noqa: BLE001 - o aviso é um extra
            logger.warning("Notificação do Windows indisponível: %s.", type(exc).__name__)
        finally:
            self._ready.set()

    def _show(self) -> None:
        import ctypes
        from ctypes import wintypes
        user32 = ctypes.WinDLL("user32", use_last_error=True)
        shell32 = ctypes.WinDLL("shell32", use_last_error=True)
        kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
        result = ctypes.c_ssize_t
        procedure_type = ctypes.WINFUNCTYPE(result, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

        class WindowClass(ctypes.Structure):
            _fields_ = [("style", wintypes.UINT), ("lpfnWndProc", procedure_type), ("cbClsExtra", ctypes.c_int),
                        ("cbWndExtra", ctypes.c_int), ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON),
                        ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HANDLE),
                        ("lpszMenuName", wintypes.LPCWSTR), ("lpszClassName", wintypes.LPCWSTR)]

        class IconData(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.DWORD), ("hWnd", wintypes.HWND), ("uID", wintypes.UINT), ("uFlags", wintypes.UINT),
                        ("uCallbackMessage", wintypes.UINT), ("hIcon", wintypes.HICON), ("szTip", wintypes.WCHAR * 128),
                        ("dwState", wintypes.DWORD), ("dwStateMask", wintypes.DWORD), ("szInfo", wintypes.WCHAR * 256),
                        ("uTimeout", wintypes.UINT), ("szInfoTitle", wintypes.WCHAR * 64), ("dwInfoFlags", wintypes.DWORD),
                        ("guidItem", ctypes.c_byte * 16), ("hBalloonIcon", wintypes.HICON)]

        user32.DefWindowProcW.restype = result
        user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        user32.CreateWindowExW.restype = wintypes.HWND
        user32.CreateWindowExW.argtypes = [wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD, ctypes.c_int, ctypes.c_int,
                                           ctypes.c_int, ctypes.c_int, wintypes.HWND, wintypes.HANDLE, wintypes.HINSTANCE, wintypes.LPVOID]
        user32.DestroyWindow.argtypes = user32.DestroyIcon.argtypes = [wintypes.HWND]
        user32.SetTimer.argtypes = [wintypes.HWND, ctypes.c_size_t, wintypes.UINT, wintypes.LPVOID]
        user32.UnregisterClassW.argtypes = [wintypes.LPCWSTR, wintypes.HINSTANCE]
        kernel32.GetModuleHandleW.restype = wintypes.HINSTANCE
        kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
        shell32.Shell_NotifyIconW.argtypes = [wintypes.DWORD, ctypes.POINTER(IconData)]
        shell32.ExtractIconExW.argtypes = [wintypes.LPCWSTR, ctypes.c_int, ctypes.POINTER(wintypes.HICON), ctypes.POINTER(wintypes.HICON), wintypes.UINT]

        def handle(window, message, wide, extra):
            if message == self.WM_TRAY:
                event = extra & 0xFFFF
                if event == self.NIN_BALLOONSHOW:
                    logger.info("Notificação do Windows exibida.")
                elif event in (self.NIN_BALLOONUSERCLICK, self.WM_LBUTTONUP):
                    self._on_click()
                    user32.DestroyWindow(window)
                return 0
            if message == self.WM_CLOSE or (message == self.WM_TIMER and is_in_front()):
                user32.DestroyWindow(window)
                return 0
            if message == self.WM_DESTROY:
                user32.PostQuitMessage(0)
                return 0
            return user32.DefWindowProcW(window, message, wide, extra)

        procedure, instance = procedure_type(handle), kernel32.GetModuleHandleW(None)
        name = f"{self.CLASS_NAME}{threading.get_ident()}"
        window_class = WindowClass(lpfnWndProc=procedure, hInstance=instance, lpszClassName=name)
        if not user32.RegisterClassW(ctypes.byref(window_class)):
            raise ctypes.WinError(ctypes.get_last_error())
        large, small = wintypes.HICON(), wintypes.HICON()
        try:
            self._window = user32.CreateWindowExW(0, name, name, 0, 0, 0, 0, 0, None, None, instance, None)
            self._ready.set()
            if not self._window:
                raise ctypes.WinError(ctypes.get_last_error())
            shell32.ExtractIconExW(sys.executable, 0, ctypes.byref(large), ctypes.byref(small), 1)
            icon = IconData(cbSize=ctypes.sizeof(IconData), hWnd=self._window, uID=1, uCallbackMessage=self.WM_TRAY,
                            hIcon=small.value, hBalloonIcon=large.value, szTip="Auditoria Telecel",
                            szInfoTitle=self._title, szInfo=self._message)
            icon.uFlags = 0x1 | 0x2 | 0x4 | 0x10  # NIF_MESSAGE | NIF_ICON | NIF_TIP | NIF_INFO
            icon.dwInfoFlags = 0x4 | 0x20 | 0x10  # NIIF_USER | NIIF_LARGE_ICON | NIIF_NOSOUND
            if not shell32.Shell_NotifyIconW(0, ctypes.byref(icon)):  # NIM_ADD
                user32.DestroyWindow(self._window)
                raise ctypes.WinError(ctypes.get_last_error())
            user32.SetTimer(self._window, 1, 1000, None)
            message = wintypes.MSG()
            while user32.GetMessageW(ctypes.byref(message), None, 0, 0) > 0:
                user32.DispatchMessageW(ctypes.byref(message))
            shell32.Shell_NotifyIconW(2, ctypes.byref(icon))  # NIM_DELETE
        finally:
            self._window = 0
            user32.UnregisterClassW(name, instance)
            for item in (large, small):
                if item:
                    user32.DestroyIcon(item)
