"""Briefly pause only our downloader so its queue can be updated safely."""
import ctypes
from ctypes import wintypes
import time

user=ctypes.WinDLL('user32',use_last_error=True)
user.FindWindowW.restype=wintypes.HWND
hwnd=user.FindWindowW(None,'Smart YT Downloader')
if not hwnd:raise RuntimeError('Downloader window is not open.')
user.ShowWindow(hwnd,9);user.SetForegroundWindow(hwnd);time.sleep(.3)
user.GetForegroundWindow.restype=wintypes.HWND
if user.GetForegroundWindow()!=hwnd:raise RuntimeError('Could not focus our downloader; no click was sent.')
point=wintypes.POINT(220,382);old=wintypes.POINT();user.GetCursorPos(ctypes.byref(old));user.ClientToScreen(hwnd,ctypes.byref(point))
user.SetCursorPos(point.x,point.y);user.mouse_event(2,0,0,0,0);user.mouse_event(4,0,0,0,0);user.SetCursorPos(old.x,old.y)
print('Paused our download queue for spreadsheet sync.',flush=True)
