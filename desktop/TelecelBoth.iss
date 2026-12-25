#define AppName "Auditoria de Vendas TIM - Telecel"
#ifndef AppVersion
#define AppVersion "1.10.2"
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
CloseApplications=force
RestartApplications=no
; Atualização: o mesmo AppId instala por cima da versão anterior, na mesma pasta, sem apagar o histórico local.
UsePreviousAppDir=yes

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Files]
Source: "..\dist\TelecelBoth\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion
Source: "..\build\windows\prerequisites\MicrosoftEdgeWebView2Setup.exe"; DestDir: "{tmp}"; Flags: deleteafterinstall

[Icons]
Name: "{group}\Auditoria de Vendas TIM"; Filename: "{app}\{#AppExeName}"
Name: "{group}\Telecel Both (Modo estável)"; Filename: "{app}\{#AppExeName}"; Parameters: "--software-renderer"
Name: "{group}\Telecel Both (Aceleração gráfica)"; Filename: "{app}\{#AppExeName}"; Parameters: "--hardware-renderer"
Name: "{autodesktop}\Auditoria de Vendas TIM"; Filename: "{app}\{#AppExeName}"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Criar atalho na área de trabalho"; GroupDescription: "Atalhos opcionais:"

[Run]
Filename: "{tmp}\MicrosoftEdgeWebView2Setup.exe"; Parameters: "/silent /install"; StatusMsg: "Instalando componente Microsoft WebView2..."; Flags: waituntilterminated; Check: not IsAutoUpdate
Filename: "{app}\{#AppExeName}"; Description: "Abrir Auditoria Telecel"; Flags: postinstall nowait skipifsilent

[Code]
// /AUTOUPDATE=1: instalação iniciada pelo próprio app (desktop/updater.py), sem perguntas; reabre o app no fim.
function IsAutoUpdate(): Boolean;
begin
  Result := ExpandConstant('{param:AUTOUPDATE|0}') = '1';
end;

// Encerra uma cópia do app ainda aberta (ou presa em segundo plano) antes de copiar os arquivos;
// sem isso o Windows bloqueia _internal\base_library.zip e a porta local 8000 continua ocupada.
function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  ResultCode: Integer;
begin
  // Na atualização automática o instalador foi aberto pelo app: /T encerraria o próprio instalador.
  if IsAutoUpdate() then
    Sleep(2000);
  if IsAutoUpdate() then
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /IM {#AppExeName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode)
  else
    Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#AppExeName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(1500);
  Result := '';
end;

// Atualização automática: reabre o app sempre, com a instalação concluída ou não (senão o usuário ficaria sem app).
procedure DeinitializeSetup();
var
  ResultCode: Integer;
  AppPath: String;
begin
  if IsAutoUpdate() then
  begin
    try
      AppPath := ExpandConstant('{app}\{#AppExeName}');
    except
      AppPath := ExpandConstant('{localappdata}\Programs\Telecel Both\{#AppExeName}');
    end;
    if FileExists(AppPath) then
      Exec(AppPath, '', ExtractFileDir(AppPath), SW_SHOWNORMAL, ewNoWait, ResultCode);
  end;
end;

// Desinstalação: encerra o app aberto antes de remover os arquivos.
function InitializeUninstall(): Boolean;
var
  ResultCode: Integer;
begin
  Exec(ExpandConstant('{sys}\taskkill.exe'), '/F /T /IM {#AppExeName}', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
  Sleep(1000);
  Result := True;
end;

// Os dados locais (histórico de auditorias com dados de clientes, perfil do navegador do CBCF e log)
// ficam em %LOCALAPPDATA%\Telecel\Both. Só são apagados se o usuário confirmar; o padrão é manter
// (reinstalação). Na desinstalação silenciosa nada é apagado.
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  DataDir: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    DataDir := ExpandConstant('{localappdata}\Telecel\Both');
    if DirExists(DataDir) and (not UninstallSilent) then
    begin
      if MsgBox('Apagar também os dados locais da Auditoria Telecel neste computador?' + #13#10 + #13#10 +
        'Inclui o histórico de auditorias (com dados de clientes), o perfil do navegador do CBCF e o registro do aplicativo.' + #13#10 + #13#10 +
        'Escolha Sim se o computador for usado por outra pessoa. Escolha Não para manter o histórico (por exemplo, ao reinstalar).',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
      begin
        DelTree(DataDir, True, True, True);
        RemoveDir(ExpandConstant('{localappdata}\Telecel'));
      end;
    end;
  end;
end;
