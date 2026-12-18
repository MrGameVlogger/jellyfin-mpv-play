; Inno Setup script for the Jellyfin MPV Play Windows tray app.
; Compiled by winapp/build.ps1 -Installer or in CI (choco install innosetup).
;
; Per-user install: no UAC prompt, files under %LOCALAPPDATA%\Programs.
; The user config in %APPDATA%\JellyfinMpvPlay is never touched by install or
; uninstall.

#ifndef AppDir
  #define AppDir "..\build\JellyfinMPVPlay-Windows-Tray-v1.0.0"
#endif
#ifndef AppVersion
  #define AppVersion "1.0.0"
#endif

#define AppName "Jellyfin MPV Play"

[Setup]
AppId={{82EFFE5E-8F29-4F7C-94A5-58B951187EF0}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher=MrGameVlogger
AppPublisherURL=https://github.com/MrGameVlogger/jellyfin-mpv-play
DefaultDirName={localappdata}\Programs\Jellyfin MPV Play
DefaultGroupName={#AppName}
PrivilegesRequired=lowest
OutputDir=..\build
OutputBaseFilename=JellyfinMPVPlay-Windows-Tray-Setup-v{#AppVersion}
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableProgramGroupPage=yes
WizardStyle=modern
CloseApplications=yes
UninstallDisplayIcon={app}\JellyfinMpvPlay.exe

[Files]
Source: "{#AppDir}\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{autoprograms}\{#AppName}"; Filename: "{app}\JellyfinMpvPlay.exe"
Name: "{autodesktop}\{#AppName}"; Filename: "{app}\JellyfinMpvPlay.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop icon"; Flags: unchecked
Name: "startupicon"; Description: "Start with Windows"; Flags: unchecked dontinheritcheck

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "JellyfinMpvPlay"; ValueData: """{app}\JellyfinMpvPlay.exe"""; Flags: uninsdeletevalue; Tasks: startupicon
; Also record deletion for a value written by the tray/Settings (not the
; installer): without this, uninstall left a Run entry pointing at nothing.
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: none; ValueName: "JellyfinMpvPlay"; Flags: uninsdeletevalue

[Run]
Filename: "{app}\JellyfinMpvPlay.exe"; Description: "Launch {#AppName}"; Flags: nowait postinstall skipifsilent

[Code]
// The uninsdeletevalue entries above are right for a true uninstall but fire
// on Inno's UPGRADE path too (the previous version's uninstaller runs during
// the upgrade), silently clearing the user's Start with Windows preference
// (#517). Capture the value before install and restore it after: an upgrade
// preserves the preference (re-pointed at this install's exe), a fresh
// install has nothing to capture and invents nothing.
var
  HadRunValue: Boolean;

function InitializeSetup(): Boolean;
begin
  HadRunValue := RegValueExists(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'JellyfinMpvPlay');
  Result := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if (CurStep = ssPostInstall) and HadRunValue then
    RegWriteStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'JellyfinMpvPlay',
      '"' + ExpandConstant('{app}\JellyfinMpvPlay.exe') + '"');
end;
