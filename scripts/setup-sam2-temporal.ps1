param([Parameter(Mandatory=$true)][string]$RuntimeRoot,[Parameter(Mandatory=$true)][string]$WorkerPath)
$ErrorActionPreference="Stop"
$RuntimeRoot=[System.IO.Path]::GetFullPath($RuntimeRoot)
$WorkerPath=[System.IO.Path]::GetFullPath($WorkerPath)
if(-not(Test-Path -LiteralPath $WorkerPath -PathType Leaf)){throw "The bundled Temporal Roto worker is missing: $WorkerPath"}
New-Item -ItemType Directory -Force -Path $RuntimeRoot | Out-Null
$VenvPath=Join-Path $RuntimeRoot "venv"
$Python=Join-Path $VenvPath "Scripts\python.exe"
$env:HF_HOME=Join-Path $RuntimeRoot "huggingface-cache"
New-Item -ItemType Directory -Force -Path $env:HF_HOME | Out-Null
$env:HF_HUB_DISABLE_TELEMETRY="1"
$env:TOKENIZERS_PARALLELISM="false"
if(-not(Test-Path -LiteralPath $Python -PathType Leaf)){
  $Launcher=Get-Command py -ErrorAction SilentlyContinue
  if($Launcher){& $Launcher.Source -3 -m venv $VenvPath}
  else{
    $Launcher=Get-Command python -ErrorAction SilentlyContinue
    if(-not $Launcher){throw "Python 3.10 or newer is required. Install Python from https://www.python.org/downloads/windows/ and retry."}
    & $Launcher.Source -m venv $VenvPath
  }
  if($LASTEXITCODE -ne 0){throw "Could not create the Temporal Roto Python environment."}
}
& $Python -c "import sys; raise SystemExit(0 if sys.version_info >= (3,10) else 1)"
if($LASTEXITCODE -ne 0){throw "Temporal Roto requires Python 3.10 or newer."}
Write-Host "Installing CPU PyTorch runtime..."
& $Python -m pip install --upgrade pip
if($LASTEXITCODE -ne 0){throw "pip upgrade failed."}
& $Python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
if($LASTEXITCODE -ne 0){throw "CPU PyTorch installation failed."}
Write-Host "Installing Transformers and image dependencies..."
& $Python -m pip install "transformers>=4.57.0,<6.0" "accelerate>=1.0.0" "safetensors>=0.4.5" "pillow>=10.0.0" "numpy>=1.26.0"
if($LASTEXITCODE -ne 0){throw "Temporal Roto Python dependency installation failed."}
Write-Host "Downloading and verifying SAM 2.1 Tiny model weights (about 156 MB)..."
& $Python $WorkerPath --check
if($LASTEXITCODE -ne 0){throw "SAM 2.1 Tiny could not be loaded. Review the Python error above."}
Write-Host "Temporal Roto setup completed. The model runs locally on this computer."
