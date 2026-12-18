#Requires -Version 5.1
<#
.SYNOPSIS
  Removes the white canvas that qlmanage bakes into winapp/Assets icons.

.DESCRIPTION
  make-icons.mjs rasterizes the repo SVGs with macOS qlmanage, which renders on
  an opaque white backdrop even though the artwork has no background. The
  resulting PNGs (and the ICO built from them) ship as a logo inside a white
  box. This script floods the border-connected white region to transparency and
  rebuilds app.ico from the cleaned artwork.

  The flood fill starts at the borders, so white *interior* shapes (the play
  triangle) stay opaque: they are not connected to the canvas edge.

  Run after every regeneration:

    powershell -ExecutionPolicy Bypass -File winapp\tools\fix-icon-alpha.ps1
#>
param(
    [int]$Threshold = 232
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$assetsDir = Join-Path $PSScriptRoot '..\Assets'

function Clear-WhiteCanvas {
    param([System.Drawing.Bitmap]$bmp)
    $w = $bmp.Width
    $h = $bmp.Height
    $seen = New-Object 'bool[,]' @($w, $h)
    $queue = New-Object System.Collections.Queue

    function Test-White([int]$x, [int]$y) {
        $c = $bmp.GetPixel($x, $y)
        return ($c.A -ne 0 -and $c.R -ge $Threshold -and $c.G -ge $Threshold -and $c.B -ge $Threshold)
    }

    for ($x = 0; $x -lt $w; $x++) {
        foreach ($y in @(0, ($h - 1))) {
            if (-not $seen[$x, $y] -and (Test-White $x $y)) { $seen[$x, $y] = $true; $queue.Enqueue(@($x, $y)) }
        }
    }
    for ($y = 0; $y -lt $h; $y++) {
        foreach ($x in @(0, ($w - 1))) {
            if (-not $seen[$x, $y] -and (Test-White $x $y)) { $seen[$x, $y] = $true; $queue.Enqueue(@($x, $y)) }
        }
    }

    $cleared = 0
    while ($queue.Count -gt 0) {
        $p = $queue.Dequeue()
        $x = [int]$p[0]
        $y = [int]$p[1]
        $bmp.SetPixel($x, $y, [System.Drawing.Color]::Transparent)
        $cleared++
        foreach ($d in @(@(1, 0), @(-1, 0), @(0, 1), @(0, -1))) {
            $nx = $x + $d[0]
            $ny = $y + $d[1]
            if ($nx -ge 0 -and $nx -lt $w -and $ny -ge 0 -and $ny -lt $h -and -not $seen[$nx, $ny] -and (Test-White $nx $ny)) {
                $seen[$nx, $ny] = $true
                $queue.Enqueue(@($nx, $ny))
            }
        }
    }
    return $cleared
}

foreach ($name in @('icon-light.png', 'icon-dark.png')) {
    $path = Join-Path $assetsDir $name
    # Load from memory: a Bitmap opened from a file path keeps the file locked,
    # and Save() to that same path then fails with a GDI+ error.
    $bytes = [System.IO.File]::ReadAllBytes($path)
    $stream = New-Object System.IO.MemoryStream(, $bytes)
    $bmp = New-Object System.Drawing.Bitmap($stream)
    $cleared = Clear-WhiteCanvas $bmp
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bmp.Dispose()
    $stream.Dispose()
    Write-Host "$name : cleared $cleared white pixels"
}

# Rebuild app.ico (16/32/48/256, PNG-in-ICO like make-icons.mjs). icon.svg and
# icon-light.svg carry the same artwork (viewBox 512x512, orange gradient disc
# plus white triangle), so the cleaned icon-light.png is the frame source.
$src = New-Object System.Drawing.Bitmap((Join-Path $assetsDir 'icon-light.png'))
$frames = @()
foreach ($s in @(16, 32, 48)) {
    $b = New-Object System.Drawing.Bitmap($s, $s, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $g = [System.Drawing.Graphics]::FromImage($b)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.CompositingQuality = [System.Drawing.Drawing2D.CompositingQuality]::HighQuality
    $g.DrawImage($src, 0, 0, $s, $s)
    $g.Dispose()
    $tmp = Join-Path $env:TEMP "jf-mpv-ico-$s.png"
    $b.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
    $b.Dispose()
    $frames += , @($s, $tmp)
}
$frames += , @(256, (Join-Path $assetsDir 'icon-light.png'))
$src.Dispose()

$entries = @()
foreach ($f in $frames) {
    $entries += , @([int]$f[0], [System.IO.File]::ReadAllBytes([string]$f[1]))
}
foreach ($f in $frames) {
    if ([string]$f[1] -like "$env:TEMP*") { Remove-Item $f[1] -Force }
}

$ms = New-Object System.IO.MemoryStream
$bw = New-Object System.IO.BinaryWriter($ms)
$bw.Write([uint16]0)                        # reserved
$bw.Write([uint16]1)                        # type: icon
$bw.Write([uint16]$entries.Count)
$offset = 6 + 16 * $entries.Count
foreach ($e in $entries) {
    $size = [int]$e[0]
    $bytes = [byte[]]$e[1]
    $bw.Write([byte]$(if ($size -ge 256) { 0 } else { $size }))   # width
    $bw.Write([byte]$(if ($size -ge 256) { 0 } else { $size }))   # height
    $bw.Write([byte]0)                                            # palette
    $bw.Write([byte]0)                                            # reserved
    $bw.Write([uint16]1)                                          # planes
    $bw.Write([uint16]32)                                         # bpp
    $bw.Write([uint32]$bytes.Length)
    $bw.Write([uint32]$offset)
    $offset += $bytes.Length
}
foreach ($e in $entries) { $bw.Write([byte[]]$e[1]) }
$bw.Flush()
[System.IO.File]::WriteAllBytes((Join-Path $assetsDir 'app.ico'), $ms.ToArray())
Write-Host ("app.ico : rebuilt with frames " + (($entries | ForEach-Object { $_[0] }) -join '/') + " from cleaned icon-light.png")
