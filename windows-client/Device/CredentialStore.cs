using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace ScreenShareClient.Device;

public sealed record Credentials(string Server, string DeviceId, string Token);

/// <summary>Device credential is stored encrypted with Windows DPAPI (current user only). Nothing is hardcoded in the EXE.</summary>
public static class CredentialStore
{
    private static string FilePath => Path.Combine(ClientConfig.DataDir, "credentials.dat");

    public static Credentials? Load()
    {
        try
        {
            if (!File.Exists(FilePath)) return null;
            var plain = ProtectedData.Unprotect(File.ReadAllBytes(FilePath), null, DataProtectionScope.CurrentUser);
            return JsonSerializer.Deserialize<Credentials>(Encoding.UTF8.GetString(plain));
        }
        catch { return null; }
    }

    public static void Save(Credentials c)
    {
        Directory.CreateDirectory(ClientConfig.DataDir);
        var enc = ProtectedData.Protect(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(c)), null, DataProtectionScope.CurrentUser);
        File.WriteAllBytes(FilePath, enc);
    }

    public static void Clear()
    {
        try { if (File.Exists(FilePath)) File.Delete(FilePath); } catch { }
    }
}
