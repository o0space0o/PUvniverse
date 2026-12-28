# Package the transparent master for Windows, the Store and the web using GDI+.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent $PSScriptRoot
$assets = Join-Path $root 'Resources/Store/Assets'
New-Item -ItemType Directory -Force -Path $assets | Out-Null
$master = [Drawing.Bitmap]::new((Join-Path $root 'Resources/Electron.png'))

function ConvertTo-IconPng([int]$Size) {
    $target = [Drawing.Bitmap]::new($Size, $Size, [Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $graphics = [Drawing.Graphics]::FromImage($target)
    $stream = [IO.MemoryStream]::new()
    try {
        $graphics.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
        $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::Half
        $graphics.DrawImage($master, 0, 0, $Size, $Size)
        $target.Save($stream, [Drawing.Imaging.ImageFormat]::Png)
        return ,$stream.ToArray()
    } finally {
        $graphics.Dispose()
        $target.Dispose()
        $stream.Dispose()
    }
}

$stream = [IO.MemoryStream]::new()
$writer = [IO.BinaryWriter]::new($stream)
try {
    if ($master.Width -ne $master.Height -or $master.GetPixel(0,0).A -ne 0) {
        throw 'Use a square transparent master.'
    }
    # ICO directory entries use zero for a 256-pixel edge.
    $sizes = 16,20,24,32,40,48,64,96,128,256
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$sizes.Count)
    $offset = 6 + 16 * $sizes.Count
    $images = @{}
    foreach ($size in $sizes) {
        $images[$size] = ConvertTo-IconPng $size
        $writer.Write([byte]($size % 256))
        $writer.Write([byte]($size % 256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([uint32]$images[$size].Length)
        $writer.Write([uint32]$offset)
        $offset += $images[$size].Length
    }
    foreach ($size in $sizes) { $writer.Write([byte[]]$images[$size]) }
    [IO.File]::WriteAllBytes((Join-Path $root 'Resources/Icon.ico'), $stream.ToArray())
    [IO.File]::WriteAllBytes((Join-Path $root 'Shared/Observatory/Star.png'), $images[64])
    [IO.File]::WriteAllBytes((Join-Path $root 'Resources/Store/App tile.png'), (ConvertTo-IconPng 300))
    [IO.File]::WriteAllBytes((Join-Path $assets 'StoreLogo.png'), (ConvertTo-IconPng 50))
    [IO.File]::WriteAllBytes((Join-Path $assets 'Square44x44Logo.png'), (ConvertTo-IconPng 44))
    [IO.File]::WriteAllBytes((Join-Path $assets 'Square150x150Logo.png'), (ConvertTo-IconPng 150))
} finally {
    $writer.Dispose()
    $stream.Dispose()
    $master.Dispose()
}
