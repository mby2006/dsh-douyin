using System;
using System.ComponentModel;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

// An owned top-level window that floats over the DeepSeek Harness panel area.
// The renderer sends geometry only. WebView2 owns its cookies and the site
// handles authentication directly.
//
// Hosting note: the panel is a real top-level window owned by the DeepSeek
// Harness window, not a WS_CHILD window inside it. Parenting a window into
// another process is fragile for input, focus and z-order, and it paints over
// the host's own dialogs. An owned window follows the host's z-order group,
// hides with it when minimised, and never reaches the taskbar or Alt+Tab.
internal static class DouyinView {
    const string Home = "https://www.douyin.com/";
    const int GWL_HWNDPARENT = -8;
    const uint EVENT_SYSTEM_MOVESIZESTART = 0x000A;
    const uint EVENT_SYSTEM_MOVESIZEEND = 0x000B;
    const uint WINEVENT_OUTOFCONTEXT = 0;
    const uint SWP_NOSIZE = 0x0001;
    const uint SWP_NOMOVE = 0x0002;
    const uint SWP_NOZORDER = 0x0004;
    const uint SWP_NOACTIVATE = 0x0010;
    const uint SWP_SHOWWINDOW = 0x0040;
    const uint SWP_HIDEWINDOW = 0x0080;

    static CoreWebView2Controller controller;
    static Form surface;
    static System.Windows.Forms.Timer layoutTimer;
    static IntPtr parent;
    static Rectangle bounds;
    // null before the first placement, Empty once hidden, otherwise screen coordinates.
    static Rectangle? positioned;
    static IntPtr moveSizeHook;
    static readonly WinEventProc moveSizeCallback = OnMoveSize;
    static bool movingOrSizing;
    static bool closing;
    static bool documentReady;
    static ulong? activeNavigation;
    static bool reloadRequested;
    static bool suspendPending;
    static bool? muteBeforePark;

    delegate void WinEventProc(IntPtr hook, uint type, IntPtr window, int objectId, int childId, uint threadId, uint eventTime);
    [DllImport("user32.dll", SetLastError = true)]
    static extern IntPtr SetWinEventHook(uint first, uint last, IntPtr module, WinEventProc callback, uint pid, uint threadId, uint flags);
    [DllImport("user32.dll")]
    static extern bool UnhookWinEvent(IntPtr hook);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    static extern IntPtr FindWindow(string windowClass, string title);
    [DllImport("user32.dll")]
    static extern uint GetWindowThreadProcessId(IntPtr window, out int pid);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr process, int flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool QueryInformationJobObject(IntPtr job, int infoClass, out uint value, int size, IntPtr length);
    [DllImport("user32.dll")]
    static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")]
    static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    static extern bool GetClientRect(IntPtr window, out NativeRect area);
    [DllImport("user32.dll")]
    static extern bool ClientToScreen(IntPtr window, ref POINT point);
    [DllImport("user32.dll", SetLastError = true)]
    static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr SetWindowLongPtrW(IntPtr window, int index, IntPtr value);
    [StructLayout(LayoutKind.Sequential)]
    struct NativeRect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct POINT { public int x, y; }

    static bool Site(string address) {
        Uri uri;
        return Uri.TryCreate(address, UriKind.Absolute, out uri) && uri.Scheme == "https"
            && (uri.IdnHost == "douyin.com" || uri.IdnHost.EndsWith(".douyin.com", StringComparison.OrdinalIgnoreCase));
    }

    // Appends one line to layout.log next to the profile. Placement bugs are invisible
    // from the panel side, so the numbers the renderer actually sent are worth keeping.
    // The panel reports its layout every few seconds, so the file is capped: past the
    // limit it simply starts over rather than growing without bound.
    const long NoteLimit = 256 * 1024;

    static void Note(string text) {
        try {
            var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DeepSeekHarness", "dsh-douyin");
            Directory.CreateDirectory(dir);
            var file = Path.Combine(dir, "layout.log");
            if (File.Exists(file) && new FileInfo(file).Length > NoteLimit) File.Delete(file);
            File.AppendAllText(file, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + text + "\r\n");
        } catch (Exception) { }
    }

