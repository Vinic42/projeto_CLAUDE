# Instala (ou completa) o arsenal externo nesta máquina. Idempotente: pula o que já existe.
# Uso: powershell -ExecutionPolicy Bypass -File External_Tools\Configuration\install.ps1 [-Only core,whisperx,kokoro,chatterbox,qwen3tts]
# Tudo gratuito. Ambientes em External_Tools\Runtime\venvs\ (fora do git); modelos baixam no 1º uso para Runtime\models\.
param([string[]]$Only = @("core", "whisperx", "kokoro", "chatterbox"))

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$venvs = Join-Path $root "Runtime\venvs"
New-Item -ItemType Directory -Force $venvs | Out-Null

$py = Join-Path $env:LOCALAPPDATA "Programs\Python\Python312\python.exe"
if (-not (Test-Path $py)) {
  Write-Host "Instalando Python 3.12 (usuário)..."
  winget install --id Python.Python.3.12 --scope user --silent --accept-package-agreements --accept-source-agreements
}
$cpu = @("--index-url", "https://download.pytorch.org/whl/cpu", "--extra-index-url", "https://pypi.org/simple")
$pkgs = @{
  core       = @("yt-dlp[default]", "scenedetect[opencv]", "scipy")  # scipy: som sintetizado do motor Animated_Shorts
  whisperx   = $cpu + @("whisperx")
  kokoro     = $cpu + @("kokoro>=0.9.4", "soundfile")
  chatterbox = $cpu + @("chatterbox-tts", "setuptools<81")   # setuptools<81: o pacote perth (marca d'água) usa pkg_resources
  qwen3tts   = $cpu + @("qwen-tts", "soundfile")             # pesado em CPU; opcional
}
foreach ($name in $Only) {
  $dir = Join-Path $venvs $name
  if (-not (Test-Path (Join-Path $dir "Scripts\python.exe"))) { & $py -m venv $dir }
  $vpy = Join-Path $dir "Scripts\python.exe"
  & $vpy -m pip install -q --upgrade pip
  Write-Host "[$name] instalando $($pkgs[$name] -join ' ')"
  & $vpy -m pip install @($pkgs[$name])
}
if (-not (Test-Path "C:\Program Files\Blender Foundation")) {
  Write-Host "Blender (opcional, 3D): winget install --id BlenderFoundation.Blender"
}
Write-Host "Pronto. Confira: node Video_Editor\CLI\vw.mjs tools"
