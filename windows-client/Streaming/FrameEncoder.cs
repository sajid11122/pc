using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using ScreenShareClient.Capture;

namespace ScreenShareClient.Streaming;

/// <summary>Scales the latest captured frame to a fixed output size and encodes it as JPEG.</summary>
public sealed class FrameEncoder
{
    private readonly ImageCodecInfo _jpeg = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
    private readonly EncoderParameters _params;
    public int OutWidth { get; }
    public int OutHeight { get; }

    public FrameEncoder(int srcW, int srcH, int maxWidth, int quality)
    {
        double scale = Math.Min(1.0, (double)maxWidth / srcW);
        OutWidth = Math.Max(2, (int)(srcW * scale) & ~1);
        OutHeight = Math.Max(2, (int)(srcH * scale) & ~1);
        _params = new EncoderParameters(1);
        _params.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
    }

    public byte[]? Encode(IScreenCapturer cap)
    {
        Bitmap? src = null;
        try
        {
            lock (cap.Sync)
            {
                if (!cap.HasFrame || cap.Buffer is null) return null;
                src = new Bitmap(cap.Width, cap.Height, PixelFormat.Format32bppArgb);
                var bd = src.LockBits(new Rectangle(0, 0, cap.Width, cap.Height), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
                try
                {
                    int rowBytes = cap.Width * 4;
                    for (int y = 0; y < cap.Height; y++)
                        Marshal.Copy(cap.Buffer, y * rowBytes, IntPtr.Add(bd.Scan0, y * bd.Stride), rowBytes);
                }
                finally { src.UnlockBits(bd); }
            }

            using var dst = new Bitmap(OutWidth, OutHeight, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(dst))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(src, new Rectangle(0, 0, OutWidth, OutHeight));
            }
            using var ms = new MemoryStream(64 * 1024);
            dst.Save(ms, _jpeg, _params);
            return ms.ToArray();
        }
        finally { src?.Dispose(); }
    }
}
