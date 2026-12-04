using System.Diagnostics;
using System.Drawing;
using System.Windows.Forms;
using ScreenShareClient.Capture;
using ScreenShareClient.Device;
using ScreenShareClient.Streaming;

namespace ScreenShareClient.UI;

public sealed class MainForm : Form
{
    private readonly ClientConfig _cfg = ClientConfig.Load();
    private ServerConnection? _conn;
    private IScreenCapturer? _cap;
    private CancellationTokenSource? _shareCts;
    private Task? _frameTask;
    private IndicatorForm? _indicator;
    private bool _sharing;
    private bool _connected;
    private string _recording = "Off";

    private readonly TextBox _server = new() { Width = 320 };
    private readonly TextBox _code = new() { Width = 160, CharacterCasing = CharacterCasing.Upper };
    private readonly Button _btnConnect = new() { Text = "Connect", Width = 100, Height = 30 };
    private readonly Button _btnStart = new() { Text = "Start Sharing", Width = 150, Height = 38, Enabled = false };
    private readonly Button _btnStop = new() { Text = "Stop Sharing", Width = 150, Height = 38, Enabled = false };
    private readonly Label _banner = new() { Dock = DockStyle.Top, Height = 34, TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Nirmala UI", 10f, FontStyle.Bold) };
    private readonly Dictionary<string, Label> _vals = new();
    private readonly Label _msg = new() { AutoSize = false, Height = 40, Width = 520, ForeColor = Color.DimGray };
    private readonly NotifyIcon _tray = new() { Icon = SystemIcons.Shield, Text = "Screen Share Client" };
    private readonly System.Windows.Forms.Timer _timer = new() { Interval = 2000 };

    public MainForm()
    {
        Text = "Screen Share Client";
        Size = new Size(580, 620);
        MinimumSize = Size; MaximumSize = Size;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Segoe UI", 9.5f);

        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, WrapContents = false, Padding = new Padding(16, 10, 16, 10), AutoScroll = true };
        Controls.Add(panel);
        Controls.Add(_banner);

        panel.Controls.Add(Row("Server URL", _server));
        panel.Controls.Add(Row("Enrollment Code", _code, _btnConnect));
        panel.Controls.Add(new Label { Text = "Enrollment Code shudhu prothom bar lagbe (Dashboard > Devices > Add device).", ForeColor = Color.DimGray, AutoSize = true });
        panel.Controls.Add(new Label { Height = 8 });
        foreach (var k in new[] { "Connection Status", "Connected Server", "Device ID", "Computer Name", "Windows Username", "Windows Version", "Screen Resolution", "Network", "Recording Status", "Capture Method" })
        {
            var v = new Label { AutoSize = true, Font = new Font("Segoe UI", 9.5f, FontStyle.Bold) };
            _vals[k] = v;
            panel.Controls.Add(Row(k, v));
        }
        panel.Controls.Add(new Label { Height = 8 });
        var buttons = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight };
        buttons.Controls.Add(_btnStart); buttons.Controls.Add(_btnStop);
        panel.Controls.Add(buttons);
        panel.Controls.Add(_msg);

        _btnConnect.Click += async (_, _) => await ConnectClickAsync();
        _btnStart.Click += (_, _) => StartSharing();
        _btnStop.Click += (_, _) => StopSharing("user");
        _timer.Tick += (_, _) => RefreshInfo();
        _timer.Start();
        _tray.Visible = true;
        _tray.DoubleClick += (_, _) => { Show(); WindowState = FormWindowState.Normal; Activate(); };

