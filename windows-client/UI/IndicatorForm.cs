using System.Drawing;
using System.Windows.Forms;

namespace ScreenShareClient.UI;

/// <summary>Always-on-top red banner shown for as long as screen sharing is active. Cannot be hidden while sharing.</summary>
public sealed class IndicatorForm : Form
{
    public event Action? StopClicked;

    public IndicatorForm()
    {
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        ShowInTaskbar = false;
        TopMost = true;
        BackColor = Color.FromArgb(192, 28, 28);
        Size = new Size(430, 34);
        var wa = Screen.PrimaryScreen?.WorkingArea ?? new Rectangle(0, 0, 1280, 720);
        Location = new Point(wa.Left + (wa.Width - Width) / 2, wa.Top);

        var lbl = new Label
        {
            Text = "● SCREEN SHARING ON — স্ক্রিন শেয়ার চলছে",
            ForeColor = Color.White,
            Font = new Font("Nirmala UI", 10f, FontStyle.Bold),
            AutoSize = false,
            TextAlign = ContentAlignment.MiddleLeft,
            Dock = DockStyle.Fill,
            Padding = new Padding(10, 0, 0, 0),
        };
        var btn = new Button
        {
            Text = "Stop",
            Dock = DockStyle.Right,
            Width = 80,
            FlatStyle = FlatStyle.Flat,
            BackColor = Color.White,
            ForeColor = Color.FromArgb(192, 28, 28),
            Font = new Font("Segoe UI", 9f, FontStyle.Bold),
            Cursor = Cursors.Hand,
        };
        btn.FlatAppearance.BorderSize = 0;
        btn.Click += (_, _) => StopClicked?.Invoke();
        Controls.Add(lbl);
        Controls.Add(btn);
    }

    protected override bool ShowWithoutActivation => true;
}
