namespace ScreenShareClient.Capture;

/// <summary>Holds the most recent frame as tightly packed BGRA (width*height*4). Access Buffer only inside lock(Sync).</summary>
public interface IScreenCapturer : IDisposable
{
    string Name { get; }
    object Sync { get; }
    bool HasFrame { get; }
    int Width { get; }
    int Height { get; }
    byte[]? Buffer { get; }
    void Start();
    void Stop();
    /// <summary>Called by the frame loop before each encode (GDI fallback grabs the screen here; WGC is event driven).</summary>
    void Pump();
}
