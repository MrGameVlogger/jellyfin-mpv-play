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
Name: "startupicon"; Description: "Start with Windows"; Flags: unchecked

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
// (#517). On an upgrade the captured value is therefore authoritative: it is
// restored (re-pointed at this install's exe) when it existed, and enforced
// absent when it did not - a remembered installer task selection must never
// resurrect a setting the user turned off in Settings (#525). On a fresh
// install there is nothing to capture and the task checkbox decides.
var
  HadRunValue: Boolean;
  HadPreviousVersion: Boolean;

function InitializeSetup(): Boolean;
begin
  HadRunValue := RegValueExists(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'JellyfinMpvPlay');
  HadPreviousVersion := RegKeyExists(HKCU,
    'Software\Microsoft\Windows\CurrentVersion\Uninstall\{82EFFE5E-8F29-4F7C-94A5-58B951187EF0}_is1');
  Result := True;
end;

procedure CurStepChanged(CurStep: TSetupStep);
begin
  if CurStep = ssPostInstall then
    if HadRunValue then
      RegWriteStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'JellyfinMpvPlay',
        '"' + ExpandConstant('{app}\JellyfinMpvPlay.exe') + '"')
    else if HadPreviousVersion then
      // The task-linked entry above may have written a value from a
      // remembered task selection; the captured state was "off", so after an
      // upgrade the value must not survive.
      RegDeleteValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Run', 'JellyfinMpvPlay');
end;
