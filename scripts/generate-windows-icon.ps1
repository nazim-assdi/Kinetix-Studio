$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$publicDirectory = Join-Path $root 'public'
$sourcePath = Join-Path $publicDirectory 'kinetix-icon.png'
$buildDirectory = Join-Path $root 'build'
$iconPath = Join-Path $buildDirectory 'icon.ico'

New-Item -ItemType Directory -Path $publicDirectory -Force | Out-Null
New-Item -ItemType Directory -Path $buildDirectory -Force | Out-Null

# Draw the same simple, monochrome K mark used by public/kinetix-icon.svg.
$source = [System.Drawing.Bitmap]::new(
  512,
  512,
  [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
)
$graphics = [System.Drawing.Graphics]::FromImage($source)

try {
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::Transparent)

  $discBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(255, 26, 28, 34))
  $ringPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 85, 91, 101), 6)
  $markPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(255, 236, 238, 242), 30)

  try {
    $markPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
    $markPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
    $markPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round

    $graphics.FillEllipse($discBrush, 37, 37, 438, 438)
    $graphics.DrawEllipse($ringPen, 40, 40, 432, 432)
    $graphics.DrawLine($markPen, 174, 136, 174, 376)
    $graphics.DrawLine($markPen, 195, 256, 337, 148)
    $graphics.DrawLine($markPen, 195, 256, 337, 364)
  }
  finally {
    $discBrush.Dispose()
    $ringPen.Dispose()
    $markPen.Dispose()
  }

  $source.Save($sourcePath, [System.Drawing.Imaging.ImageFormat]::Png)
}
finally {
  $graphics.Dispose()
  $source.Dispose()
}

$source = [System.Drawing.Image]::FromFile($sourcePath)
$entries = @()

try {
  foreach ($size in @(256, 128, 64, 48, 32, 16)) {
    $bitmap = [System.Drawing.Bitmap]::new(
      $size,
      $size,
      [System.Drawing.Imaging.PixelFormat]::Format32bppArgb
    )
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $memory = [System.IO.MemoryStream]::new()

    try {
      $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
      $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
      $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
      $graphics.DrawImage($source, 0, 0, $size, $size)
      $bitmap.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
      $entries += [PSCustomObject]@{
        Size = $size
        Bytes = $memory.ToArray()
      }
    }
    finally {
      $memory.Dispose()
      $graphics.Dispose()
      $bitmap.Dispose()
    }
  }
}
finally {
  $source.Dispose()
}

$icoStream = [System.IO.MemoryStream]::new()
$writer = [System.IO.BinaryWriter]::new($icoStream)

try {
  $writer.Write([UInt16]0)
  $writer.Write([UInt16]1)
  $writer.Write([UInt16]$entries.Count)

  $offset = 6 + (16 * $entries.Count)
  foreach ($entry in $entries) {
    $dimension = if ($entry.Size -eq 256) { 0 } else { $entry.Size }
    $writer.Write([Byte]$dimension)
    $writer.Write([Byte]$dimension)
    $writer.Write([Byte]0)
    $writer.Write([Byte]0)
    $writer.Write([UInt16]1)
    $writer.Write([UInt16]32)
    $writer.Write([UInt32]$entry.Bytes.Length)
    $writer.Write([UInt32]$offset)
    $offset += $entry.Bytes.Length
  }

  foreach ($entry in $entries) {
    $writer.Write([Byte[]]$entry.Bytes)
  }

  [System.IO.File]::WriteAllBytes($iconPath, $icoStream.ToArray())
}
finally {
  $writer.Dispose()
  $icoStream.Dispose()
}

Write-Host "Generated Kinetix Editor app icon (PNG + multi-resolution ICO): $iconPath"
