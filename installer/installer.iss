; Inno Setup 6 script. Build EXE first: scripts\build-exe.ps1 ; then: ISCC installer\installer.iss
#define AppName "Screen Share Client"
#define AppVersion "1.0.0"
#define AppExe "ScreenShareClient.exe"

[Setup]
AppId={{6C1B5E0A-52B8-4B7A-9E5A-3D1E6F2A9C11}
AppName={#AppName}
AppVersion={#AppVersion}
DefaultDirName={autopf}\ScreenShareClient
DefaultGroupName={#AppName}
OutputDir=..\dist\installer
OutputBaseFilename=ScreenShareClient-Setup
Compression=lzma2
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
MinVersion=10.0.18362
UninstallDisplayIcon={app}\{#AppExe}

[Tasks]
Name: "desktopicon"; Description: "Desktop shortcut"; Flags: unchecked
Name: "startup"; Description: "Windows login e app ta chalu hobe (sharing shuru korte tokhono user ke Start chapte hobe)"; Flags: unchecked

[Files]
Source: "..\dist\client\{#AppExe}"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\dist\client\.env.client.example"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\{#AppName}"; Filename: "{app}\{#AppExe}"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: desktopicon
Name: "{userstartup}\{#AppName}"; Filename: "{app}\{#AppExe}"; Tasks: startup

[Run]
Filename: "{app}\{#AppExe}"; Description: "Launch {#AppName}"; Flags: nowait postinstall skipifsilent

[Code]
var ServerPage: TInputQueryWizardPage;

procedure InitializeWizard;
begin
  ServerPage := CreateInputQueryPage(wpSelectDir, 'Server', 'Server address', 'Dashboard server er URL dao (https://...).');
  ServerPage.Add('Server URL:', False);
  ServerPage.Values[0] := 'https://your-domain.com';
end;

procedure CurStepChanged(CurStep: TSetupStep);
var S: String;
begin
  if CurStep = ssPostInstall then
  begin
    S := 'SERVER_URL=' + ServerPage.Values[0] + #13#10 +
         'DEVICE_NAME=AUTO' + #13#10 +
         'DEVICE_ID=AUTO' + #13#10 +
         'AUTO_RECONNECT=true' + #13#10;
    SaveStringToFile(ExpandConstant('{app}\.env'), S, False);
  end;
end;
