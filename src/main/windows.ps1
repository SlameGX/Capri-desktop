# Watches top-level windows and the active foreground window (120ms lightweight Win32 poll).
# Prints one JSON line whenever geometry, z-order, minimize/fullscreen state, or active title changes.
#
#   powershell -File windows.ps1 <capri hwnd> <capri pid>

param([long]$Self = 0, [int]$ParentPid = 0)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class CapriWindows {
  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
  public struct MONITORINFO {
    public int cbSize;
    public RECT rcMonitor;
    public RECT rcWork;
    public uint dwFlags;
  }

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr hwnd);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern int GetClassName(IntPtr hwnd, StringBuilder name, int max);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern int GetWindowText(IntPtr hwnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

  const int GWL_STYLE = -16;
  const int GWL_EXSTYLE = -20;
  const int WS_CAPTION = 0x00C00000;
  const int WS_EX_TOOLWINDOW = 0x80;
  const int WS_EX_NOACTIVATE = 0x08000000;
  const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
  const int DWMWA_CLOAKED = 14;
  const uint MONITOR_DEFAULTTONEAREST = 2;

  public static void Init() {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
  }

  static string Escape(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    var sb = new StringBuilder(s.Length + 4);
    foreach (char c in s) {
      if (c == '\\') sb.Append("\\\\");
      else if (c == '"') sb.Append("\\\"");
      else if (c == '\n') sb.Append("\\n");
      else if (c == '\r') sb.Append("\\r");
      else if (c == '\t') sb.Append("\\t");
      else if (c >= ' ') sb.Append(c);
    }
    return sb.ToString();
  }

  static bool IsShellClass(string c) {
    return c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd";
  }

  static bool CheckFullscreen(IntPtr h, RECT frameRect, bool isMin, bool isMax, string cls) {
    if (h == IntPtr.Zero || isMin || IsShellClass(cls)) return false;
    IntPtr hMon = MonitorFromWindow(h, MONITOR_DEFAULTTONEAREST);
    if (hMon == IntPtr.Zero) return false;
    MONITORINFO mi = new MONITORINFO();
    mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
    if (!GetMonitorInfo(hMon, ref mi)) return false;

    RECT rawRect;
    if (!GetWindowRect(h, out rawRect)) rawRect = frameRect;

    bool covers = (frameRect.Left <= mi.rcMonitor.Left + 2 && frameRect.Top <= mi.rcMonitor.Top + 2 &&
                   frameRect.Right >= mi.rcMonitor.Right - 2 && frameRect.Bottom >= mi.rcMonitor.Bottom - 2)
               || (rawRect.Left <= mi.rcMonitor.Left + 2 && rawRect.Top <= mi.rcMonitor.Top + 2 &&
                   rawRect.Right >= mi.rcMonitor.Right - 2 && rawRect.Bottom >= mi.rcMonitor.Bottom - 2);
    if (!covers) return false;

    bool workDiffers = Math.Abs(mi.rcWork.Bottom - mi.rcMonitor.Bottom) > 4 ||
                       Math.Abs(mi.rcWork.Top - mi.rcMonitor.Top) > 4 ||
                       Math.Abs(mi.rcWork.Left - mi.rcMonitor.Left) > 4 ||
                       Math.Abs(mi.rcWork.Right - mi.rcMonitor.Right) > 4;
    int style = GetWindowLong(h, GWL_STYLE);
    bool hasCaption = (style & WS_CAPTION) == WS_CAPTION;
    return workDiffers || !hasCaption || !isMax;
  }

  public static string Snapshot(long self) {
    var sb = new StringBuilder();
    IntPtr fg = GetForegroundWindow();
    var fgClassSb = new StringBuilder(64);
    if (fg != IntPtr.Zero) GetClassName(fg, fgClassSb, 64);
    string fgClass = fgClassSb.ToString();
    bool taskbar = fgClass == "Shell_TrayWnd" || fgClass == "Shell_SecondaryTrayWnd";

    long fgId = (fg != IntPtr.Zero && fg.ToInt64() != self) ? fg.ToInt64() : 0;
    string fgWinJson = "null";
    if (fgId != 0 && IsWindow(fg) && !IsShellClass(fgClass)) {
      var titleSb = new StringBuilder(256);
      GetWindowText(fg, titleSb, 256);
      bool isMin = IsIconic(fg);
      bool isMax = IsZoomed(fg);
      RECT fr = new RECT();
      if (DwmGetWindowAttribute(fg, DWMWA_EXTENDED_FRAME_BOUNDS, out fr, 16) != 0) {
        GetWindowRect(fg, out fr);
      }
      bool isFs = !isMin && IsWindowVisible(fg) && CheckFullscreen(fg, fr, isMin, isMax, fgClass);
      fgWinJson = "{\"id\":" + fgId +
        ",\"title\":\"" + Escape(titleSb.ToString()) + "\"" +
        ",\"x\":" + fr.Left + ",\"y\":" + fr.Top +
        ",\"w\":" + Math.Max(0, fr.Right - fr.Left) + ",\"h\":" + Math.Max(0, fr.Bottom - fr.Top) +
        ",\"min\":" + (isMin ? "true" : "false") +
        ",\"max\":" + (isMax ? "true" : "false") +
        ",\"fullscreen\":" + (isFs ? "true" : "false") + "}";
    }

    sb.Append("{\"fg\":").Append(fgId)
      .Append(",\"taskbar\":").Append(taskbar ? "true" : "false")
      .Append(",\"fgWin\":").Append(fgWinJson)
      .Append(",\"wins\":[");

    int count = 0;
    EnumWindows((h, l) => {
      if (count >= 40) return false;
      if (h.ToInt64() == self || !IsWindowVisible(h) || IsIconic(h)) return true;
      int ex = GetWindowLong(h, GWL_EXSTYLE);
      if ((ex & WS_EX_TOOLWINDOW) != 0 || (ex & WS_EX_NOACTIVATE) != 0) return true;
      int cloaked;
      if (DwmGetWindowAttribute(h, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;
      var cls = new StringBuilder(64);
      GetClassName(h, cls, 64);
      string c = cls.ToString();
      if (IsShellClass(c)) return true;
      RECT r;
      if (DwmGetWindowAttribute(h, DWMWA_EXTENDED_FRAME_BOUNDS, out r, 16) != 0) return true;
      if (r.Right - r.Left < 200 || r.Bottom - r.Top < 120) return true;
      bool isMax = IsZoomed(h);
      bool isFs = CheckFullscreen(h, r, false, isMax, c);
      var tSb = new StringBuilder(160);
      GetWindowText(h, tSb, 160);

      if (count > 0) sb.Append(',');
      count++;
      sb.Append("{\"id\":").Append(h.ToInt64())
        .Append(",\"title\":\"").Append(Escape(tSb.ToString())).Append("\"")
        .Append(",\"x\":").Append(r.Left).Append(",\"y\":").Append(r.Top)
        .Append(",\"w\":").Append(r.Right - r.Left).Append(",\"h\":").Append(r.Bottom - r.Top)
        .Append(",\"max\":").Append(isMax ? "true" : "false")
        .Append(",\"fullscreen\":").Append(isFs ? "true" : "false")
        .Append('}');
      return true;
    }, IntPtr.Zero);
    sb.Append("]}");
    return sb.ToString();
  }
}
"@

[CapriWindows]::Init()
$last = ''
$tick = 0
while ($true) {
  try {
    $snap = [CapriWindows]::Snapshot($Self)
    if ($snap -ne $last) {
      [Console]::Out.WriteLine($snap)
      [Console]::Out.Flush()
      $last = $snap
    }
  } catch {
    # Silently survive transient window destruction races
  }
  $tick++
  if ($ParentPid -and ($tick % 25 -eq 0) -and -not (Get-Process -Id $ParentPid -ErrorAction SilentlyContinue)) { break }
  Start-Sleep -Milliseconds 120
}