        Load += (_, _) => OnLoaded();
        FormClosing += OnClosing;
        RefreshInfo();
    }

    private static Control Row(string label, params Control[] ctl)
    {
        var f = new FlowLayoutPanel { AutoSize = true, FlowDirection = FlowDirection.LeftToRight, Margin = new Padding(0, 2, 0, 2) };
        f.Controls.Add(new Label { Text = label, Width = 150, TextAlign = ContentAlignment.MiddleLeft, Height = 26 });
        foreach (var c in ctl) f.Controls.Add(c);
        return f;
    }

    private void OnLoaded()
    {
        var saved = CredentialStore.Load();
        _server.Text = saved?.Server ?? _cfg.ServerUrl;
        if (saved is not null && _cfg.AutoReconnect) StartConnection(saved);
    }

    private bool ValidateServer(out string server)
    {
        server = _server.Text.Trim().TrimEnd('/');
        if (!Uri.TryCreate(server, UriKind.Absolute, out var u) || (u.Scheme != "https" && u.Scheme != "http"))
        { SetMsg("Server URL thik koro (https://your-domain.com)."); return false; }
        if (u.Scheme == "http" && !_cfg.AllowInsecure && !ServerConnection.IsPrivateHost(u.Host))
        { SetMsg("Internet server er jonno https:// lagbe (WSS). Test er jonno ALLOW_INSECURE=true set korte paro."); return false; }
        return true;
    }

    private async Task ConnectClickAsync()
    {
        if (!ValidateServer(out var server)) return;
        _btnConnect.Enabled = false;
        try
        {
            var saved = CredentialStore.Load();
            Credentials cred;
            if (saved is not null && string.Equals(saved.Server, server, StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(_code.Text))
                cred = saved;
            else
            {
                if (string.IsNullOrWhiteSpace(_code.Text)) { SetMsg("Enrollment Code dao."); return; }
                SetMsg("Enrolling…");
                cred = await ServerConnection.EnrollAsync(_cfg, server, _code.Text.Trim());
                CredentialStore.Save(cred);
                _code.Clear();
            }
            StartConnection(cred);
        }
        catch (Exception ex) { SetMsg("Error: " + ex.Message); }
        finally { _btnConnect.Enabled = true; }
    }

    private void StartConnection(Credentials cred)
    {
        if (_sharing) StopSharing("reconfigure");
        _conn?.Dispose();
        _conn = new ServerConnection(_cfg, cred);
        _conn.Status += s => OnUi(() => SetMsg(s));
        _conn.ConnectedChanged += c => OnUi(() => { _connected = c; RefreshInfo(); });
        _conn.RecordingChanged += r => OnUi(() => { _recording = r ? "ON (server e recording hocche)" : "Off"; RefreshInfo(); });
        _conn.StopRequested += () => OnUi(() => { StopSharing("admin_request"); _tray.ShowBalloonTip(4000, "Screen Share", "Admin sharing bondho korte bolechhe; sharing bondho hoyeche.", ToolTipIcon.Info); });
        _conn.Unauthorized += () => OnUi(() => { CredentialStore.Clear(); _connected = false; RefreshInfo(); });
        _conn.Start();
        RefreshInfo();
    }

    private void StartSharing()
    {
        if (_conn is null || !_connected || _sharing) return;

        // Explicit consent - nothing is captured before this answer.
        var ok = MessageBox.Show(this,
            "আপনার প্রাইমারি স্ক্রিন লাইভ সার্ভারে পাঠানো হবে এবং রেকর্ড করে Telegram চ্যানেলে সংরক্ষণ করা হবে।\n" +
            "শেয়ারিং চলার সময় স্ক্রিনের উপরে লাল Indicator দেখা যাবে। যেকোনো সময় Stop Sharing চাপলে সব বন্ধ হয়ে যাবে।\n\n" +
            "Your primary screen will be streamed live and recorded. You can stop at any time.\n\nঅনুমতি দিচ্ছেন? / Allow?",
            "Screen Sharing Permission", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
        if (ok != DialogResult.Yes) { SetMsg("Permission dewa hoy nai; sharing shuru hoy nai."); return; }

        IScreenCapturer cap;
        try { cap = new WgcCapturer(); cap.Start(); }
        catch (Exception ex)
        {
            SetMsg("Windows Graphics Capture chalu hoy nai (" + ex.Message + "), GDI fallback use hocche.");
            try { cap = new GdiCapturer(); cap.Start(); }
            catch (Exception ex2) { SetMsg("Capture shuru kora gelo na: " + ex2.Message); return; }
        }

        // wait for the first frame (max 4s)
        var sw = Stopwatch.StartNew();
        while (sw.ElapsedMilliseconds < 4000)
        {
            cap.Pump();
            lock (cap.Sync) if (cap.HasFrame) break;
            Thread.Sleep(50);
        }
        int w, h;
        lock (cap.Sync) { if (!cap.HasFrame) { cap.Dispose(); SetMsg("Screen frame paowa jay nai."); return; } w = cap.Width; h = cap.Height; }

        var enc = new FrameEncoder(w, h, _cfg.MaxWidth, _cfg.JpegQuality);
        _cap = cap;
        _sharing = true;
        _shareCts = new CancellationTokenSource();
        _conn.SetSharing(true, enc.OutWidth, enc.OutHeight, _cfg.Fps);
        _frameTask = Task.Run(() => FrameLoopAsync(cap, enc, _shareCts.Token));

        _indicator = new IndicatorForm();
        _indicator.StopClicked += () => StopSharing("user");
        _indicator.Show();
        _tray.Text = "Screen sharing ON";
        _tray.ShowBalloonTip(3000, "Screen Share", "Screen sharing chalu ache.", ToolTipIcon.Warning);
        SetMsg($"Sharing {enc.OutWidth}x{enc.OutHeight} @ {_cfg.Fps} FPS ({cap.Name})");
        RefreshInfo();
    }

    private async Task FrameLoopAsync(IScreenCapturer cap, FrameEncoder enc, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        long next = 0;
        int interval = 1000 / Math.Max(1, _cfg.Fps);
        while (!ct.IsCancellationRequested)
        {
            try
            {
                cap.Pump();
                var jpeg = enc.Encode(cap);
                if (jpeg is not null && _conn is not null) await _conn.TrySendFrameAsync(jpeg);
            }
            catch (OperationCanceledException) { break; }
            catch { /* skip frame */ }
            next += interval;
            var wait = next - sw.ElapsedMilliseconds;
            if (wait > 0) { try { await Task.Delay((int)wait, ct); } catch { break; } }
            else next = sw.ElapsedMilliseconds;
        }
    }

    private void StopSharing(string reason)
    {
        if (!_sharing) return;
        _sharing = false; // set first: no capture restarts unless the user explicitly consents again
        try { _shareCts?.Cancel(); } catch { }
        try { _frameTask?.Wait(1500); } catch { }
        try { _cap?.Dispose(); } catch { }
        _cap = null;
        _conn?.SetSharing(false);
        try { _indicator?.Close(); _indicator?.Dispose(); } catch { }
        _indicator = null;
        _recording = "Off";
        _tray.Text = "Screen Share Client";
        SetMsg(reason == "user" ? "Sharing bondho kora hoyeche." : "Sharing bondho hoyeche (" + reason + ").");
        RefreshInfo();
    }

    private void RefreshInfo()
    {
        if (IsDisposed) return;
        _banner.Text = _sharing ? "● SCREEN SHARING ON — স্ক্রিন শেয়ার চলছে" : "Sharing OFF";
        _banner.BackColor = _sharing ? Color.FromArgb(192, 28, 28) : Color.FromArgb(60, 60, 60);
        _banner.ForeColor = Color.White;
        _vals["Connection Status"].Text = _connected ? (_sharing ? "Connected · Sharing" : "Connected") : (_conn is null ? "Not connected" : "Disconnected / reconnecting");
        _vals["Connected Server"].Text = _conn?.Address ?? "-";
        _vals["Device ID"].Text = _conn?.DeviceId ?? "-";
        _vals["Computer Name"].Text = DeviceInfo.ComputerName(_cfg);
        _vals["Windows Username"].Text = DeviceInfo.UserName;
        _vals["Windows Version"].Text = DeviceInfo.WindowsVersion;
        _vals["Screen Resolution"].Text = DeviceInfo.Resolution;
        _vals["Network"].Text = DeviceInfo.Network;
        _vals["Recording Status"].Text = _recording;
        _vals["Capture Method"].Text = _cap?.Name ?? "-";
        _btnStart.Enabled = _connected && !_sharing;
        _btnStop.Enabled = _sharing;
    }

    private void SetMsg(string s) => _msg.Text = s;
    private void OnUi(Action a) { if (IsDisposed) return; if (InvokeRequired) { try { BeginInvoke(a); } catch { } } else a(); }

    private void OnClosing(object? sender, FormClosingEventArgs e)
    {
        if (_sharing)
        {
            var r = MessageBox.Show(this, "Screen sharing chalu ache. Bondho kore exit korbe?", "Exit", MessageBoxButtons.YesNo, MessageBoxIcon.Warning);
            if (r != DialogResult.Yes) { e.Cancel = true; return; }
            StopSharing("app_closed");
        }
        _timer.Stop();
        _tray.Visible = false;
        _conn?.Dispose();
    }
}
