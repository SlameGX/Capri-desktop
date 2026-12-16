using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Automation;

namespace Capri.Observer
{
    public class CapriObserver
    {
        #region Win32 API
        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        public static extern int GetWindowTextLength(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool IsZoomed(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out RECT value, int size);

        [DllImport("user32.dll")]
        public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

        [DllImport("user32.dll")]
        public static extern IntPtr SetWinEventHook(uint eventMin, uint eventMax, IntPtr hmodWinEventProc,
            WinEventDelegate lpfnWinEventProc, uint idProcess, uint idThread, uint dwFlags);

        [DllImport("user32.dll")]
        public static extern bool UnhookWinEvent(IntPtr hWinEventHook);

        [DllImport("user32.dll")]
        public static extern sbyte GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        public static extern bool TranslateMessage([In] ref MSG lpMsg);

        [DllImport("user32.dll")]
        public static extern IntPtr DispatchMessage([In] ref MSG lpMsg);

        [DllImport("user32.dll")]
        public static extern bool PostThreadMessage(uint idThread, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        public delegate void WinEventDelegate(IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
            int idObject, int idChild, uint dwEventThread, uint dwmsEventTime);

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public int pt_x;
            public int pt_y;
        }

        [DllImport("user32.dll")]
        public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
        public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern int GetWindowLong(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        [DllImport("dwmapi.dll")]
        public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attr, out int value, int size);

        [DllImport("user32.dll")]
        public static extern int GetSystemMetrics(int nIndex);
        private const int SM_CXSCREEN = 0;
        private const int SM_CYSCREEN = 1;

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern IntPtr FindWindow(string lpClassName, string lpWindowName);

        [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Auto)]
        public static extern IntPtr FindWindowEx(IntPtr hwndParent, IntPtr hwndChildAfter, string lpszClass, string lpszWindow);

