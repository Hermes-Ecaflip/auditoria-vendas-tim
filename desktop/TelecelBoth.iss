#define AppName "Auditoria de Vendas TIM - Telecel"
#ifndef AppVersion
#define AppVersion "1.1.3"
#endif
#define AppPublisher "Grupo Telecel"
#define AppExeName "TelecelBoth.exe"

[Setup]
AppId={{5F4053B1-6FBD-4D04-9D11-9F99F48A3E8E}
AppName={#AppName}
AppVersion={#AppVersion}
AppPublisher={#AppPublisher}
DefaultDirName={localappdata}\Programs\Telecel Both
DisableDirPage=no
DefaultGroupName=Telecel Both
PrivilegesRequired=lowest
OutputDir=..\dist\installer
OutputBaseFilename=TelecelBothSetup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
#if FileExists("..\build\windows\both-app.ico")
SetupIconFile=..\build\windows\both-app.ico
#endif
ArchitecturesInstallIn64BitMode=x64compatible
UninstallDisplayIcon={app}\{#AppExeName}

[Files]
Source: "..\dist\TelecelBoth\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\build\windows\prerequisites\MicrosoftEdgeWebView2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall

[Icons]
Name: "{group}\Auditoria de Vendas TIM"; Filename: "{app}\{#AppExeName}"
Name: "{group}\Telecel Both (Modo estável)"; Filename: "{app}\{#AppExeName}"
Name: "{group}\Telecel Both (Aceleração gráfica)"; Filename: "{app}\{#AppExeName}"; Parameters: "--hardware-renderer"
Name: "{autodesktop}\Auditoria de Vendas TIM"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na área de trabalho"; GroupDescription: "Atalhos opcionais:"

[Run]
Filename: "{tmp}\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Instalando componente Microsoft WebView2..."; Flags: waituntilterminated
Filename: "{app}\{#AppExeName}"; Description: "Abrir Auditoria Telecel"; Flags: postinstall nowait skipifsilent
