using ScreenShareClient.UI;

namespace ScreenShareClient;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        using var mutex = new Mutex(true, "Global\\ScreenShareClient_SingleInstance", out var first);
        if (!first)
        {
            MessageBox.Show("Screen Share Client agei chalu ache.", "Screen Share Client");
            return;
        }
        Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.ThreadException += (_, e) => MessageBox.Show(e.Exception.Message, "Error");
        Application.Run(new MainForm());
    }
}