        [DllImport("user32.dll")]
        public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", SetLastError = true)]
        public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, out IntPtr lpdwResult);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("user32.dll", CharSet = CharSet.Auto)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetCursorPos(int X, int Y);

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("user32.dll")]
        public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);

        private const int SW_RESTORE = 9;

        [DllImport("user32.dll", SetLastError = true)]
        public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        public static extern IntPtr OpenProcess(uint dwDesiredAccess, bool bInheritHandle, uint dwProcessId);

        [DllImport("advapi32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool OpenProcessToken(IntPtr ProcessHandle, uint DesiredAccess, out IntPtr TokenHandle);

        [DllImport("advapi32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool GetTokenInformation(IntPtr TokenHandle, int TokenInformationClass, out int TokenInformation, int TokenInformationLength, out int ReturnLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        public static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT { public int X; public int Y; }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public uint type;
            public INPUTUNION u;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        private const uint INPUT_MOUSE = 0;
        private const uint INPUT_KEYBOARD = 1;
        private const uint MOUSEEVENTF_MOVE = 0x0001;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const uint MOUSEEVENTF_RIGHTDOWN = 0x0008;
        private const uint MOUSEEVENTF_RIGHTUP = 0x0010;
        private const uint MOUSEEVENTF_MIDDLEDOWN = 0x0020;
        private const uint MOUSEEVENTF_MIDDLEUP = 0x0040;
        private const uint MOUSEEVENTF_WHEEL = 0x0800;
        private const uint MOUSEEVENTF_HWHEEL = 0x1000;
        private const uint MOUSEEVENTF_VIRTUALDESK = 0x4000;
        private const uint MOUSEEVENTF_ABSOLUTE = 0x8000;

        private const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;

        private const int SM_XVIRTUALSCREEN = 76;
        private const int SM_YVIRTUALSCREEN = 77;
        private const int SM_CXVIRTUALSCREEN = 78;
        private const int SM_CYVIRTUALSCREEN = 79;

        private const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
        private const uint TOKEN_QUERY = 0x0008;
        private const int TokenElevation = 20;
        private const int VK_ESCAPE = 0x1B;
        private const int VK_RETURN = 0x0D;
        private const int VK_BACK = 0x08;
        private const int VK_CONTROL = 0x11;
        private const int VK_SHIFT = 0x10;
        private const int VK_MENU = 0x12;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
        public struct MONITORINFO
        {
            public int cbSize;
            public RECT rcMonitor;
            public RECT rcWork;
            public uint dwFlags;
        }

        private const int GWL_STYLE = -16;
        private const int GWL_EXSTYLE = -20;
        private const int WS_CAPTION = 0x00C00000;
        private const int WS_EX_TOOLWINDOW = 0x80;
        private const int WS_EX_NOACTIVATE = 0x08000000;
        private const int DWMWA_CLOAKED = 14;
        private const uint MONITOR_DEFAULTTONEAREST = 0x00000002;

        private const uint EVENT_SYSTEM_FOREGROUND = 0x0003;
        private const uint EVENT_SYSTEM_MOVESIZEEND = 0x000B;
        private const uint EVENT_SYSTEM_MINIMIZESTART = 0x0016;
        private const uint EVENT_SYSTEM_MINIMIZEEND = 0x0017;
        private const uint WINEVENT_OUTOFPROCESS = 0x0000;
        private const uint WINEVENT_SKIPOWNPROCESS = 0x0002;
        private const int DWMWA_EXTENDED_FRAME_BOUNDS = 9;
        private const uint WM_QUIT = 0x0012;
        private const uint WM_GETOBJECT = 0x003D;
        private const int OBJID_CLIENT = unchecked((int)0xFFFFFFFC);
        private const uint SMTO_ABORTIFHUNG = 0x0002;
        #endregion

        private static IntPtr _hook = IntPtr.Zero;
        private static IntPtr _hookMove = IntPtr.Zero;
        private static IntPtr _hookMin = IntPtr.Zero;
        private static WinEventDelegate _hookDelegate;
        private static uint _msgThreadId = 0;
        private static IntPtr _lastForegroundHwnd = IntPtr.Zero;
        private static readonly object _stdoutLock = new object();
        private static volatile bool _cancelling = false;
        private static long _elementCounter = 0;
        private static long _selfHwnd = 0;
        private static int _parentPid = 0;
        private static readonly Dictionary<string, AutomationElement> _elementCache = new Dictionary<string, AutomationElement>();
        private static long _lastObservedHwnd = 0;

        public static void Main(string[] args)
        {
            Console.InputEncoding = Encoding.UTF8;
            Console.OutputEncoding = Encoding.UTF8;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--self" && i + 1 < args.Length)
                {
                    long.TryParse(args[i + 1], out _selfHwnd);
                }
                else if (args[i] == "--parent" && i + 1 < args.Length)
                {
                    int.TryParse(args[i + 1], out _parentPid);
                }
            }

            try
            {
                SetProcessDpiAwarenessContext(new IntPtr(-4)); // Per-monitor V2 DPI awareness
            }
            catch { }

            // Start message loop thread for WinEventHook (foreground detection)
            Thread hookThread = new Thread(RunHookLoop)
            {
                IsBackground = true,
                Name = "CapriWinEventHook"
            };
            hookThread.Start();

            // Emit ready signal
            SendEvent("ready", "{\"version\":\"1.0.0\",\"pid\":" + Process.GetCurrentProcess().Id + "}");

            // Process commands from stdin
            string line;
            while ((line = Console.ReadLine()) != null)
            {
                line = line.Trim();
                if (string.IsNullOrEmpty(line)) continue;
                try
                {
                    ProcessCommand(line);
                }
                catch (Exception ex)
                {
                    int reqId = ExtractInt(line, "reqId", 0);
                    SendResponse(reqId, false, "{\"error\":\"Observer internal error: " + EscapeJson(ex.Message) + "\"}");
                }
            }

            // Cleanup when stdin closes
            Cleanup();
        }

        private static void RunHookLoop()
        {
            _msgThreadId = GetCurrentThreadId();
            _hookDelegate = new WinEventDelegate(OnWinEvent);
            uint flags = WINEVENT_OUTOFPROCESS | WINEVENT_SKIPOWNPROCESS;
            _hook = SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, IntPtr.Zero, _hookDelegate, 0, 0, flags);
            _hookMove = SetWinEventHook(EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND, IntPtr.Zero, _hookDelegate, 0, 0, flags);
            _hookMin = SetWinEventHook(EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND, IntPtr.Zero, _hookDelegate, 0, 0, flags);

            MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }

            if (_hook != IntPtr.Zero) { UnhookWinEvent(_hook); _hook = IntPtr.Zero; }
            if (_hookMove != IntPtr.Zero) { UnhookWinEvent(_hookMove); _hookMove = IntPtr.Zero; }
            if (_hookMin != IntPtr.Zero) { UnhookWinEvent(_hookMin); _hookMin = IntPtr.Zero; }
        }

        private static void OnWinEvent(IntPtr hWinEventHook, uint eventType, IntPtr hwnd,
            int idObject, int idChild, uint dwEventThread, uint dwmsEventTime)
        {
            try
            {
                if (hwnd == IntPtr.Zero || idObject != 0) return;
                if (_selfHwnd != 0 && hwnd.ToInt64() == _selfHwnd) return;

                if (eventType == EVENT_SYSTEM_FOREGROUND && hwnd != _lastForegroundHwnd)
                {
                    _lastForegroundHwnd = hwnd;
                    WindowInfo win = GetWindowInfo(hwnd);
                    if (win != null && !string.IsNullOrEmpty(win.Title))
                    {
                        SendEvent("foreground_changed", win.ToJson());
                    }
                }
                else if (eventType == EVENT_SYSTEM_MOVESIZEEND || eventType == EVENT_SYSTEM_MINIMIZESTART || eventType == EVENT_SYSTEM_MINIMIZEEND)
                {
                    IntPtr fg = ResolveTargetHwnd(0);
                    WindowInfo win = GetWindowInfo(fg != IntPtr.Zero ? fg : hwnd);
                    if (win != null)
                    {
                        SendEvent("window_changed", win.ToJson());
                    }
                }
            }
            catch { }
        }

        private static void ProcessCommand(string json)
        {
            int reqId = ExtractInt(json, "reqId", 0);
            string cmd = ExtractString(json, "cmd", "").ToLowerInvariant();

            if (cmd == "ping")
            {
                SendResponse(reqId, true, "{\"pong\":true}");
                return;
            }

            if (cmd == "cancel")
            {
                _cancelling = true;
                SendResponse(reqId, true, "{\"cancelled\":true}");
                return;
            }

            if (cmd == "foreground")
            {
                IntPtr fg = ResolveTargetHwnd(0);
                WindowInfo win = GetWindowInfo(fg);
                if (win != null)
                {
                    SendResponse(reqId, true, win.ToJson());
                }
                else
                {
                    SendResponse(reqId, false, "{\"error\":\"No active foreground window found\"}");
                }
                return;
            }

            if (cmd == "observe")
            {
                long targetHwndVal = ExtractLong(json, "hwnd", 0);
                string scope = ExtractString(json, "scope", "auto").ToLowerInvariant();
                int maxDepth = ExtractInt(json, "maxDepth", 24);
                int maxElements = ExtractInt(json, "maxElements", 800);
                int timeoutMs = ExtractInt(json, "timeoutMs", 6000);

                _cancelling = false;
                Stopwatch sw = Stopwatch.StartNew();

                List<ElementData> elements = new List<ElementData>();
                List<string> limitations = new List<string>();
                _elementCounter = 0;
                _elementCache.Clear();

                int screenW = GetSystemMetrics(SM_CXSCREEN);
                int screenH = GetSystemMetrics(SM_CYSCREEN);
                if (screenW <= 0) screenW = 1920;
                if (screenH <= 0) screenH = 1080;

                WindowInfo win = null;
                IntPtr targetHwnd = IntPtr.Zero;

                if (targetHwndVal != 0)
                {
                    targetHwnd = new IntPtr(targetHwndVal);
                    if (!IsWindow(targetHwnd)) targetHwnd = IntPtr.Zero;
                }

                IntPtr fg = GetForegroundWindow();

                if (targetHwnd == IntPtr.Zero)
                {
                    if (scope == "desktop")
                    {
                        targetHwnd = GetDesktopFolderViewHwnd();
                    }
                    else
                    {
                        if (fg != IntPtr.Zero && IsWindow(fg))
                        {
                            if ((_selfHwnd != 0 && fg.ToInt64() == _selfHwnd) || IsTaskbarOrShellChromeWindow(fg))
                            {
                                targetHwnd = GetTopVisibleWindow();
                            }
                            else if (_parentPid != 0)
                            {
                                uint pid;
                                GetWindowThreadProcessId(fg, out pid);
                                if (pid != _parentPid) targetHwnd = fg;
                                else targetHwnd = GetTopVisibleWindow();
                            }
                            else
                            {
                                targetHwnd = fg;
                            }
                        }
                        else
                        {
                            targetHwnd = GetTopVisibleWindow();
                        }
                    }
                }

                bool isDesktop = (targetHwnd == IntPtr.Zero) || IsDesktopWindow(targetHwnd) || (scope == "desktop");

                if (isDesktop)
                {
                    targetHwnd = GetDesktopFolderViewHwnd();
                    win = new WindowInfo
                    {
                        Title = "Windows Desktop",
                        ProcessName = "explorer",
                        ProcessId = GetExplorerPid(),
                        IsVisible = true,
                        X = 0,
                        Y = 0,
                        Width = screenW,
                        Height = screenH,
                    };
                }
                else
                {
                    win = GetWindowInfo(targetHwnd);
                    if (win == null)
                    {
                        win = new WindowInfo
                        {
                            Title = "Active Window",
                            ProcessName = "Unknown",
                            ProcessId = 0,
                            IsVisible = true,
                            X = 0,
                            Y = 0,
                            Width = screenW,
                            Height = screenH,
                        };
                    }
                }

                // 1. If an active application window is targeted (e.g. YouTube in Chrome, VS Code, etc.):
                if (!isDesktop && targetHwnd != IntPtr.Zero)
                {
                    IntPtr rendererHwnd = FindWebRendererHwnd(targetHwnd);
                    if (rendererHwnd != IntPtr.Zero)
                    {
                        WakeChromiumAccessibility(rendererHwnd);
                    }

                    try
                    {
                        AutomationElement appEl = AutomationElement.FromHandle(targetHwnd);
                        if (appEl != null)
                        {
                            TraverseTree(appEl, null, "window-control", 0, maxDepth, maxElements, timeoutMs, sw, elements, limitations);
                        }
                    }
                    catch (Exception ex)
                    {
                        limitations.Add("Active window traversal error: " + ex.Message);
                    }

                    // Deep Web Content Penetration:
                    // If target hosts a web renderer (Chrome, Edge, Firefox), directly traverse the renderer root
                    // to ensure YouTube video cards, headings, and links are fully captured regardless of browser frame depth
                    if (rendererHwnd != IntPtr.Zero && elements.Count < maxElements && sw.ElapsedMilliseconds < timeoutMs && !_cancelling)
                    {
                        int webItems = 0;
                        for (int i = 0; i < elements.Count; i++)
                        {
                            if (elements[i].Type == "Heading" || elements[i].Type == "Document" || elements[i].Category == "web-content")
                                webItems++;
                        }

                        if (webItems < 8)
                        {
                            try
                            {
                                AutomationElement rendEl = AutomationElement.FromHandle(rendererHwnd);
                                if (rendEl != null)
                                {
                                    TraverseTree(rendEl, null, "web-content", 0, 26, maxElements, timeoutMs, sw, elements, limitations);
                                }
                            }
                            catch (Exception ex)
                            {
                                limitations.Add("Web renderer traversal error: " + ex.Message);
                            }
                        }
                    }

                    // Ensure active document/editor content is captured for IDEs and text editors:
                    bool hasDocContent = false;
                    for (int i = 0; i < elements.Count; i++)
                    {
                        if ((elements[i].Type == "Document" || elements[i].Category == "document-content") && !string.IsNullOrEmpty(elements[i].Value))
                        {
                            hasDocContent = true;
                            break;
                        }
                    }

                    if (!hasDocContent && elements.Count < maxElements && sw.ElapsedMilliseconds < timeoutMs)
                    {
                        try
                        {
                            AutomationElement appEl = AutomationElement.FromHandle(targetHwnd);
                            if (appEl != null)
                            {
                                AutomationElement docEl = appEl.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document));
                                if (docEl != null)
                                {
                                    ElementData d = ExtractElementData(docEl, null);
                                    if (d != null && !ContainsElement(elements, d))
                                    {
                                        d.Category = "document-content";
                                        elements.Insert(0, d);
                                    }
                                }
                            }
                        }
                        catch { }
                    }

                    // If screen-wide scope was requested, also append taskbar context
                    if (scope == "screen" || scope == "fullscreen")
                    {
                        IntPtr taskbar = GetTaskbarHwnd();
                        if (taskbar != IntPtr.Zero && elements.Count < maxElements && sw.ElapsedMilliseconds < timeoutMs)
                        {
                            try
                            {
                                AutomationElement tbEl = AutomationElement.FromHandle(taskbar);
                                if (tbEl != null)
                                {
                                    TraverseTree(tbEl, null, "taskbar", 0, 3, maxElements, timeoutMs, sw, elements, limitations);
                                }
                            }
                            catch { }
                        }
                    }
                }
                else
                {
                    // Target is Desktop
                    IntPtr folderView = GetDesktopFolderViewHwnd();
                    if (folderView != IntPtr.Zero)
                    {
                        try
                        {
                            AutomationElement fvEl = AutomationElement.FromHandle(folderView);
                            if (fvEl != null)
                            {
                                TraverseTree(fvEl, null, "desktop-icon", 0, maxDepth, maxElements, timeoutMs, sw, elements, limitations);
                            }
                        }
                        catch (Exception ex)
                        {
                            limitations.Add("Desktop FolderView traversal error: " + ex.Message);
                        }
                    }

                    IntPtr taskbar = GetTaskbarHwnd();
                    if (taskbar != IntPtr.Zero && elements.Count < maxElements && sw.ElapsedMilliseconds < timeoutMs)
                    {
                        try
                        {
                            AutomationElement tbEl = AutomationElement.FromHandle(taskbar);
                            if (tbEl != null)
                            {
                                TraverseTree(tbEl, null, "taskbar", 0, 3, maxElements, timeoutMs, sw, elements, limitations);
                            }
                        }
                        catch (Exception ex)
                        {
                            limitations.Add("Taskbar traversal error: " + ex.Message);
                        }
                    }
                }

                sw.Stop();
                _lastObservedHwnd = win.Hwnd;

                StringBuilder sb = new StringBuilder();
                sb.Append("{\"activeWindow\":").Append(win.ToJson())
                  .Append(",\"observationSource\":\"windows-ui-automation\"")
                  .Append(",\"observedAt\":\"").Append(DateTime.UtcNow.ToString("o")).Append("\"")
                  .Append(",\"durationMs\":").Append(sw.ElapsedMilliseconds)
                  .Append(",\"elementCount\":").Append(elements.Count)
                  .Append(",\"elements\":[");

                for (int i = 0; i < elements.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(elements[i].ToJson());
                }

                sb.Append("],\"openWindows\":[");
                List<OpenWindowEntry> openWins = EnumerateOpenWindows(12, targetHwnd);
                for (int i = 0; i < openWins.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(openWins[i].ToJson());
                }

                sb.Append("],\"limitations\":[");
                for (int i = 0; i < limitations.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append('"').Append(EscapeJson(limitations[i])).Append('"');
                }
                sb.Append("]}");

                SendResponse(reqId, true, sb.ToString());
                return;
            }

            if (cmd == "list_windows")
            {
                List<OpenWindowEntry> openWins = EnumerateOpenWindows(16, GetForegroundWindow());
                StringBuilder sb = new StringBuilder();
                sb.Append("{\"openWindows\":[");
                for (int i = 0; i < openWins.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append(openWins[i].ToJson());
                }
                sb.Append("]}");
                SendResponse(reqId, true, sb.ToString());
                return;
            }

            if (cmd == "focus_window")
            {
                HandleFocusWindow(reqId, json);
                return;
            }

            if (cmd == "poll_input")
            {
                POINT pt;
                GetCursorPos(out pt);
                bool esc = (GetAsyncKeyState(VK_ESCAPE) & 0x8000) != 0;
                SendResponse(reqId, true, "{\"cursorX\":" + pt.X + ",\"cursorY\":" + pt.Y + ",\"escPressed\":" + (esc ? "true" : "false") + "}");
                return;
            }

            if (cmd == "act_click")
            {
                HandleActClick(reqId, json);
                return;
            }

            if (cmd == "act_type")
            {
                HandleActType(reqId, json);
                return;
            }

            if (cmd == "act_hotkey")
            {
                HandleActHotkey(reqId, json);
                return;
            }

            if (cmd == "act_scroll")
            {
                HandleActScroll(reqId, json);
                return;
            }

            if (cmd == "quit")
            {
                Cleanup();
                Environment.Exit(0);
                return;
            }

            SendResponse(reqId, false, "{\"error\":\"Unknown command: " + EscapeJson(cmd) + "\"}");
        }

        private static bool IsMeaningfulElement(ElementData d)
        {
            if (d == null) return false;
            if (!string.IsNullOrEmpty(d.Name) || !string.IsNullOrEmpty(d.Value)) return true;

            string t = d.Type;
            if (t == "Edit" || t == "Button" || t == "Hyperlink" || t == "TabItem" ||
                t == "Document" || t == "ListItem" || t == "TreeItem" || t == "MenuItem" ||
                t == "CheckBox" || t == "RadioButton" || t == "ComboBox" || t == "ProgressBar" ||
                t == "Slider" || t == "Heading")
            {
                return true;
            }

            if (d.Patterns != null && d.Patterns.Count > 0) return true;
            return false;
        }

        private static void TraverseTree(
            AutomationElement element,
            string parentId,
            string defaultCategory,
            int currentDepth,
            int maxDepth,
            int maxElements,
            int timeoutMs,
            Stopwatch sw,
            List<ElementData> results,
            List<string> limitations)
        {
            if (_cancelling)
            {
                limitations.Add("Observation cancelled by user or caller");
                return;
            }

            if (sw.ElapsedMilliseconds >= timeoutMs)
            {
                limitations.Add("Observation timed out at " + timeoutMs + "ms");
                return;
            }

            if (results.Count >= maxElements)
            {
                if (!limitations.Contains("Element count limit reached (" + maxElements + ")"))
                {
                    limitations.Add("Element count limit reached (" + maxElements + ")");
                }
                return;
            }

            ElementData data = ExtractElementData(element, parentId);
            string thisId = parentId;
            if (data != null)
            {
                thisId = data.Id;
                if (string.IsNullOrEmpty(data.Category)) data.Category = defaultCategory;

                // Only store meaningful elements and avoid duplicates
                if (IsMeaningfulElement(data) && !ContainsElement(results, data))
                {
                    results.Add(data);
                }

                // PERFORMANCE OPTIMIZATION FOR DESKTOP LIST ITEMS & SIDEBAR TREE ITEMS:
                if ((data.Type == "ListItem" || data.Type == "TreeItem") && (defaultCategory == "desktop-icon" || !string.IsNullOrEmpty(data.Name)))
                {
                    return;
                }
            }

            if (currentDepth >= maxDepth)
            {
                if (results.Count < 10 && !limitations.Contains("Max depth limit reached (" + maxDepth + ")"))
                {
                    limitations.Add("Max depth limit reached (" + maxDepth + ")");
                }
                return;
            }

            AutomationElement sibling = null;
            try
            {
                TreeWalker walker = TreeWalker.ControlViewWalker;
                AutomationElement child = walker.GetFirstChild(element);
                int childCount = 0;

                while (child != null && results.Count < maxElements && !_cancelling && sw.ElapsedMilliseconds < timeoutMs)
                {
                    childCount++;
                    TraverseTree(child, thisId, defaultCategory, currentDepth + 1, maxDepth, maxElements, timeoutMs, sw, results, limitations);
                    sibling = walker.GetNextSibling(child);
                    child = sibling;
                }
                if (data != null) data.ChildrenCount = childCount;
            }
            catch (ElementNotAvailableException)
            {
                limitations.Add("Element became unavailable during traversal");
            }
            catch (Exception ex)
            {
                limitations.Add("Child traversal error: " + ex.Message);
            }
        }

        private static ElementData ExtractElementData(AutomationElement el, string parentId)
        {
            try
            {
                ElementData d = new ElementData();
                _elementCounter++;

                string autoId = "";
                try { autoId = el.Current.AutomationId ?? ""; } catch { }
                d.AutomationId = autoId;
                d.Id = !string.IsNullOrEmpty(autoId) ? autoId + "_" + _elementCounter : "el_" + _elementCounter;
                d.ParentId = parentId;

                try
                {
                    ControlType ct = el.Current.ControlType;
                    d.Type = (ct != null && ct.ProgrammaticName != null) ? ct.ProgrammaticName.Replace("ControlType.", "") : "Unknown";
                }
                catch
                {
                    d.Type = "Unknown";
                }

                try { d.Name = el.Current.Name ?? ""; } catch { d.Name = ""; }
                try { d.ClassName = el.Current.ClassName ?? ""; } catch { d.ClassName = ""; }
                try { d.IsEnabled = el.Current.IsEnabled; } catch { d.IsEnabled = true; }
                try { d.IsOffscreen = el.Current.IsOffscreen; } catch { d.IsOffscreen = false; }
                try { d.HasKeyboardFocus = el.Current.HasKeyboardFocus; } catch { d.HasKeyboardFocus = false; }
                try { d.IsPassword = el.Current.IsPassword; } catch { d.IsPassword = false; }

                // Cache live AutomationElement reference for hybrid native action execution
                _elementCache[d.Id] = el;

                try
                {
                    System.Windows.Rect r = el.Current.BoundingRectangle;
                    if (!r.IsEmpty)
                    {
                        d.X = (int)r.X;
                        d.Y = (int)r.Y;
                        d.Width = (int)r.Width;
                        d.Height = (int)r.Height;
                    }
                }
                catch { }

                // Inspect common readable control patterns
                List<string> patternNames = new List<string>();

                // 1. TextPattern (Documents, rich text, editor views) - check FIRST for comprehensive document content
                object tpObj;
                if (el.TryGetCurrentPattern(TextPattern.Pattern, out tpObj))
                {
                    patternNames.Add("Text");
                    try
                    {
                        TextPattern tp = (TextPattern)tpObj;
                        string txt = tp.DocumentRange.GetText(8000) ?? "";
                        if (!string.IsNullOrEmpty(txt))
                        {
                            d.Value = txt;
                            if (d.Type == "Document" || d.ClassName.Contains("editor") || d.ClassName.Contains("monaco") || d.ClassName.Contains("view-line"))
                            {
                                d.Category = "document-content";
                            }
                        }
                    }
                    catch { }
                }

                // 2. ValuePattern (Edit controls, inputs)
                object vpObj;
                if (el.TryGetCurrentPattern(ValuePattern.Pattern, out vpObj))
                {
                    patternNames.Add("Value");
                    try
                    {
                        ValuePattern vp = (ValuePattern)vpObj;
                        if (string.IsNullOrEmpty(d.Value))
                        {
                            d.Value = vp.Current.Value ?? "";
                        }
                        d.IsReadOnly = vp.Current.IsReadOnly;
                    }
                    catch { }
                }

                // 3. TogglePattern (Checkboxes, switches)
                object tgObj;
                if (el.TryGetCurrentPattern(TogglePattern.Pattern, out tgObj))
                {
                    patternNames.Add("Toggle");
                    try
                    {
                        TogglePattern tg = (TogglePattern)tgObj;
                        d.ToggleState = tg.Current.ToggleState.ToString();
                    }
                    catch { }
                }

                // 4. SelectionItemPattern (Tabs, list items, radio buttons)
                object spObj;
                if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out spObj))
                {
                    patternNames.Add("SelectionItem");
                    try
                    {
                        SelectionItemPattern sp = (SelectionItemPattern)spObj;
                        d.IsSelected = sp.Current.IsSelected;
                    }
                    catch { }
                }

                // 5. RangeValuePattern (Sliders, progress bars)
                object rpObj;
                if (el.TryGetCurrentPattern(RangeValuePattern.Pattern, out rpObj))
                {
                    patternNames.Add("RangeValue");
                    try
                    {
                        RangeValuePattern rp = (RangeValuePattern)rpObj;
                        d.RangeValue = rp.Current.Value;
                        d.RangeMax = rp.Current.Maximum;
                    }
                    catch { }
                }

                // Record pattern list
                d.Patterns = patternNames;

                return d;
            }
            catch (ElementNotAvailableException)
            {
                return null;
            }
            catch
            {
                return null;
            }
        }

        private static WindowInfo GetWindowInfo(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return null;

            WindowInfo win = new WindowInfo();
            win.Hwnd = hwnd.ToInt64();

            StringBuilder sb = new StringBuilder(512);
            GetWindowText(hwnd, sb, 512);
            win.Title = sb.ToString();

            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            win.ProcessId = (int)pid;

            try
            {
                Process proc = Process.GetProcessById((int)pid);
                win.ProcessName = proc.ProcessName;
                try
                {
                    ProcessModule mod = proc.MainModule;
                    win.ExecutablePath = mod != null ? (mod.FileName ?? "") : "";
                }
                catch { }
            }
            catch
            {
                win.ProcessName = "Unknown";
            }

            win.IsVisible = IsWindowVisible(hwnd);
            win.IsMinimized = IsIconic(hwnd);
            win.IsMaximized = IsZoomed(hwnd);
            win.IsElevated = CheckProcessElevated(pid, win.ProcessName);

            RECT r = new RECT();
            bool hasBounds = false;
            if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) == 0)
            {
                win.X = r.Left;
                win.Y = r.Top;
                win.Width = r.Right - r.Left;
                win.Height = r.Bottom - r.Top;
                hasBounds = true;
            }
            else if (GetWindowRect(hwnd, out r))
            {
                win.X = r.Left;
                win.Y = r.Top;
                win.Width = r.Right - r.Left;
                win.Height = r.Bottom - r.Top;
                hasBounds = true;
            }

            win.IsFullscreen = hasBounds && IsWindowFullscreen(hwnd, r, win.IsVisible, win.IsMinimized, win.IsMaximized);

            return win;
        }

        private static bool CheckProcessElevated(uint pid, string processName)
        {
            if (pid == 0) return false;
            try
            {
                string pn = (processName ?? "").ToLowerInvariant();
                if (pn == "consent" || pn == "credentialuibroker" || pn == "taskmgr" || pn == "regedit" || pn == "mmc")
                {
                    return true;
                }
                IntPtr hProc = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
                if (hProc == IntPtr.Zero)
                {
                    int err = Marshal.GetLastWin32Error();
                    // ERROR_ACCESS_DENIED (5) for an existing process usually means elevated / PPL protected process
                    return err == 5;
                }
                try
                {
                    IntPtr hToken = IntPtr.Zero;
                    if (!OpenProcessToken(hProc, TOKEN_QUERY, out hToken))
                    {
                        int err = Marshal.GetLastWin32Error();
                        return err == 5;
                    }
                    try
                    {
                        int elevated = 0;
                        int retLen = 0;
                        if (GetTokenInformation(hToken, TokenElevation, out elevated, 4, out retLen))
                        {
                            return elevated != 0;
                        }
                    }
                    finally
                    {
                        CloseHandle(hToken);
                    }
                }
                finally
                {
                    CloseHandle(hProc);
                }
            }
            catch { }
            return false;
        }

        #region Hybrid OS & UIA Action Execution

        private static bool IsEscapeDown()
        {
            return (GetAsyncKeyState(VK_ESCAPE) & 0x8000) != 0;
        }

        private static void MovePointerAbsolute(int physX, int physY)
        {
            int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            int vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            int vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            if (vw <= 1) vw = 1920;
            if (vh <= 1) vh = 1080;

            double normX = ((double)(physX - vx) * 65535.0) / (double)(vw - 1);
            double normY = ((double)(physY - vy) * 65535.0) / (double)(vh - 1);
            int ax = (int)Math.Round(Math.Max(0, Math.Min(65535, normX)));
            int ay = (int)Math.Round(Math.Max(0, Math.Min(65535, normY)));

            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].u.mi.dx = ax;
            inp[0].u.mi.dy = ay;
            inp[0].u.mi.dwFlags = MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK;
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));

            // Guarantee cursor arrival on all DPI / multi-monitor setups
            POINT cur;
            if (GetCursorPos(out cur))
            {
                if (Math.Abs(cur.X - physX) > 4 || Math.Abs(cur.Y - physY) > 4)
                {
                    SetCursorPos(physX, physY);
                }
            }
        }

        private static void MovePointerSmooth(int targetX, int targetY)
        {
            POINT start;
            if (GetCursorPos(out start))
            {
                double dx = targetX - start.X;
                double dy = targetY - start.Y;
                double dist = Math.Sqrt(dx * dx + dy * dy);
                if (dist > 24.0)
                {
                    int steps = Math.Max(4, Math.Min(8, (int)Math.Round(dist / 140.0) + 3));
                    for (int i = 1; i < steps; i++)
                    {
                        if (IsEscapeDown()) return;
                        double t = (double)i / (double)steps;
                        double ease = 1.0 - (1.0 - t) * (1.0 - t);
                        int ix = (int)Math.Round(start.X + dx * ease);
                        int iy = (int)Math.Round(start.Y + dy * ease);
                        MovePointerAbsolute(ix, iy);
                        Thread.Sleep(12);
                    }
                }
            }
            if (!IsEscapeDown())
            {
                MovePointerAbsolute(targetX, targetY);
            }
        }

        private static void SendMouseClickAt(int physX, int physY, string button, bool doubleClick)
        {
            MovePointerSmooth(physX, physY);
            if (IsEscapeDown()) return;
            Thread.Sleep(55);

            uint downFlag = MOUSEEVENTF_LEFTDOWN;
            uint upFlag = MOUSEEVENTF_LEFTUP;
            if (button == "right") { downFlag = MOUSEEVENTF_RIGHTDOWN; upFlag = MOUSEEVENTF_RIGHTUP; }
            else if (button == "middle") { downFlag = MOUSEEVENTF_MIDDLEDOWN; upFlag = MOUSEEVENTF_MIDDLEUP; }

            int clicks = doubleClick ? 2 : 1;
            for (int c = 0; c < clicks; c++)
            {
                if (IsEscapeDown()) return;
                INPUT[] downInp = new INPUT[1];
                downInp[0].type = INPUT_MOUSE;
                downInp[0].u.mi.dwFlags = downFlag;
                SendInput(1, downInp, Marshal.SizeOf(typeof(INPUT)));

                Thread.Sleep(25);

                INPUT[] upInp = new INPUT[1];
                upInp[0].type = INPUT_MOUSE;
                upInp[0].u.mi.dwFlags = upFlag;
                SendInput(1, upInp, Marshal.SizeOf(typeof(INPUT)));

                if (c + 1 < clicks) Thread.Sleep(55);
            }
        }

        private static void SendVirtualKey(ushort vk, bool keyUp, bool extended)
        {
            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_KEYBOARD;
            inp[0].u.ki.wVk = vk;
            inp[0].u.ki.dwFlags = (keyUp ? KEYEVENTF_KEYUP : 0u) | (extended ? KEYEVENTF_EXTENDEDKEY : 0u);
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));
        }

        private static void SendUnicodeText(string text, out bool abortedByEsc)
        {
            abortedByEsc = false;
            if (string.IsNullOrEmpty(text)) return;

            for (int i = 0; i < text.Length; i++)
            {
                if ((i % 4 == 0) && IsEscapeDown())
                {
                    abortedByEsc = true;
                    return;
                }
                char ch = text[i];
                if (ch == '\r') continue;
                if (ch == '\n')
                {
                    SendVirtualKey((ushort)VK_RETURN, false, false);
                    SendVirtualKey((ushort)VK_RETURN, true, false);
                    Thread.Sleep(8);
                    continue;
                }
                INPUT[] inp = new INPUT[2];
                inp[0].type = INPUT_KEYBOARD;
                inp[0].u.ki.wVk = 0;
                inp[0].u.ki.wScan = (ushort)ch;
                inp[0].u.ki.dwFlags = KEYEVENTF_UNICODE;

                inp[1].type = INPUT_KEYBOARD;
                inp[1].u.ki.wVk = 0;
                inp[1].u.ki.wScan = (ushort)ch;
                inp[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;

                SendInput(2, inp, Marshal.SizeOf(typeof(INPUT)));
                Thread.Sleep(6);
            }
        }

        private static ushort MapKeyNameToVk(string key, out bool extended)
        {
            extended = false;
            string k = (key ?? "").Trim().ToLowerInvariant();
            if (k == "ctrl" || k == "control") return (ushort)VK_CONTROL;
            if (k == "shift") return (ushort)VK_SHIFT;
            if (k == "alt") return (ushort)VK_MENU;
            if (k == "tab") return 0x09;
            if (k == "enter" || k == "return") return 0x0D;
            if (k == "esc" || k == "escape") return 0x1B;
            if (k == "space") return 0x20;
            if (k == "backspace" || k == "back") return 0x08;
            if (k == "delete" || k == "del") { extended = true; return 0x2E; }
            if (k == "home") { extended = true; return 0x24; }
            if (k == "end") { extended = true; return 0x23; }
            if (k == "pageup" || k == "pgup") { extended = true; return 0x21; }
            if (k == "pagedown" || k == "pgdn") { extended = true; return 0x22; }
            if (k == "left") { extended = true; return 0x25; }
            if (k == "up") { extended = true; return 0x26; }
            if (k == "right") { extended = true; return 0x27; }
            if (k == "down") { extended = true; return 0x28; }
            if (k.Length == 1)
            {
                char c = char.ToUpperInvariant(k[0]);
                if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return (ushort)c;
            }
            if (k.StartsWith("f") && k.Length <= 3)
            {
                int fn;
                if (int.TryParse(k.Substring(1), out fn) && fn >= 1 && fn <= 12)
                {
                    return (ushort)(0x70 + (fn - 1));
                }
            }
            return 0;
        }

        private static void HandleActClick(int reqId, string json)
        {
            if (IsEscapeDown())
            {
                SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                return;
            }
            string rawId = ExtractString(json, "rawId", "");
            int x = ExtractInt(json, "x", int.MinValue);
            int y = ExtractInt(json, "y", int.MinValue);
            string button = ExtractString(json, "button", "left").ToLowerInvariant();
            bool dbl = ExtractBool(json, "double", false);
            bool preferNative = ExtractBool(json, "preferNative", false);
            long targetHwnd = ExtractLong(json, "hwnd", 0);

            AutomationElement cachedEl = null;
            if (!string.IsNullOrEmpty(rawId)) _elementCache.TryGetValue(rawId, out cachedEl);

            if (cachedEl != null)
            {
                try
                {
                    if (cachedEl.Current.IsPassword)
                    {
                        SendResponse(reqId, false, "{\"error\":\"blocked_password_field\"}");
                        return;
                    }
                    // Refresh live center coordinates from element if alive and finite within virtual screen
                    System.Windows.Rect br = cachedEl.Current.BoundingRectangle;
                    if (!br.IsEmpty && !double.IsNaN(br.X) && !double.IsNaN(br.Y) &&
                        !double.IsInfinity(br.X) && !double.IsInfinity(br.Y) &&
                        !double.IsNaN(br.Width) && !double.IsNaN(br.Height) &&
                        br.Width >= 2 && br.Height >= 2)
                    {
                        int rx = (int)Math.Round(br.X + br.Width * 0.5);
                        int ry = (int)Math.Round(br.Y + br.Height * 0.5);
                        int vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
                        int vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
                        int vw = GetSystemMetrics(SM_CXVIRTUALSCREEN);
                        int vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
                        if (vw <= 1) vw = 1920;
                        if (vh <= 1) vh = 1080;
                        if (rx >= vx && rx < vx + vw && ry >= vy && ry < vy + vh)
                        {
                            x = rx;
                            y = ry;
                        }
                    }
                }
                catch { cachedEl = null; }
            }

            if (targetHwnd != 0 && IsWindow(new IntPtr(targetHwnd)))
            {
                try { ForceFocusWindow(new IntPtr(targetHwnd)); } catch { }
            }

            bool hasCoords = (x != int.MinValue && y != int.MinValue);

            // Native UIA pattern execution only when explicitly preferred or when no physical coordinates exist.
            // Even when preferNative is requested, move the pointer to (x, y) first so hover states & visual cursor stay synced.
            if ((preferNative || !hasCoords) && cachedEl != null && button == "left" && !dbl)
            {
                try
                {
                    if (!cachedEl.Current.IsOffscreen && cachedEl.Current.IsEnabled)
                    {
                        if (hasCoords)
                        {
                            MovePointerSmooth(x, y);
                            if (IsEscapeDown())
                            {
                                SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                                return;
                            }
                            Thread.Sleep(40);
                        }
                        object pat;
                        if (cachedEl.TryGetCurrentPattern(InvokePattern.Pattern, out pat))
                        {
                            ((InvokePattern)pat).Invoke();
                            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"uia-native\",\"pattern\":\"Invoke\",\"x\":" + x + ",\"y\":" + y + "}");
                            return;
                        }
                        if (cachedEl.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pat))
                        {
                            ((SelectionItemPattern)pat).Select();
                            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"uia-native\",\"pattern\":\"SelectionItem\",\"x\":" + x + ",\"y\":" + y + "}");
                            return;
                        }
                        if (cachedEl.TryGetCurrentPattern(TogglePattern.Pattern, out pat))
                        {
                            ((TogglePattern)pat).Toggle();
                            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"uia-native\",\"pattern\":\"Toggle\",\"x\":" + x + ",\"y\":" + y + "}");
                            return;
                        }
                        if (cachedEl.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out pat))
                        {
                            ExpandCollapsePattern ecp = (ExpandCollapsePattern)pat;
                            if (ecp.Current.ExpandCollapseState == ExpandCollapseState.Collapsed) ecp.Expand();
                            else ecp.Collapse();
                            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"uia-native\",\"pattern\":\"ExpandCollapse\",\"x\":" + x + ",\"y\":" + y + "}");
                            return;
                        }
                    }
                }
                catch { /* Fall through to coordinate SendInput */ }
            }

            if (!hasCoords)
            {
                SendResponse(reqId, false, "{\"error\":\"missing_target_coordinates\"}");
                return;
            }

            SendMouseClickAt(x, y, button, dbl);
            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"os-sendinput\",\"x\":" + x + ",\"y\":" + y + "}");
        }

        private static void HandleActType(int reqId, string json)
        {
            if (IsEscapeDown())
            {
                SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                return;
            }
            string rawId = ExtractString(json, "rawId", "");
            int x = ExtractInt(json, "x", int.MinValue);
            int y = ExtractInt(json, "y", int.MinValue);
            string textB64 = ExtractString(json, "textB64", "");
            string text = "";
            if (!string.IsNullOrEmpty(textB64))
            {
                try { text = Encoding.UTF8.GetString(Convert.FromBase64String(textB64)); } catch { text = ""; }
            }
            else
            {
                text = ExtractString(json, "text", "");
            }
            bool clearFirst = ExtractBool(json, "clearFirst", false);
            bool pressEnter = ExtractBool(json, "pressEnter", false);
            bool usePaste = ExtractBool(json, "usePaste", false);
            long targetHwnd = ExtractLong(json, "hwnd", 0);

            AutomationElement cachedEl = null;
            if (!string.IsNullOrEmpty(rawId)) _elementCache.TryGetValue(rawId, out cachedEl);

            if (cachedEl != null)
            {
                try
                {
                    if (cachedEl.Current.IsPassword)
                    {
                        SendResponse(reqId, false, "{\"error\":\"blocked_password_field\"}");
                        return;
                    }
                    System.Windows.Rect br = cachedEl.Current.BoundingRectangle;
                    if (!br.IsEmpty && br.Width > 0 && br.Height > 0)
                    {
                        x = (int)Math.Round(br.X + br.Width * 0.5);
                        y = (int)Math.Round(br.Y + br.Height * 0.5);
                    }
                }
                catch { cachedEl = null; }
            }

            if (targetHwnd != 0 && IsWindow(new IntPtr(targetHwnd)))
            {
                try { ForceFocusWindow(new IntPtr(targetHwnd)); } catch { }
            }

            // Focus target: try UIA SetFocus first, then coordinate click to ensure web/electron inputs receive caret
            bool focusedNative = false;
            if (cachedEl != null)
            {
                try { cachedEl.SetFocus(); focusedNative = true; Thread.Sleep(30); } catch { }
            }
            if (x != int.MinValue && y != int.MinValue)
            {
                SendMouseClickAt(x, y, "left", false);
                Thread.Sleep(35);
            }
            else if (!focusedNative)
            {
                SendResponse(reqId, false, "{\"error\":\"cannot_focus_element\"}");
                return;
            }

            if (clearFirst)
            {
                SendVirtualKey((ushort)VK_CONTROL, false, false);
                SendVirtualKey((ushort)'A', false, false);
                SendVirtualKey((ushort)'A', true, false);
                SendVirtualKey((ushort)VK_CONTROL, true, false);
                Thread.Sleep(20);
                SendVirtualKey((ushort)VK_BACK, false, false);
                SendVirtualKey((ushort)VK_BACK, true, false);
                Thread.Sleep(25);
            }

            string method = "os-unicode-sendinput";
            if (usePaste)
            {
                // Clipboard already populated safely by Node/Electron main process
                SendVirtualKey((ushort)VK_CONTROL, false, false);
                SendVirtualKey((ushort)'V', false, false);
                SendVirtualKey((ushort)'V', true, false);
                SendVirtualKey((ushort)VK_CONTROL, true, false);
                Thread.Sleep(35);
                method = "clipboard-paste";
            }
            else
            {
                bool aborted;
                SendUnicodeText(text, out aborted);
                if (aborted)
                {
                    SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                    return;
                }
            }

            if (pressEnter && !IsEscapeDown())
            {
                Thread.Sleep(25);
                SendVirtualKey((ushort)VK_RETURN, false, false);
                SendVirtualKey((ushort)VK_RETURN, true, false);
            }

            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"" + method + "\",\"x\":" + x + ",\"y\":" + y + ",\"length\":" + text.Length + "}");
        }

        private static void HandleActHotkey(int reqId, string json)
        {
            if (IsEscapeDown())
            {
                SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                return;
            }
            string combo = ExtractString(json, "keys", "").Trim().ToLowerInvariant();
            if (string.IsNullOrEmpty(combo))
            {
                SendResponse(reqId, false, "{\"error\":\"empty_hotkey\"}");
                return;
            }

            string[] parts = combo.Split(new char[] { '+' }, StringSplitOptions.RemoveEmptyEntries);
            List<ushort> mods = new List<ushort>();
            List<bool> modExt = new List<bool>();
            ushort mainVk = 0;
            bool mainExt = false;

            bool hasAlt = false, hasCtrl = false, hasWin = false, hasF4 = false, hasDel = false, hasEsc = false;
            for (int i = 0; i < parts.Length; i++)
            {
                string p = parts[i].Trim();
                if (p == "win" || p == "meta" || p == "super" || p == "cmd" || p == "lwin" || p == "rwin") hasWin = true;
                if (p == "alt") hasAlt = true;
                if (p == "ctrl" || p == "control") hasCtrl = true;
                if (p == "f4") hasF4 = true;
                if (p == "del" || p == "delete") hasDel = true;
                if (p == "esc" || p == "escape") hasEsc = true;

                bool ext;
                ushort vk = MapKeyNameToVk(p, out ext);
                if (vk == 0)
                {
                    SendResponse(reqId, false, "{\"error\":\"unsupported_key:" + EscapeJson(p) + "\"}");
                    return;
                }
                if (vk == VK_CONTROL || vk == VK_SHIFT || vk == VK_MENU)
                {
                    mods.Add(vk);
                    modExt.Add(ext);
                }
                else
                {
                    mainVk = vk;
                    mainExt = ext;
                }
            }

            // Defense-in-depth hard blocklist in native layer
            if (hasWin || (hasAlt && hasF4) || (hasCtrl && hasAlt && hasDel) || (hasCtrl && hasEsc))
            {
                SendResponse(reqId, false, "{\"error\":\"blocked_system_hotkey\"}");
                return;
            }

            for (int i = 0; i < mods.Count; i++) SendVirtualKey(mods[i], false, modExt[i]);
            if (mainVk != 0)
            {
                Thread.Sleep(15);
                SendVirtualKey(mainVk, false, mainExt);
                Thread.Sleep(15);
                SendVirtualKey(mainVk, true, mainExt);
            }
            for (int i = mods.Count - 1; i >= 0; i--) SendVirtualKey(mods[i], true, modExt[i]);

            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"os-sendinput\",\"keys\":\"" + EscapeJson(combo) + "\"}");
        }

        private static void HandleActScroll(int reqId, string json)
        {
            if (IsEscapeDown())
            {
                SendResponse(reqId, false, "{\"error\":\"aborted_by_escape\",\"aborted\":true}");
                return;
            }
            int x = ExtractInt(json, "x", int.MinValue);
            int y = ExtractInt(json, "y", int.MinValue);
            string direction = ExtractString(json, "direction", "down").ToLowerInvariant();
            int amount = ExtractInt(json, "amount", 3);
            if (amount < 1) amount = 1;
            if (amount > 20) amount = 20;

            if (x != int.MinValue && y != int.MinValue)
            {
                MovePointerSmooth(x, y);
                Thread.Sleep(25);
            }

            uint flag = (direction == "left" || direction == "right") ? MOUSEEVENTF_HWHEEL : MOUSEEVENTF_WHEEL;
            int sign = (direction == "up" || direction == "right") ? 1 : -1;
            int delta = sign * 120 * amount;

            INPUT[] inp = new INPUT[1];
            inp[0].type = INPUT_MOUSE;
            inp[0].u.mi.mouseData = unchecked((uint)delta);
            inp[0].u.mi.dwFlags = flag;
            SendInput(1, inp, Marshal.SizeOf(typeof(INPUT)));

            SendResponse(reqId, true, "{\"ok\":true,\"method\":\"os-sendinput\",\"direction\":\"" + EscapeJson(direction) + "\",\"amount\":" + amount + ",\"x\":" + x + ",\"y\":" + y + "}");
        }

        #endregion

        private static bool IsWindowFullscreen(IntPtr hwnd, RECT winRect, bool isVisible, bool isMinimized, bool isMaximized)
        {
            try
            {
                if (hwnd == IntPtr.Zero || !isVisible || isMinimized || IsDesktopWindow(hwnd)) return false;
                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, 64);
                string c = cls.ToString();
                if (c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return false;

                IntPtr hMon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
                if (hMon == IntPtr.Zero) return false;
                MONITORINFO mi = new MONITORINFO();
                mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
                if (!GetMonitorInfo(hMon, ref mi)) return false;

                RECT rawRect;
                if (!GetWindowRect(hwnd, out rawRect)) rawRect = winRect;

                bool covers = (winRect.Left <= mi.rcMonitor.Left + 2 && winRect.Top <= mi.rcMonitor.Top + 2 &&
                               winRect.Right >= mi.rcMonitor.Right - 2 && winRect.Bottom >= mi.rcMonitor.Bottom - 2)
                           || (rawRect.Left <= mi.rcMonitor.Left + 2 && rawRect.Top <= mi.rcMonitor.Top + 2 &&
                               rawRect.Right >= mi.rcMonitor.Right - 2 && rawRect.Bottom >= mi.rcMonitor.Bottom - 2);
                if (!covers) return false;

                bool workDiffers = Math.Abs(mi.rcWork.Bottom - mi.rcMonitor.Bottom) > 4 ||
                                   Math.Abs(mi.rcWork.Top - mi.rcMonitor.Top) > 4 ||
                                   Math.Abs(mi.rcWork.Left - mi.rcMonitor.Left) > 4 ||
                                   Math.Abs(mi.rcWork.Right - mi.rcMonitor.Right) > 4;
                int style = GetWindowLong(hwnd, GWL_STYLE);
                bool hasCaption = (style & WS_CAPTION) == WS_CAPTION;
                return workDiffers || !hasCaption || !isMaximized;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsTaskbarOrShellChromeWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            try
            {
                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, 64);
                string c = cls.ToString();
                return c == "Shell_TrayWnd"
                    || c == "Shell_SecondaryTrayWnd"
                    || c == "NotifyIconOverflowWindow"
                    || c == "TopLevelWindowForOverflowXamlIsland"
                    || c == "TaskListThumbnailWnd"
                    || c == "ForegroundStaging";
            }
            catch
            {
                return false;
            }
        }

        private class OpenWindowEntry
        {
            public long WindowId;
            public string ProcessName;
            public string Title;
            public bool IsMinimized;
            public bool IsActive;

            public string ToJson()
            {
                return "{\"windowId\":" + WindowId
                    + ",\"processName\":\"" + EscapeJson(ProcessName ?? "") + "\""
                    + ",\"title\":\"" + EscapeJson(Title ?? "") + "\""
                    + ",\"isMinimized\":" + (IsMinimized ? "true" : "false")
                    + ",\"isActive\":" + (IsActive ? "true" : "false") + "}";
            }
        }

        private static List<OpenWindowEntry> EnumerateOpenWindows(int maxCount, IntPtr activeHwnd)
        {
            List<OpenWindowEntry> list = new List<OpenWindowEntry>();
            EnumWindows(delegate(IntPtr hwnd, IntPtr l)
            {
                if (list.Count >= maxCount) return false;
                if (_selfHwnd != 0 && hwnd.ToInt64() == _selfHwnd) return true;
                if (!IsWindowVisible(hwnd)) return true;

                int ex = GetWindowLong(hwnd, GWL_EXSTYLE);
                if ((ex & WS_EX_TOOLWINDOW) != 0 || (ex & WS_EX_NOACTIVATE) != 0) return true;

                int cloaked;
                if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;

                if (IsTaskbarOrShellChromeWindow(hwnd) || IsDesktopWindow(hwnd)) return true;

                uint pid;
                GetWindowThreadProcessId(hwnd, out pid);
                if (_parentPid != 0 && pid == _parentPid) return true;

                int tLen = GetWindowTextLength(hwnd);
                if (tLen <= 0) return true;
                StringBuilder titleSb = new StringBuilder(Math.Min(tLen + 1, 256));
                GetWindowText(hwnd, titleSb, titleSb.Capacity);
                string title = titleSb.ToString().Trim();
                if (string.IsNullOrEmpty(title)) return true;

                bool minimized = IsIconic(hwnd);
                if (!minimized)
                {
                    RECT r;
                    if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                    {
                        if (!GetWindowRect(hwnd, out r)) return true;
                    }
                    if (r.Right - r.Left < 180 || r.Bottom - r.Top < 100) return true;
                }

                string procName = "";
                try { using (Process p = Process.GetProcessById((int)pid)) procName = p.ProcessName; } catch { }

                list.Add(new OpenWindowEntry
                {
                    WindowId = hwnd.ToInt64(),
                    ProcessName = procName,
                    Title = title.Length > 120 ? title.Substring(0, 117) + "..." : title,
                    IsMinimized = minimized,
                    IsActive = activeHwnd != IntPtr.Zero && hwnd == activeHwnd,
                });
                return true;
            }, IntPtr.Zero);

            return list;
        }

        private static bool ForceFocusWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero || !IsWindow(hwnd)) return false;
            try
            {
                if (IsIconic(hwnd))
                {
                    ShowWindow(hwnd, SW_RESTORE);
                    Thread.Sleep(40);
                }

                IntPtr fg = GetForegroundWindow();
                uint tmpPid1 = 0;
                uint tmpPid2 = 0;
                uint fgTid = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out tmpPid1) : 0;
                uint curTid = GetCurrentThreadId();
                uint targetTid = GetWindowThreadProcessId(hwnd, out tmpPid2);

                bool attachedFg = false;
                bool attachedTarget = false;
                try
                {
                    if (fgTid != 0 && fgTid != curTid) attachedFg = AttachThreadInput(curTid, fgTid, true);
                    if (targetTid != 0 && targetTid != curTid) attachedTarget = AttachThreadInput(curTid, targetTid, true);

                    BringWindowToTop(hwnd);
                    SetForegroundWindow(hwnd);
                }
                finally
                {
                    if (attachedTarget) AttachThreadInput(curTid, targetTid, false);
                    if (attachedFg) AttachThreadInput(curTid, fgTid, false);
                }

                if (GetForegroundWindow() != hwnd)
                {
                    SwitchToThisWindow(hwnd, true);
                }
                Thread.Sleep(60);
                return GetForegroundWindow() == hwnd || !IsIconic(hwnd);
            }
            catch
            {
                return false;
            }
        }

        private static void HandleFocusWindow(int reqId, string json)
        {
            long targetHwndVal = ExtractLong(json, "targetHwnd", 0);
            string query = ExtractString(json, "query", "").Trim();
            IntPtr matched = IntPtr.Zero;

            if (targetHwndVal != 0)
            {
                IntPtr h = new IntPtr(targetHwndVal);
                if (IsWindow(h) && !IsTaskbarOrShellChromeWindow(h)) matched = h;
            }

            if (matched == IntPtr.Zero && !string.IsNullOrEmpty(query))
            {
                string qLower = query.ToLowerInvariant();
                List<OpenWindowEntry> wins = EnumerateOpenWindows(24, GetForegroundWindow());
                int bestScore = -1;
                for (int i = 0; i < wins.Count; i++)
                {
                    OpenWindowEntry w = wins[i];
                    string proc = (w.ProcessName ?? "").ToLowerInvariant();
                    string title = (w.Title ?? "").ToLowerInvariant();
                    int score = 0;
                    if (proc == qLower) score += 100;
                    else if (proc.Contains(qLower) || qLower.Contains(proc) && proc.Length >= 3) score += 65;
                    if (title.Contains(qLower)) score += 85;
                    if (score > 0 && !w.IsMinimized) score += 10;
                    if (score > bestScore && score > 0)
                    {
                        bestScore = score;
                        matched = new IntPtr(w.WindowId);
                    }
                }
            }

            if (matched == IntPtr.Zero)
            {
                SendResponse(reqId, true, "{\"focused\":false,\"reason\":\"window_not_found\"}");
                return;
            }

            bool ok = ForceFocusWindow(matched);
            WindowInfo info = GetWindowInfo(matched);
            string winJson = info != null ? info.ToJson() : "null";
            SendResponse(reqId, true, "{\"focused\":" + (ok ? "true" : "false") + ",\"activeWindow\":" + winJson + "}");
        }

        private static IntPtr ResolveTargetHwnd(long requested)
        {
            if (requested != 0)
            {
                IntPtr h = new IntPtr(requested);
                if (IsWindow(h)) return h;
            }

            IntPtr fg = GetForegroundWindow();
            if (fg != IntPtr.Zero && IsWindow(fg))
            {
                if ((_selfHwnd != 0 && fg.ToInt64() == _selfHwnd) || IsTaskbarOrShellChromeWindow(fg))
                {
                    // Fall back to top visible application window
                }
                else if (_parentPid != 0)
                {
                    uint pid;
                    GetWindowThreadProcessId(fg, out pid);
                    if (pid != _parentPid) return fg;
                }
                else
                {
                    return fg;
                }
            }

            return GetTopVisibleWindow();
        }

        private static IntPtr GetTopVisibleWindow()
        {
            IntPtr top = IntPtr.Zero;
            EnumWindows(delegate(IntPtr hwnd, IntPtr l)
            {
                if (_selfHwnd != 0 && hwnd.ToInt64() == _selfHwnd) return true;
                if (!IsWindowVisible(hwnd) || IsIconic(hwnd)) return true;

                int ex = GetWindowLong(hwnd, GWL_EXSTYLE);
                if ((ex & WS_EX_TOOLWINDOW) != 0 || (ex & WS_EX_NOACTIVATE) != 0) return true;

                int cloaked;
                if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out cloaked, 4) == 0 && cloaked != 0) return true;

                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, 64);
                string c = cls.ToString();
                if (c == "Progman" || c == "WorkerW" || c == "Shell_TrayWnd" || c == "Shell_SecondaryTrayWnd") return true;

                if (_parentPid != 0)
                {
                    uint pid;
                    GetWindowThreadProcessId(hwnd, out pid);
                    if (pid == _parentPid) return true;
                }

                RECT r;
                if (DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, out r, Marshal.SizeOf(typeof(RECT))) != 0)
                {
                    if (!GetWindowRect(hwnd, out r)) return true;
                }

                if (r.Right - r.Left < 200 || r.Bottom - r.Top < 120) return true;

                top = hwnd;
                return false; // Stop on first visible top-level window
            }, IntPtr.Zero);

            return top;
        }

        private static int GetExplorerPid()
        {
            try
            {
                Process[] procs = Process.GetProcessesByName("explorer");
                if (procs != null && procs.Length > 0) return procs[0].Id;
            }
            catch { }
            return Process.GetCurrentProcess().Id;
        }

        public static IntPtr GetDesktopFolderViewHwnd()
        {
            IntPtr progman = FindWindow("Progman", null);
            IntPtr folderView = IntPtr.Zero;

            if (progman != IntPtr.Zero)
            {
                IntPtr shellView = FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
                if (shellView != IntPtr.Zero)
                {
                    folderView = FindWindowEx(shellView, IntPtr.Zero, "SysListView32", null);
                    if (folderView != IntPtr.Zero) return folderView;
                }
            }

            EnumWindows(delegate(IntPtr hwnd, IntPtr lParam)
            {
                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, 64);
                if (cls.ToString() == "WorkerW")
                {
                    IntPtr shellView = FindWindowEx(hwnd, IntPtr.Zero, "SHELLDLL_DefView", null);
                    if (shellView != IntPtr.Zero)
                    {
                        IntPtr fv = FindWindowEx(shellView, IntPtr.Zero, "SysListView32", null);
                        if (fv != IntPtr.Zero)
                        {
                            folderView = fv;
                            return false;
                        }
                    }
                }
                return true;
            }, IntPtr.Zero);

            return folderView;
        }

        public static IntPtr FindWebRendererHwnd(IntPtr parentHwnd)
        {
            if (parentHwnd == IntPtr.Zero) return IntPtr.Zero;
            IntPtr found = IntPtr.Zero;
            EnumChildWindows(parentHwnd, delegate(IntPtr hwnd, IntPtr lParam)
            {
                StringBuilder cls = new StringBuilder(64);
                GetClassName(hwnd, cls, 64);
                string c = cls.ToString();
                if (c == "Chrome_RenderWidgetHostHWND" || c == "MozillaContentWindowClass")
                {
                    found = hwnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        public static void WakeChromiumAccessibility(IntPtr rendererHwnd)
        {
            if (rendererHwnd == IntPtr.Zero) return;
            try
            {
                IntPtr result;
                SendMessageTimeout(rendererHwnd, WM_GETOBJECT, IntPtr.Zero, new IntPtr(OBJID_CLIENT), SMTO_ABORTIFHUNG, 1000, out result);
                Thread.Sleep(80);
            }
            catch { }
        }

        private static bool ContainsElement(List<ElementData> list, ElementData item)
        {
            if (item == null) return false;
            for (int i = 0; i < list.Count; i++)
            {
                ElementData e = list[i];
                if (e.Type == item.Type && e.Name == item.Name && e.X == item.X && e.Y == item.Y)
                {
                    return true;
                }
            }
            return false;
        }

        public static IntPtr GetTaskbarHwnd()
        {
            return FindWindow("Shell_TrayWnd", null);
        }

        public static bool IsDesktopWindow(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return false;
            StringBuilder cls = new StringBuilder(64);
            GetClassName(hwnd, cls, 64);
            string c = cls.ToString();
            return c == "Progman" || c == "WorkerW" || c == "SHELLDLL_DefView" || c == "SysListView32";
        }

        private static void SendResponse(int reqId, bool ok, string payload)
        {
            lock (_stdoutLock)
            {
                Console.WriteLine("{\"type\":\"response\",\"reqId\":" + reqId + ",\"ok\":" + (ok ? "true" : "false") + ",\"payload\":" + payload + "}");
                Console.Out.Flush();
            }
        }

        private static void SendEvent(string eventName, string dataJson)
        {
            lock (_stdoutLock)
            {
                Console.WriteLine("{\"type\":\"event\",\"name\":\"" + eventName + "\",\"data\":" + dataJson + "}");
                Console.Out.Flush();
            }
        }

        private static void Cleanup()
        {
            if (_msgThreadId != 0)
            {
                PostThreadMessage(_msgThreadId, WM_QUIT, IntPtr.Zero, IntPtr.Zero);
            }
        }

        #region Helper Classes
        public class WindowInfo
        {
            public long Hwnd;
            public string Title = "";
            public string ProcessName = "";
            public int ProcessId;
            public string ExecutablePath = "";
            public bool IsVisible;
            public bool IsMinimized;
            public bool IsMaximized;
            public bool IsFullscreen;
            public bool IsElevated;
            public int X, Y, Width, Height;

            public string ToJson()
            {
                return "{\"hwnd\":" + Hwnd +
                    ",\"windowId\":" + Hwnd +
                    ",\"title\":\"" + EscapeJson(Title) + "\"" +
                    ",\"processName\":\"" + EscapeJson(ProcessName) + "\"" +
                    ",\"processId\":" + ProcessId +
                    ",\"executablePath\":\"" + EscapeJson(ExecutablePath) + "\"" +
                    ",\"isVisible\":" + (IsVisible ? "true" : "false") +
                    ",\"isMinimized\":" + (IsMinimized ? "true" : "false") +
                    ",\"isMaximized\":" + (IsMaximized ? "true" : "false") +
                    ",\"isFullscreen\":" + (IsFullscreen ? "true" : "false") +
                    ",\"isElevated\":" + (IsElevated ? "true" : "false") +
                    ",\"bounds\":{\"x\":" + X + ",\"y\":" + Y + ",\"width\":" + Width + ",\"height\":" + Height + "}}";
            }
        }

        public class ElementData
        {
            public string Id = "";
            public string ParentId = null;
            public string Type = "";
            public string Name = "";
            public string Value = null;
            public string ClassName = "";
            public string AutomationId = "";
            public string Category = null;
            public bool IsEnabled = true;
            public bool IsOffscreen = false;
            public bool HasKeyboardFocus = false;
            public bool IsPassword = false;
            public int X, Y, Width, Height;
            public bool? IsReadOnly = null;
            public string ToggleState = null;
            public bool? IsSelected = null;
            public double? RangeValue = null;
            public double? RangeMax = null;
            public int ChildrenCount = 0;
            public List<string> Patterns = new List<string>();

            public string ToJson()
            {
                StringBuilder sb = new StringBuilder();
                sb.Append("{\"id\":\"").Append(EscapeJson(Id)).Append("\"");
                if (!string.IsNullOrEmpty(ParentId))
                    sb.Append(",\"parentId\":\"").Append(EscapeJson(ParentId)).Append("\"");
                sb.Append(",\"type\":\"").Append(EscapeJson(Type)).Append("\"")
                  .Append(",\"name\":\"").Append(EscapeJson(Name)).Append("\"");

                if (!string.IsNullOrEmpty(Category))
                    sb.Append(",\"category\":\"").Append(EscapeJson(Category)).Append("\"");

                if (Value != null)
                    sb.Append(",\"value\":\"").Append(EscapeJson(Value)).Append("\"");

                if (!string.IsNullOrEmpty(AutomationId))
                    sb.Append(",\"automationId\":\"").Append(EscapeJson(AutomationId)).Append("\"");

                if (!string.IsNullOrEmpty(ClassName))
                    sb.Append(",\"className\":\"").Append(EscapeJson(ClassName)).Append("\"");

                sb.Append(",\"visible\":").Append((!IsOffscreen && IsEnabled) ? "true" : "false")
                  .Append(",\"isOffscreen\":").Append(IsOffscreen ? "true" : "false")
                  .Append(",\"isEnabled\":").Append(IsEnabled ? "true" : "false")
                  .Append(",\"isFocused\":").Append(HasKeyboardFocus ? "true" : "false")
                  .Append(",\"isPassword\":").Append(IsPassword ? "true" : "false")
                  .Append(",\"bounds\":{\"x\":").Append(X).Append(",\"y\":").Append(Y)
                  .Append(",\"width\":").Append(Width).Append(",\"height\":").Append(Height).Append("}");

                if (IsReadOnly.HasValue)
                    sb.Append(",\"isReadOnly\":").Append(IsReadOnly.Value ? "true" : "false");

                if (ToggleState != null)
                    sb.Append(",\"toggleState\":\"").Append(EscapeJson(ToggleState)).Append("\"");

                if (IsSelected.HasValue)
                    sb.Append(",\"isSelected\":").Append(IsSelected.Value ? "true" : "false");

                if (RangeValue.HasValue)
                    sb.Append(",\"rangeValue\":").Append(RangeValue.Value);

                if (ChildrenCount > 0)
                    sb.Append(",\"childrenCount\":").Append(ChildrenCount);

                sb.Append(",\"patterns\":[");
                for (int i = 0; i < Patterns.Count; i++)
                {
                    if (i > 0) sb.Append(',');
                    sb.Append('"').Append(EscapeJson(Patterns[i])).Append('"');
                }
                sb.Append("]}");

                return sb.ToString();
            }
        }
        #endregion

        #region JSON Parser & Escaping Helpers
        public static string EscapeJson(string s)
        {
            if (string.IsNullOrEmpty(s)) return "";
            StringBuilder sb = new StringBuilder(s.Length + 4);
            foreach (char c in s)
            {
                switch (c)
                {
                    case '\\': sb.Append("\\\\"); break;
                    case '"': sb.Append("\\\""); break;
                    case '\b': sb.Append("\\b"); break;
                    case '\f': sb.Append("\\f"); break;
                    case '\n': sb.Append("\\n"); break;
                    case '\r': sb.Append("\\r"); break;
                    case '\t': sb.Append("\\t"); break;
                    default:
                        if (c < ' ')
                        {
                            sb.AppendFormat("\\u{0:x4}", (int)c);
                        }
                        else
                        {
                            sb.Append(c);
                        }
                        break;
                }
            }
            return sb.ToString();
        }

        private static string ExtractString(string json, string key, string fallback)
        {
            try
            {
                string pattern = "\"" + key + "\"\\s*:\\s*\"([^\"]*)\"";
                System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(json, pattern);
                return m.Success ? m.Groups[1].Value : fallback;
            }
            catch { return fallback; }
        }

        private static int ExtractInt(string json, string key, int fallback)
        {
            try
            {
                string pattern = "\"" + key + "\"\\s*:\\s*(-?\\d+)";
                System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(json, pattern);
                return m.Success ? int.Parse(m.Groups[1].Value) : fallback;
            }
            catch { return fallback; }
        }

        private static long ExtractLong(string json, string key, long fallback)
        {
            try
            {
                string pattern = "\"" + key + "\"\\s*:\\s*(-?\\d+)";
                System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(json, pattern);
                return m.Success ? long.Parse(m.Groups[1].Value) : fallback;
            }
            catch { return fallback; }
        }

        private static bool ExtractBool(string json, string key, bool fallback)
        {
            try
            {
                string pattern = "\"" + key + "\"\\s*:\\s*(true|false)";
                System.Text.RegularExpressions.Match m = System.Text.RegularExpressions.Regex.Match(json, pattern, System.Text.RegularExpressions.RegexOptions.IgnoreCase);
                return m.Success ? string.Equals(m.Groups[1].Value, "true", StringComparison.OrdinalIgnoreCase) : fallback;
            }
            catch { return fallback; }
        }
        #endregion
    }
}