    static void Finish(string error) {
        if (closing) return;
        closing = true;
        layoutTimer.Stop();
        if (error != null) {
            Console.WriteLine("error " + error.Replace('\n', ' ').Replace('\r', ' '));
            Environment.ExitCode = 1;
        }
        if (controller != null) {
            try { controller.Close(); } catch (Exception) { }
        }
        Application.ExitThread();
    }

    // The owner and the overlay are painted independently. Hide the overlay
    // during the native move/resize loop instead of chasing a moving surface.
    // Out-of-context WinEvents are delivered on this UI thread.
    static void OnMoveSize(IntPtr hook, uint type, IntPtr window, int objectId, int childId, uint threadId, uint eventTime) {
        if (window != parent || closing) return;
        movingOrSizing = type == EVENT_SYSTEM_MOVESIZESTART;
        Position();
        Note(movingOrSizing ? "owner move/resize start" : "owner move/resize end");
    }

    static void HidePanel() {
        if (positioned == Rectangle.Empty && !IsWindowVisible(surface.Handle)) return;
        controller.IsVisible = false;
        if (SetWindowPos(surface.Handle, IntPtr.Zero, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOZORDER | SWP_HIDEWINDOW))
            positioned = Rectangle.Empty;
    }

    // The renderer sends CSS pixels relative to the host's client area. The
    // screen origin is in this DPI-unaware process's virtualized coordinates.
    // Moving the host does not change the renderer's rectangle, so follow its
    // current screen position even between HTTP layout updates.
    static bool? reportedVisible;

    static void Position() {
        if (closing || controller == null) return;
        ApplyPosition();
        if (closing) return;
        // Report native visibility independently of document readiness. The timer
        // also detects owner minimization/restoration with unchanged CSS bounds.
        var visible = controller.IsVisible && IsWindowVisible(surface.Handle)
            && !IsIconic(parent) && IsWindowVisible(parent);
        if (reportedVisible == visible) return;
        reportedVisible = visible;
        Console.WriteLine(visible ? "visibility shown" : "visibility hidden");
    }

    static void ApplyPosition() {
        NativeRect area;
        if (!GetClientRect(parent, out area)) { Finish(null); return; }
        var clipped = Rectangle.Intersect(bounds, Rectangle.FromLTRB(0, 0, area.right, area.bottom));
        if (movingOrSizing || clipped.Width <= 0 || clipped.Height <= 0 || IsIconic(parent) || !IsWindowVisible(parent)) {
            HidePanel();
            return;
        }
        var origin = new POINT { x = clipped.X, y = clipped.Y };
        if (!ClientToScreen(parent, ref origin)) { Finish(null); return; }
        var target = new Rectangle(origin.x, origin.y, clipped.Width, clipped.Height);
        if (positioned == target && IsWindowVisible(surface.Handle)) return;
        if (!SetWindowPos(surface.Handle, IntPtr.Zero, target.X, target.Y, target.Width, target.Height,
            SWP_NOACTIVATE | SWP_NOZORDER | SWP_SHOWWINDOW)) return;
        if (!positioned.HasValue || positioned.Value.Size != target.Size)
            controller.Bounds = new Rectangle(Point.Empty, target.Size);
        controller.NotifyParentWindowPositionChanged();
        controller.IsVisible = true;
        positioned = target;
    }

    // Zero bounds from the client park the document. Geometry-only hides
    // (for example a window drag) never trigger this playback policy.
    static async void UpdateParkedView() {
        if (closing || controller == null) return;
        try {
            var view = controller.CoreWebView2;
            if (bounds.Width > 0 && bounds.Height > 0) {
                if (muteBeforePark.HasValue) {
                    view.IsMuted = muteBeforePark.Value;
                    muteBeforePark = null;
                }
                return;
            }
            if (!muteBeforePark.HasValue) {
                var wasMuted = view.IsMuted;
                view.IsMuted = true;
                muteBeforePark = wasMuted;
            }
            // WebView2 can decline suspension (e.g. active media). Keep the
            // current view alive and muted in that case, without page injection.
            if (!documentReady || controller.IsVisible || suspendPending || view.IsSuspended) return;
            suspendPending = true;
            try {
                await view.TrySuspendAsync();
                if (!closing && controller.IsVisible && view.IsSuspended) view.Resume();
            } finally { suspendPending = false; }
        } catch (Exception ex) {
            if (!closing) Note("park playback: " + ex.GetType().Name);
        }
    }

