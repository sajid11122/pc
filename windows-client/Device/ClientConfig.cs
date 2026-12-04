namespace ScreenShareClient.Device;

public sealed class ClientConfig
{
    public string ServerUrl { get; set; } = "";
    public string DeviceName { get; set; } = "AUTO";
    public bool AutoReconnect { get; set; } = true;
    public int Fps { get; set; } = 5;
    public int MaxWidth { get; set; } = 1280;
    public int JpegQuality { get; set; } = 60;
    public bool AllowInsecure { get; set; } = false;

    public static string DataDir => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "ScreenShareClient");

    public static ClientConfig Load()
    {
        var cfg = new ClientConfig();
        foreach (var name in new[] { ".env", "client.env", ".env.client" })
        {
            var path = Path.Combine(AppContext.BaseDirectory, name);
            if (!File.Exists(path)) continue;
            foreach (var raw in File.ReadAllLines(path))
            {
                var line = raw.Trim();
                if (line.Length == 0 || line.StartsWith('#')) continue;
                var i = line.IndexOf('=');
                if (i <= 0) continue;
                var k = line[..i].Trim().ToUpperInvariant();
                var v = line[(i + 1)..].Trim().Trim('"');
                switch (k)
                {
                    case "SERVER_URL": cfg.ServerUrl = v.TrimEnd('/'); break;
                    case "DEVICE_NAME": cfg.DeviceName = v; break;
                    case "AUTO_RECONNECT": cfg.AutoReconnect = !v.Equals("false", StringComparison.OrdinalIgnoreCase); break;
                    case "FPS": if (int.TryParse(v, out var f)) cfg.Fps = Math.Clamp(f, 1, 15); break;
                    case "MAX_WIDTH": if (int.TryParse(v, out var w)) cfg.MaxWidth = Math.Clamp(w, 320, 3840); break;
                    case "JPEG_QUALITY": if (int.TryParse(v, out var q)) cfg.JpegQuality = Math.Clamp(q, 20, 95); break;
                    case "ALLOW_INSECURE": cfg.AllowInsecure = v.Equals("true", StringComparison.OrdinalIgnoreCase); break;
                }
            }
            break;
        }
        if (cfg.ServerUrl.Contains("your-domain.com")) cfg.ServerUrl = "";
        return cfg;
    }
}
