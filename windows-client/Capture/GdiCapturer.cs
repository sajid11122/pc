using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

namespace ScreenShareClient.Capture;

/// <summary>Fallback if Windows Graphics Capture fails to initialize on a PC.</summary>
public sealed class GdiCapturer : IScreenCapturer
{
    public string Name => "GDI (fallback)";
    public object Sync { get; } = new();
    public bool HasFrame { get; private set; }
    public int Width { get; private set; }
    public int Height { get; private set; }
    public byte[]? Buffer { get; private set; }
    private bool _running;

    public void Start() => _running = true;

    public void Pump()
    {
        if (!_running) return;
        var b = System.Windows.Forms.Screen.PrimaryScreen?.Bounds ?? new Rectangle(0, 0, 1920, 1080);
        using var bmp = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppArgb);
        using (var g = Graphics.FromImage(bmp)) g.CopyFromScreen(b.Left, b.Top, 0, 0, b.Size, CopyPixelOperation.SourceCopy);
        var bd = bmp.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        try
        {
            lock (Sync)
            {
                int need = b.Width * b.Height * 4;
                if (Buffer is null || Buffer.Length != need) Buffer = new byte[need];
                for (int y = 0; y < b.Height; y++)
                    Marshal.Copy(IntPtr.Add(bd.Scan0, y * bd.Stride), Buffer, y * b.Width * 4, b.Width * 4);
                Width = b.Width; Height = b.Height; HasFrame = true;
            }
        }
        finally { bmp.UnlockBits(bd); }
    }

    public void Stop() { _running = false; lock (Sync) { HasFrame = false; Buffer = null; } }
    public void Dispose() => Stop();
}