    static void Command(string line) {
        if (closing) return;
        if (line == null || line == "close") { Finish(null); return; }
        if (line == "reload") {
            if (controller == null || !documentReady) { Finish("No page is ready to reload."); return; }
            if (reloadRequested) return;
            reloadRequested = true;
            // If a site navigation is already running, let it finish rather
            // than interrupting it with a second top-level navigation.
            if (!activeNavigation.HasValue) {
                try { controller.CoreWebView2.Reload(); }
                catch (Exception ex) { Finish("Reload: " + ex.Message); }
            }
            return;
        }
        var parts = line.Split(' ');
        int x, y, w, h;
        if (parts.Length == 4 && Int32.TryParse(parts[0], out x) && Int32.TryParse(parts[1], out y)
            && Int32.TryParse(parts[2], out w) && Int32.TryParse(parts[3], out h)) {
            bounds = new Rectangle(x, y, w, h);
            Position();
            UpdateParkedView();
            NativeRect now;
            if (GetClientRect(parent, out now)) {
                Note("layout " + line + " parent=" + now.right + "x" + now.bottom +
                    " shown=" + (controller != null ? controller.IsVisible.ToString() : "none"));
            }
        }
    }

    static async void Start(string id) {
        string step = "Harness window";
        try {
            for (int i = 0; i < 40 && !closing; i++) {
                parent = FindWindow("Chrome_WidgetWin_1", "DSH Douyin " + id);
                if (parent != IntPtr.Zero) break;
                await Task.Delay(100);
            }
            if (closing) return;
            int pid;
            uint ownerThread = GetWindowThreadProcessId(parent, out pid);
            if (ownerThread == 0)
                throw new InvalidOperationException("Cannot locate the requesting DeepSeek Harness window.");
            var process = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
            if (process == IntPtr.Zero) throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot identify the desktop window owner.");
            try {
                int size = 32768;
                var image = new StringBuilder(size);
                if (!QueryFullProcessImageName(process, 0, image, ref size) ||
                    !String.Equals(Path.GetFileName(image.ToString()), "DeepSeek Harness.exe", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("Unexpected desktop window owner.");
            } finally { CloseHandle(process); }
            Console.WriteLine("attached");

            // Adopt the host window as owner so the panel tracks its z-order group
            // and disappears with it when the host is minimised.
            step = "panel surface";
            SetWindowLongPtrW(surface.Handle, GWL_HWNDPARENT, parent);
            moveSizeHook = SetWinEventHook(EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND,
                IntPtr.Zero, moveSizeCallback, (uint)pid, ownerThread, WINEVENT_OUTOFCONTEXT);
            if (moveSizeHook == IntPtr.Zero) Note("owner move/resize hook unavailable; using position polling");

            var profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DeepSeekHarness", "dsh-douyin", "WebView2");
            step = "WebView2 profile";
            // The renderer sandbox fails to initialise in some host environments and takes
            // the render process down before the first navigation, so it is switched off.
            // The GPU compositor is disabled as well: without it the page renders fine
            // offscreen but the surface never reaches the screen and the panel stays
            // black. The page is still confined to douyin.com by the NavigationStarting
            // allowlist below, and DevTools, downloads, permissions and external schemes
            // stay disabled.
            var env = await CoreWebView2Environment.CreateAsync(null, profile,
                new CoreWebView2EnvironmentOptions("--no-sandbox --disable-gpu"));
            if (closing) return;
            step = "WebView2 controller";
            // A panel torn down a moment ago can still hold the profile for a beat, which
            // surfaces as ERROR_BUSY. Retry that case instead of failing the whole panel.
            CoreWebView2Controller created = null;
            for (int attempt = 0; created == null; attempt++) {
                try {
                    created = await env.CreateCoreWebView2ControllerAsync(surface.Handle);
                } catch (Exception ex) {
                    if (attempt >= 4 || (uint)ex.HResult != 0x800700AA) throw;
                }
                if (created == null) {
                    await Task.Delay(500);
                    if (closing) return;
                }
            }
            controller = created;
            if (closing) { controller.Close(); return; }
            step = "WebView2 layout";
            Position();
            if (closing) return;
            layoutTimer.Start(); // only once the controller exists; running it during startup breaks creation
            step = "WebView2 settings";
            var view = controller.CoreWebView2;
            view.Settings.AreHostObjectsAllowed = false;
            view.Settings.IsWebMessageEnabled = false;
            view.Settings.AreDevToolsEnabled = false;
            view.Settings.AreDefaultContextMenusEnabled = false;
            view.PermissionRequested += (s, e) => { e.State = CoreWebView2PermissionState.Deny; };
            view.DownloadStarting += (s, e) => { e.Cancel = true; };
            view.LaunchingExternalUriScheme += (s, e) => { e.Cancel = true; };
            view.NavigationStarting += (s, e) => {
                e.Cancel = !Site(e.Uri);
                if (!e.Cancel) activeNavigation = e.NavigationId;
            };
            view.NewWindowRequested += (s, e) => { e.Handled = true; if (Site(e.Uri)) view.Navigate(e.Uri); };
            view.NavigationCompleted += (s, e) => {
                // A cancelled or superseded navigation must not acknowledge a newer one.
                if (activeNavigation != e.NavigationId) return;
                activeNavigation = null;
                bool notifyReady = !documentReady || reloadRequested;
                reloadRequested = false;
                if (e.IsSuccess) {
                    documentReady = true;
                    UpdateParkedView();
                    if (notifyReady) Console.WriteLine("ready");
                } else if (e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled ||
                           e.WebErrorStatus == CoreWebView2WebErrorStatus.ConnectionAborted) {
                    // A cancelled refresh keeps the existing page and unlocks the toolbar.
                    if (documentReady && notifyReady) Console.WriteLine("ready");
                } else Finish(e.WebErrorStatus.ToString());
            };
            view.ProcessFailed += (s, e) => {
                if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                    e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) Finish(e.ProcessFailedKind.ToString());
            };
            view.Navigate(Home);
        } catch (Exception ex) {
            var win32 = ex as Win32Exception;
            uint limits;
            QueryInformationJobObject(IntPtr.Zero, 4, out limits, 4, IntPtr.Zero);
            Finish(step + ": " + ex.Message + " (0x" + ex.HResult.ToString("X8") +
                (win32 == null ? "" : ", Win32 " + win32.NativeErrorCode) + ", UI limits " + limits + ")");
        }
    }

    [STAThread]
    static int Main(string[] args) {
        Guid id;
        if (args.Length != 1 || !Guid.TryParseExact(args[0], "D", out id)) return 2;
        Console.OutputEncoding = new UTF8Encoding(false);
        // Deliberately not DPI aware: calling SetProcessDpiAwarenessContext here makes
        // the WebView2 browser process fail to start, and controller creation then dies
        // with E_UNEXPECTED or ERROR_BUSY. The process stays DPI unaware, so Windows
        // virtualises its coordinates; the renderer therefore sends CSS pixels, which
        // line up with what a DPI unaware process sees.
        surface = new Form {
            FormBorderStyle = FormBorderStyle.None,
            ShowInTaskbar = false,
            StartPosition = FormStartPosition.Manual,
            Location = new Point(-32000, -32000), // off-screen until the first layout arrives
            Size = new Size(640, 480),
        };
        surface.CreateControl();
        var handle = surface.Handle; // force the handle so BeginInvoke works before the loop starts
        var reader = new Thread(() => {
            try {
                while (true) {
                    var line = Console.ReadLine();
                    surface.BeginInvoke(new Action(() => Command(line)));
                    if (line == null || line == "close") break;
                }
            } catch (InvalidOperationException) { }
        });
        reader.IsBackground = true;
        reader.Start();
        layoutTimer = new System.Windows.Forms.Timer { Interval = 33 };
        layoutTimer.Tick += (s, e) => Position();
        surface.Shown += (s, e) => Start(args[0]);
        Application.Run(surface);
        if (moveSizeHook != IntPtr.Zero) UnhookWinEvent(moveSizeHook);
        layoutTimer.Dispose();
        surface.Dispose();
        return Environment.ExitCode;
    }
}
