using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using ScreenShareClient.Device;

namespace ScreenShareClient.Streaming;

/// <summary>Authenticated (per-device token) WebSocket link to the server with automatic reconnect.</summary>
public sealed class ServerConnection : IDisposable
{
    private readonly ClientConfig _cfg;
    private readonly Credentials _cred;
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private ClientWebSocket? _ws;
    private CancellationTokenSource? _cts;
    private Task? _loop;
    private volatile bool _shareWanted;
    private int _w, _h, _fps;

    public event Action<string>? Status;
    public event Action<bool>? ConnectedChanged;
    public event Action<bool>? RecordingChanged;
    public event Action? StopRequested;
    public event Action? Unauthorized;

    public ServerConnection(ClientConfig cfg, Credentials cred) { _cfg = cfg; _cred = cred; }

    public bool IsConnected => _ws?.State == WebSocketState.Open;
    public string Address => _cred.Server;
    public string DeviceId => _cred.DeviceId;

    public static Uri BuildWsUri(string server)
    {
        var u = new UriBuilder(server);
        u.Scheme = u.Scheme == "https" ? "wss" : "ws";
        u.Path = "/ws/device";
        return u.Uri;
    }

    public static bool IsPrivateHost(string host)
    {
        if (host == "localhost" || host == "127.0.0.1" || host.EndsWith(".local")) return true;
        return host.StartsWith("192.168.") || host.StartsWith("10.") ||
               (host.StartsWith("172.") && int.TryParse(host.Split('.')[1], out var o) && o is >= 16 and <= 31);
    }

    public void Start()
    {
        _cts = new CancellationTokenSource();
        _loop = Task.Run(() => RunAsync(_cts.Token));
    }

    public void Stop()
    {
        try { _cts?.Cancel(); } catch { }
        try { _ws?.Abort(); } catch { }
    }

    private async Task RunAsync(CancellationToken ct)
    {
        int backoff = 2;
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await ConnectOnceAsync(ct);
                backoff = 2;
            }
            catch (OperationCanceledException) { break; }
            catch (Exception ex)
            {
                if (ex.Message.Contains("401"))
                {
                    Status?.Invoke("Server device ke chinte parche na (credential bondho/expired). Notun Enrollment Code lagbe.");
                    Unauthorized?.Invoke();
                    break;
                }
                Status?.Invoke("Connection error: " + ex.Message);
            }
            ConnectedChanged?.Invoke(false);
            RecordingChanged?.Invoke(false);
            if (!_cfg.AutoReconnect || ct.IsCancellationRequested) break;
            Status?.Invoke($"Reconnecting in {backoff}s…");
            try { await Task.Delay(backoff * 1000, ct); } catch { break; }
            backoff = Math.Min(30, backoff * 2);
        }
        ConnectedChanged?.Invoke(false);
    }

    private async Task ConnectOnceAsync(CancellationToken ct)
    {
        using var ws = new ClientWebSocket();
        ws.Options.SetRequestHeader("X-Device-Id", _cred.DeviceId);
        ws.Options.SetRequestHeader("Authorization", "Bearer " + _cred.Token);
        ws.Options.KeepAliveInterval = TimeSpan.FromSeconds(20);
        Status?.Invoke("Connecting…");
        await ws.ConnectAsync(BuildWsUri(_cred.Server), ct);
        _ws = ws;
        ConnectedChanged?.Invoke(true);
        Status?.Invoke("Connected");

        await SendJsonAsync(new
        {
            type = "hello",
            computerName = DeviceInfo.ComputerName(_cfg),
            username = DeviceInfo.UserName,
            osVersion = DeviceInfo.WindowsVersion,
            resolution = DeviceInfo.Resolution,
            clientVersion = "1.0.0",
        });
        if (_shareWanted) await SendJsonAsync(new { type = "share_start", width = _w, height = _h, fps = _fps });

        var buf = new byte[16 * 1024];
        using var ms = new MemoryStream();
        while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
        {
            ms.SetLength(0);
            WebSocketReceiveResult r;
            do
            {
                r = await ws.ReceiveAsync(buf, ct);
                if (r.MessageType == WebSocketMessageType.Close)
                {
                    try { await ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "", CancellationToken.None); } catch { }
                    return;
                }
                ms.Write(buf, 0, r.Count);
            } while (!r.EndOfMessage);
            if (r.MessageType == WebSocketMessageType.Text) Handle(Encoding.UTF8.GetString(ms.GetBuffer(), 0, (int)ms.Length));
        }
    }

    private void Handle(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            var type = doc.RootElement.GetProperty("type").GetString();
            switch (type)
            {
                case "recording": RecordingChanged?.Invoke(doc.RootElement.GetProperty("state").GetString() == "on"); break;
                case "stop_request": StopRequested?.Invoke(); break;
            }
        }
        catch { }
    }

    public void SetSharing(bool on, int w = 0, int h = 0, int fps = 5)
    {
        _shareWanted = on; _w = w; _h = h; _fps = fps;
        if (!IsConnected) return;
        _ = SendJsonAsync(on ? new { type = "share_start", width = w, height = h, fps } : (object)new { type = "share_stop" });
        if (!on) RecordingChanged?.Invoke(false);
    }

    private async Task SendJsonAsync(object obj)
    {
        var ws = _ws;
        if (ws is null || ws.State != WebSocketState.Open) return;
        var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(obj));
        await _sendLock.WaitAsync();
        try
        {
            using var to = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            await ws.SendAsync(bytes, WebSocketMessageType.Text, true, to.Token);
        }
        catch { }
        finally { _sendLock.Release(); }
    }

    /// <summary>Sends one JPEG frame. Returns false (frame dropped) when not connected or the link is busy.</summary>
    public async Task<bool> TrySendFrameAsync(byte[] jpeg)
    {
        var ws = _ws;
        if (ws is null || ws.State != WebSocketState.Open) return false;
        if (!await _sendLock.WaitAsync(0)) return false;
        try
        {
            using var to = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            await ws.SendAsync(jpeg, WebSocketMessageType.Binary, true, to.Token);
            return true;
        }
        catch { return false; }
        finally { _sendLock.Release(); }
    }

    public static async Task<Credentials> EnrollAsync(ClientConfig cfg, string server, string code)
    {
        using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        var body = JsonSerializer.Serialize(new
        {
            code,
            computerName = DeviceInfo.ComputerName(cfg),
            username = DeviceInfo.UserName,
            osVersion = DeviceInfo.WindowsVersion,
        });
        using var res = await http.PostAsync(server.TrimEnd('/') + "/api/enroll", new StringContent(body, Encoding.UTF8, "application/json"));
        var text = await res.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(text);
        if (!res.IsSuccessStatusCode)
            throw new InvalidOperationException(doc.RootElement.TryGetProperty("error", out var e) ? e.GetString() : $"HTTP {(int)res.StatusCode}");
        return new Credentials(server.TrimEnd('/'), doc.RootElement.GetProperty("deviceId").GetString()!, doc.RootElement.GetProperty("deviceToken").GetString()!);
    }

    public void Dispose() { Stop(); _sendLock.Dispose(); }
}
