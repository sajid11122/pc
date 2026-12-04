using System.Net.NetworkInformation;
using System.Runtime.InteropServices;

namespace ScreenShareClient.Device;

public static class DeviceInfo
{
    public static string ComputerName(ClientConfig cfg) =>
        string.IsNullOrWhiteSpace(cfg.DeviceName) || cfg.DeviceName.Equals("AUTO", StringComparison.OrdinalIgnoreCase) ? Environment.MachineName : cfg.DeviceName;

    public static string UserName => Environment.UserName;
    public static string WindowsVersion => RuntimeInformation.OSDescription;

    public static string Resolution
    {
        get
        {
            var b = System.Windows.Forms.Screen.PrimaryScreen?.Bounds;
            return b is null ? "unknown" : $"{b.Value.Width}x{b.Value.Height}";
        }
    }

    public static string Network => NetworkInterface.GetIsNetworkAvailable() ? "Online" : "No network";
}
