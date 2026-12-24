param(
    [ValidateSet('arm64', 'x64')]
    [string]$Architecture = 'arm64',
    [switch]$KeepIntermediate,
    [switch]$LocalChillzone
)

$ErrorActionPreference = 'Stop'
# The MSVC command below supplies its own quotes for paths with spaces.
if ($PSVersionTable.PSVersion.Major -ge 7) { $PSNativeCommandArgumentPassing = 'Legacy' }
$root = $PSScriptRoot
Set-Location $root

$Architecture = $Architecture.ToLowerInvariant()
$sdkHost = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$sdk = Join-Path ${env:ProgramFiles(x86)} 'Windows Kits\10'
$sdkBin = Join-Path $sdk "bin\10.0.26100.0\$sdkHost"
$cppWinRT = Join-Path $sdk 'Include\10.0.26100.0\cppwinrt'
$fxc = Join-Path $sdkBin 'fxc.exe'
$rc = Join-Path $sdkBin 'rc.exe'
$vsDevCmd = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat'

foreach ($tool in @($fxc, $rc, $vsDevCmd)) {
    if (-not (Test-Path $tool)) { throw "Required build tool was not found: $tool" }
}

# Load the selected MSVC target toolchain into this process.
$environment = cmd.exe /c "`"$vsDevCmd`" -no_logo -arch=$Architecture -host_arch=x64 >nul && set"
if ($LASTEXITCODE -ne 0) { throw "The $Architecture developer environment could not be initialized." }
foreach ($line in $environment) {
    if ($line -match '^([^=]+)=(.*)$') {
        [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
    }
}

$sdkVersion = '1.0.4370.26'
$sdkRoot = Join-Path $env:LOCALAPPDATA "PUvniverse\WebView2 SDK\$sdkVersion"
$native = Join-Path $sdkRoot 'build\native'
if (-not (Test-Path -LiteralPath "$native\$Architecture\WebView2LoaderStatic.lib")) {
    New-Item -ItemType Directory -Force -Path $sdkRoot | Out-Null
    $package = Join-Path $sdkRoot 'WebView2.zip'
    Invoke-WebRequest -UseBasicParsing -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$sdkVersion/microsoft.web.webview2.$sdkVersion.nupkg" -OutFile $package
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { $hash = [BitConverter]::ToString($sha.ComputeHash([IO.File]::ReadAllBytes($package))).Replace('-', '') }
    finally { $sha.Dispose() }
    if ($hash -ne '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4') {
        throw 'Unexpected WebView2 SDK package.'
    }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($package)
    try {
        foreach ($entry in $archive.Entries) {
            if ($entry.Name -and $entry.FullName -match '^(build/native/|LICENSE.txt$|NOTICE.txt$)') {
                $output = Join-Path $sdkRoot $entry.FullName
                [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($output)) | Out-Null
                [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $output, $true)
            }
        }
    } finally { $archive.Dispose() }
}

$shaders = @(
    @{ name = 'StarVS';         profile = 'vs_5_0'; entry = 'StarVS';        src = 'Shaders\Particles.hlsl' },
    @{ name = 'StarPS';         profile = 'ps_5_0'; entry = 'StarPS';        src = 'Shaders\Particles.hlsl' },
    @{ name = 'Clouds';         profile = 'cs_5_0'; entry = 'SeedClouds';    src = 'Shaders\Particles.hlsl' },
    @{ name = 'GasVS';          profile = 'vs_5_0'; entry = 'GasVS';         src = 'Shaders\Particles.hlsl' },
    @{ name = 'GasPS';          profile = 'ps_5_0'; entry = 'GasPS';         src = 'Shaders\Particles.hlsl' },
    @{ name = 'FullscreenVS';   profile = 'vs_5_0'; entry = 'FullscreenVS';  src = 'Shaders\Post.hlsl' },
    @{ name = 'DistancePS';     profile = 'ps_5_0'; entry = 'DistancePS';    src = 'Shaders\Particles.hlsl' },
    @{ name = 'CompositePS';    profile = 'ps_5_0'; entry = 'CompositePS';   src = 'Shaders\Post.hlsl' },
    @{ name = 'HoleEmissionPS'; profile = 'ps_5_0'; entry = 'BlackHoleEmissionPS'; src = 'Shaders\Post.hlsl' },
    @{ name = 'HoleBlurPS';     profile = 'ps_5_0'; entry = 'BlackHoleBlurPS';     src = 'Shaders\Post.hlsl' },
    @{ name = 'BloomDownPS';    profile = 'ps_5_0'; entry = 'BloomDownPS';   src = 'Shaders\Post.hlsl' },
    @{ name = 'BloomUpPS';      profile = 'ps_5_0'; entry = 'BloomUpPS';     src = 'Shaders\Post.hlsl' },
    @{ name = 'FinalPS';        profile = 'ps_5_0'; entry = 'FinalPS';       src = 'Shaders\Post.hlsl' },
    @{ name = 'ParticleInterface'; profile = 'ps_5_0'; entry = 'ParticleInterfacePS'; src = 'Shaders\Interface.hlsl' },
    @{ name = 'MenuVS'; profile = 'vs_5_0'; entry = 'MenuVS'; src = 'Shaders\Interface.hlsl' },
    @{ name = 'MenuPS'; profile = 'ps_5_0'; entry = 'MenuPS'; src = 'Shaders\Interface.hlsl' },
    @{ name = 'AsteroidCS'; profile = 'cs_5_0'; entry = 'AsteroidCS'; src = 'Shaders\Asteroid.hlsl' },
    @{ name = 'AsteroidVS'; profile = 'vs_5_0'; entry = 'AsteroidVS'; src = 'Shaders\Asteroid.hlsl' },
    @{ name = 'AsteroidPS'; profile = 'ps_5_0'; entry = 'AsteroidPS'; src = 'Shaders\Asteroid.hlsl' },
    @{ name = 'ExpansionPS'; profile = 'ps_5_0'; entry = 'ExpansionPS'; src = 'Shared\Expansion.hlsl' },
    @{ name = 'ExpansionGrainPS'; profile = 'ps_5_0'; entry = 'ExpansionGrainPS'; src = 'Shared\Expansion.hlsl' },
    @{ name = 'ExpansionVS'; profile = 'vs_5_0'; entry = 'ExpansionVS'; src = 'Shared\Expansion.hlsl' },
    @{ name = 'ExpansionFieldVS'; profile = 'vs_5_0'; entry = 'ExpansionFieldVS'; src = 'Shared\Expansion.hlsl' },
    @{ name = 'Atlas';          profile = 'cs_5_0'; entry = 'main';          src = 'Shaders\Atlas.hlsl' }
)

$architectureFolder = if ($Architecture -eq 'arm64') { 'Arm64' } else { 'X64' }
$build = Join-Path $root 'Build'
$outputRoot = if ($LocalChillzone) { Join-Path $build 'Preview' } else { $build }
$outputDirectory = Join-Path $outputRoot $architectureFolder
foreach ($directory in @($build, $outputRoot, $outputDirectory) | Select-Object -Unique) {
    $item = New-Item -ItemType Directory -Force -Path $directory
    if ($item.FullName -ne $directory -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected build directory: $directory"
    }
}
$executable = Join-Path $outputDirectory 'PUvniverse.exe'
$intermediate = Join-Path $outputDirectory ("Intermediate " + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $intermediate | Out-Null

try {
    Write-Host 'Compiling shaders...'
    foreach ($shader in $shaders) {
        $output = Join-Path $intermediate ($shader.name + '.cso')
        & $fxc /nologo /T $shader.profile /E $shader.entry /O3 /Fo $output $shader.src | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Shader compilation failed: $($shader.name)" }
    }

    & node.exe 'Tools/Star colors.mjs' (Join-Path $intermediate 'Star colors.inc')
    if ($LASTEXITCODE -ne 0) { throw 'Star colors could not be calculated.' }

    Write-Host 'Bundling the Windows game...'
    & node.exe 'Tools/Bundle games.mjs' (Join-Path $intermediate 'Games.bin')
    if ($LASTEXITCODE -ne 0) { throw 'Game assets could not be bundled.' }

    Write-Host 'Compiling resources...'
    $resourceObject = Join-Path $intermediate 'Resources.res'
    & $rc /nologo /I $intermediate /fo $resourceObject 'Resources\Resources.rc'
    if ($LASTEXITCODE -ne 0) { throw 'Resource compilation failed.' }

    Write-Host "Compiling and linking PUvniverse for $Architecture..."
    $linkedExecutable = Join-Path $intermediate 'PUvniverse.exe'
    # Windows PowerShell 5.1 needs explicit quotes for paths in native argument arrays.
    $sources = Get-ChildItem -LiteralPath 'Source' -Filter '*.cpp' -File | ForEach-Object { '"' + $_.FullName + '"' }
    $linkArgs = @(
        '/nologo', '/std:c++20', '/O2', '/MT', '/EHsc', '/W3', '/utf-8', '/DNOMINMAX', '/DUNICODE', '/D_UNICODE',
        '/ISource', '/IResources', ('/I"{0}"' -f $intermediate), ('/I"{0}\include"' -f $native), ('/I"{0}"' -f $cppWinRT),
        ('/Fo"{0}\\"' -f $intermediate),
        ('/Fe:"{0}"' -f $linkedExecutable)
    ) + $(if ($LocalChillzone) { '/DCHILLZONE_LOCAL' }) + $sources + @(
        '/link', ('"' + $resourceObject + '"'), '/MANIFEST:NO', "/MACHINE:$Architecture",
        'd3d11.lib', 'dxgi.lib', 'd2d1.lib', 'dwrite.lib', 'windowscodecs.lib', 'dwmapi.lib',
        'user32.lib', 'gdi32.lib', 'shell32.lib', 'ole32.lib', 'uuid.lib', 'dcomp.lib', 'shlwapi.lib', 'version.lib', 'advapi32.lib',
        'mfplat.lib', 'mfreadwrite.lib', 'mfuuid.lib', 'xaudio2.lib', 'windowsapp.lib', 'winhttp.lib',
        ('"{0}\{1}\WebView2LoaderStatic.lib"' -f $native, $Architecture)
    )
    & cl.exe @linkArgs
    if ($LASTEXITCODE -ne 0) { throw 'Compilation or linking failed.' }

    if ([IO.File]::Exists($executable)) {
        [IO.File]::Replace($linkedExecutable, $executable, [NullString]::Value)
    } else {
        [IO.File]::Move($linkedExecutable, $executable)
    }
} finally {
    if ($KeepIntermediate) {
        Write-Host "Intermediate files kept in $intermediate"
    } else {
        $scratch = Get-Item -LiteralPath $intermediate
        if ($scratch.FullName -ne $intermediate -or $scratch.Parent.FullName -ne $outputDirectory -or
            ($scratch.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            throw "Unexpected intermediate directory: $($scratch.FullName)"
        }
        Remove-Item -LiteralPath $scratch.FullName -Recurse -Force
    }
}

$exe = Get-Item -LiteralPath $executable
Write-Host ("Built {0} ({1:N0} bytes)" -f $exe.FullName, $exe.Length)
