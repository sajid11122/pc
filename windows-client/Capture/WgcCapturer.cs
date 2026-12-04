using System.Runtime.InteropServices;
using Vortice.Direct3D;
using Vortice.Direct3D11;
using Vortice.DXGI;
using Windows.Graphics;
using Windows.Graphics.Capture;
using Windows.Graphics.DirectX;
using Windows.Graphics.DirectX.Direct3D11;
using WinRT;

namespace ScreenShareClient.Capture;

/// <summary>Primary-monitor capture using the Windows Graphics Capture API (Windows 10 1903+).
/// Windows draws a yellow border around the captured monitor on most versions - that is an extra OS-level indicator.</summary>
public sealed class WgcCapturer : IScreenCapturer
{
    // --- COM / WinRT interop declarations ---
    [ComImport, Guid("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IGraphicsCaptureItemInterop
    {
        IntPtr CreateForWindow([In] IntPtr window, [In] ref Guid iid);
        IntPtr CreateForMonitor([In] IntPtr monitor, [In] ref Guid iid);
    }

    [ComImport, Guid("A9B3D012-3DF2-4EE3-B8D1-8695F457D3C1"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IDirect3DDxgiInterfaceAccess
    {
        IntPtr GetInterface([In] ref Guid iid);
    }

    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }

    [DllImport("user32.dll")] private static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    [DllImport("d3d11.dll", EntryPoint = "CreateDirect3D11DeviceFromDXGIDevice", ExactSpelling = true)]
    private static extern int CreateDirect3D11DeviceFromDXGIDevice(IntPtr dxgiDevice, out IntPtr graphicsDevice);
    [DllImport("combase.dll", ExactSpelling = true)]
    private static extern int RoGetActivationFactory(IntPtr activatableClassId, [In] ref Guid iid, out IntPtr factory);
    [DllImport("combase.dll", ExactSpelling = true, CharSet = CharSet.Unicode)]
    private static extern int WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string src, int length, out IntPtr hstring);
    [DllImport("combase.dll", ExactSpelling = true)]
    private static extern int WindowsDeleteString(IntPtr hstring);

    private static readonly Guid IID_IGraphicsCaptureItemInterop = new("3628E81B-3CAC-4C60-B7F4-23CE0E0C3356");
    private static readonly Guid IID_IGraphicsCaptureItem = new("79C3F95B-31F7-4EC2-A464-632EF5D30760");
    private static readonly Guid IID_ID3D11Texture2D = new("6F15AAF2-D208-4E89-9AB4-489535D34F9C");

    public string Name => "Windows Graphics Capture";
    public object Sync { get; } = new();
    public bool HasFrame { get; private set; }
    public int Width { get; private set; }
    public int Height { get; private set; }
    public byte[]? Buffer { get; private set; }

    private ID3D11Device? _device;
    private ID3D11DeviceContext? _ctx;
    private IDirect3DDevice? _winrtDevice;
    private GraphicsCaptureItem? _item;
    private Direct3D11CaptureFramePool? _pool;
    private GraphicsCaptureSession? _session;
    private ID3D11Texture2D? _staging;
    private int _stagingW, _stagingH;
    private SizeInt32 _lastSize;
    private bool _running;

    public static bool IsSupported => GraphicsCaptureSession.IsSupported();

    public void Start()
    {
        if (!IsSupported) throw new NotSupportedException("Windows Graphics Capture ei Windows version e supported na (Windows 10 1903+ lagbe).");

        var hr = D3D11.D3D11CreateDevice(null, DriverType.Hardware, DeviceCreationFlags.BgraSupport, null, out _device);
        if (hr.Failure || _device is null)
        {
            hr = D3D11.D3D11CreateDevice(null, DriverType.Warp, DeviceCreationFlags.BgraSupport, null, out _device);
            if (hr.Failure || _device is null) throw new InvalidOperationException("Direct3D11 device toiri kora gelo na.");
        }
        _ctx = _device.ImmediateContext;

        using (var dxgi = _device.QueryInterface<IDXGIDevice>())
        {
            Marshal.ThrowExceptionForHR(CreateDirect3D11DeviceFromDXGIDevice(dxgi.NativePointer, out var raw));
            _winrtDevice = MarshalInterface<IDirect3DDevice>.FromAbi(raw);
            Marshal.Release(raw);
        }

        _item = CreateItemForPrimaryMonitor();
        _lastSize = _item.Size;
        _pool = Direct3D11CaptureFramePool.CreateFreeThreaded(_winrtDevice, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, _lastSize);
        _pool.FrameArrived += OnFrameArrived;
        _session = _pool.CreateCaptureSession(_item);
        _session.IsCursorCaptureEnabled = true;
        _running = true;
        _session.StartCapture();
    }

    private static GraphicsCaptureItem CreateItemForPrimaryMonitor()
    {
        const string cls = "Windows.Graphics.Capture.GraphicsCaptureItem";
        Marshal.ThrowExceptionForHR(WindowsCreateString(cls, cls.Length, out var hs));
        try
        {
            var iid = IID_IGraphicsCaptureItemInterop;
            Marshal.ThrowExceptionForHR(RoGetActivationFactory(hs, ref iid, out var factoryPtr));
            try
            {
                var interop = (IGraphicsCaptureItemInterop)Marshal.GetObjectForIUnknown(factoryPtr);
                var monitor = MonitorFromPoint(new POINT { X = 0, Y = 0 }, 1 /*MONITOR_DEFAULTTOPRIMARY*/);
                var itemIid = IID_IGraphicsCaptureItem;
                var itemPtr = interop.CreateForMonitor(monitor, ref itemIid);
                var item = MarshalInspectable<GraphicsCaptureItem>.FromAbi(itemPtr);
                Marshal.Release(itemPtr);
                return item;
            }
            finally { Marshal.Release(factoryPtr); }
        }
        finally { WindowsDeleteString(hs); }
    }

    private void OnFrameArrived(Direct3D11CaptureFramePool sender, object args)
    {
        if (!_running) return;
        try
        {
            using var frame = sender.TryGetNextFrame();
            if (frame is null || _ctx is null || _device is null) return;
            var size = frame.ContentSize;
            int w = size.Width, h = size.Height;
            if (w <= 0 || h <= 0) return;

            var access = frame.Surface.As<IDirect3DDxgiInterfaceAccess>();
            var texPtr = access.GetInterface(IID_ID3D11Texture2D);
            using var tex = new ID3D11Texture2D(texPtr);
            var desc = tex.Description;

            if (_staging is null || _stagingW != desc.Width || _stagingH != desc.Height)
            {
                _staging?.Dispose();
                desc.Usage = ResourceUsage.Staging;
                desc.BindFlags = BindFlags.None;
                desc.CPUAccessFlags = CpuAccessFlags.Read;
                desc.MiscFlags = ResourceOptionFlags.None;
                _staging = _device.CreateTexture2D(desc);
                _stagingW = desc.Width; _stagingH = desc.Height;
            }

            _ctx.CopyResource(_staging, tex);
            var map = _ctx.Map(_staging, 0, MapMode.Read, Vortice.Direct3D11.MapFlags.None);
            try
            {
                lock (Sync)
                {
                    var need = w * h * 4;
                    if (Buffer is null || Buffer.Length != need) Buffer = new byte[need];
                    Width = w; Height = h;
                    int rowBytes = w * 4;
                    for (int y = 0; y < h; y++)
                        Marshal.Copy(IntPtr.Add(map.DataPointer, y * (int)map.RowPitch), Buffer, y * rowBytes, rowBytes);
                    HasFrame = true;
                }
            }
            finally { _ctx.Unmap(_staging, 0); }

            if (size.Width != _lastSize.Width || size.Height != _lastSize.Height)
            {
                _lastSize = size;
                sender.Recreate(_winrtDevice!, DirectXPixelFormat.B8G8R8A8UIntNormalized, 2, size);
            }
        }
        catch { /* drop this frame; next one will retry */ }
    }

    public void Pump() { }

    public void Stop()
    {
        _running = false;
        try { if (_pool is not null) _pool.FrameArrived -= OnFrameArrived; } catch { }
        try { _session?.Dispose(); } catch { }
        try { _pool?.Dispose(); } catch { }
        _session = null; _pool = null; _item = null;
        _staging?.Dispose(); _staging = null;
        _ctx?.Dispose(); _ctx = null;
        _device?.Dispose(); _device = null;
        lock (Sync) { HasFrame = false; Buffer = null; }
    }

    public void Dispose() => Stop();
}
