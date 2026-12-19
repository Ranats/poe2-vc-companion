using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

// Only the game's client area. Never copy desktop pixels, even on failure.
class GameWindow {
    [StructLayout(LayoutKind.Sequential)]
    struct Rect { public int left, top, right, bottom; }
    [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

    static string Find(out IntPtr window) {
        string key = null;
        window = IntPtr.Zero;
        foreach (string name in new[]{"PathOfExileSteam","PathOfExile","PathOfExile_x64","PathOfExile_x64Steam"})
        foreach (Process p in Process.GetProcessesByName(name)) using (p) {
            if (p.MainWindowTitle != "Path of Exile 2") continue;
            if (key != null || new FileInfo(p.MainModule.FileName).Directory.Name != "Path of Exile 2")
                throw new InvalidOperationException();
            window = p.MainWindowHandle;
            uint pid;
            if (GetWindowThreadProcessId(window, out pid)==0 || pid!=p.Id ||
                !IsWindowVisible(window) || IsIconic(window)) throw new InvalidOperationException();
            key = p.Id+"-"+p.StartTime.ToUniversalTime().Ticks+"-"+window.ToInt64();
        }
        if (key==null) throw new InvalidOperationException();
        return key;
    }
    static int Main(string[] args) {
        try {
            SetProcessDPIAware();
            IntPtr window;
            string key = Find(out window);
            if (args.Length==0) { Console.Write(key); return 0; }
            Rect r;
            if (args.Length!=2 || key!=args[0] || !GetClientRect(window,out r) ||
                r.right<320 || r.bottom<180 || (long)r.right*r.bottom>35000000) return 1;
            int width = Math.Min(args[1]=="small"?640:1280,r.right);
            using (Bitmap raw = new Bitmap(r.right,r.bottom,PixelFormat.Format24bppRgb)) {
                using (Graphics g = Graphics.FromImage(raw)) {
                    IntPtr dc = g.GetHdc();
                    try { if (!PrintWindow(window,dc,3)) return 1; }
                    finally { g.ReleaseHdc(dc); }
                }
                if (Find(out window)!=key) return 1;
                using (Bitmap frame = new Bitmap(raw,width,width*r.bottom/r.right))
                using (MemoryStream data = new MemoryStream()) {
                    frame.Save(data,ImageFormat.Jpeg);
                    Console.Write(Convert.ToBase64String(data.ToArray()));
                }
            }
            return 0;
        } catch { return 1; }
    }
}
