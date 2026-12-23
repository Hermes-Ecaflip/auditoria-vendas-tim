$ErrorActionPreference = "Stop"
$setup = (Resolve-Path "dist/installer/TelecelBothSetup.exe").Path; $dir = "$env:LOCALAPPDATA\Programs\Telecel Both"; $exe = "$dir\TelecelBoth.exe"; $data = "$env:LOCALAPPDATA\Telecel\Both"; $log = "$data\launcher.log"
Add-Type @"
using System; using System.Text; using System.Runtime.InteropServices;
public static class J { delegate bool C(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] static extern bool EnumWindows(C c, IntPtr p); [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder b, int n); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 public static int Count(string t, bool close) { int n = 0; EnumWindows((h, p) => { var b = new StringBuilder(200); GetWindowText(h, b, 200); if (IsWindowVisible(h) && b.ToString().StartsWith(t)) { n++; if (close) PostMessage(h, 16, IntPtr.Zero, IntPtr.Zero); } return true; }, IntPtr.Zero); return n; } }
"@
function Tela($nome) { Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $a=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $b=New-Object System.Drawing.Bitmap $a.Width,$a.Height; [System.Drawing.Graphics]::FromImage($b).CopyFromScreen($a.Location,[System.Drawing.Point]::Empty,$a.Size)
  $m=New-Object System.IO.MemoryStream; $b.Save($m,[System.Drawing.Imaging.ImageFormat]::Jpeg); $t=[Convert]::ToBase64String($m.ToArray()); for($i=0;$i -lt $t.Length;$i+=4000){ Write-Host ("IMG $nome "+$t.Substring($i,[Math]::Min(4000,$t.Length-$i))) } }
function Prepara($instalador, [bool]$sobra) {
  Get-Process TelecelBoth, msedge -EA SilentlyContinue | Stop-Process -Force -EA SilentlyContinue; Start-Sleep 2; Remove-Item "$data\updates", $log -Recurse -Force -EA SilentlyContinue
  Start-Process $instalador -ArgumentList "/VERYSILENT","/SUPPRESSMSGBOXES","/NORESTART" -Wait
  Get-ChildItem $dir -Recurse -Filter VERSION | ? { $_.Length -lt 20 } | % { [IO.File]::WriteAllText($_.FullName, "1.2.13") }
  if ($sobra) { $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"; Start-Process $edge -ArgumentList "--app=about:blank","--user-data-dir=$data\updates\tela-0","--no-first-run"; Start-Sleep 6 } }
function Texto { if (Test-Path $log) { $f=[IO.File]::Open($log,'Open','Read','ReadWrite'); $r=New-Object IO.StreamReader $f; $x=$r.ReadToEnd(); $r.Close(); $x } else { "" } }
# Acompanha as janelas; devolve $true se o app abriu com a tela ainda baixando.
function Acompanha($nome, [int]$segundos, [bool]$fecha) {
  $t0 = Get-Date; $antes = ""; $junto = 0; $foto = $false; Start-Process $exe
  while (((Get-Date) - $t0).TotalSeconds -lt $segundos) {
    $tela = [J]::Count("Auditoria Telecel", $false); $app = [J]::Count("Auditoria de Vendas TIM", $false); $x = Texto
    $e = "tela=$tela app=$app baixando=$($x.Contains('Baixando a')) instalando=$($x.Contains('Instalando a')) atualizado=$($x.Contains('Aplicativo atualizado'))"
    if ($e -ne $antes) { Write-Host "REAL ${nome} $([math]::Round(((Get-Date)-$t0).TotalSeconds,1)) s: $e"; $antes = $e }
    if ($tela -and $app -and -not $x.Contains('Instalando a')) { $junto++; if ($junto -eq 12) { Tela "$nome"; $foto = $true } }
    if ($fecha -and $tela -and $x.Contains('Baixando a')) { Write-Host "REAL ${nome}: fechando a tela"; [void][J]::Count("Auditoria Telecel", $true); $fecha = $false }
    if ($app -and -not $tela -and ($nome -eq "fechar" -or $x.Contains('Aplicativo atualizado'))) { break }
    if ($junto -gt 30) { break }
    Start-Sleep -Milliseconds 250 }
  if (-not $foto) { Start-Sleep 3; Tela "$nome" }
  Texto | % { $_ -split "`n" } | % { Write-Host "REAL LOG ${nome} $_" }
  return $junto -gt 10 }
$ruim = @()
& both-local/.venv/Scripts/python.exe desktop/tela.py; if ($LASTEXITCODE) { $ruim += "tela.py" }
Invoke-WebRequest "https://github.com/Hermes-Ecaflip/auditoria-vendas-tim/releases/download/v1.2.13/TelecelBothSetup.exe" -OutFile "$env:TEMP\antigo.exe"
Prepara "$env:TEMP\antigo.exe" $true; $r = Acompanha "antes" 90 $false; Write-Host "REAL 1.2.13 abriu junto com a tela: $r"
Prepara $setup $true; $r = Acompanha "depois" 300 $false; Write-Host "REAL corrigido abriu junto com a tela: $r"; $x = Texto
if ($r -or -not $x.Contains("Aplicativo atualizado") -or $x.IndexOf("Exibindo janela") -lt $x.IndexOf("Instalando a")) { $ruim += "depois" }
Prepara $setup $false; $r = Acompanha "fechar" 90 $true; $x = Texto; Write-Host "REAL fechar: junto=$r tela=$([J]::Count('Auditoria Telecel',$false)) app=$([J]::Count('Auditoria de Vendas TIM',$false))"
if ($r -or $x.Contains("Instalando a") -or -not $x.Contains("Exibindo janela") -or -not $x.Contains("tela fechada")) { $ruim += "fechar" }
Get-Process TelecelBoth -EA SilentlyContinue | Stop-Process -Force
if ($ruim) { throw "falhou: $ruim" }
