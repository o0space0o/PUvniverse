param(
    [ValidateSet('arm64', 'x64')]
    [string]$Architecture = 'arm64',
    [switch]$KeepIntermediate
)

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root

$Architecture = $Architecture.ToLowerInvariant()
$sdkHost = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { 'arm64' } else { 'x64' }
$sdkBin = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin\10.0.26100.0\$sdkHost"
$fxc = Join-Path $sdkBin 'fxc.exe'
$rc = Join-Path $sdkBin 'rc.exe'
$vsDevCmd = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\2022\BuildTools\Common7\Tools\VsDevCmd.bat'

foreach ($tool in @($fxc, $rc, $vsDevCmd)) {
    if (-not (Test-Path $tool)) { throw "Required build tool was not found: $tool" }
}

# Load the selected MSVC target toolchain into this process.
$environment = cmd /c "`"$vsDevCmd`" -no_logo -arch=$Architecture -host_arch=x64 >nul && set"
if ($LASTEXITCODE -ne 0) { throw "The $Architecture developer environment could not be initialized." }
foreach ($line in $environment) {
    if ($line -match '^([^=]+)=(.*)$') {
        [Environment]::SetEnvironmentVariable($matches[1], $matches[2], 'Process')
    }
}

$build = Join-Path $root 'Build'
$generated = Join-Path $build 'Generated'
$objects = Join-Path $build "Objects\$Architecture"
New-Item -ItemType Directory -Force -Path $generated, $objects | Out-Null

$shaders = @(
    @{ name = 'StarVS';         profile = 'vs_5_0'; entry = 'StarVS';        src = 'Shaders\Particles.hlsl' },
    @{ name = 'StarPS';         profile = 'ps_5_0'; entry = 'StarPS';        src = 'Shaders\Particles.hlsl' },
    @{ name = 'Clouds';         profile = 'cs_5_0'; entry = 'SeedClouds';    src = 'Shaders\Particles.hlsl' },
    @{ name = 'GasVS';          profile = 'vs_5_0'; entry = 'GasVS';         src = 'Shaders\Particles.hlsl' },
    @{ name = 'GasPS';          profile = 'ps_5_0'; entry = 'GasPS';         src = 'Shaders\Particles.hlsl' },
    @{ name = 'FullscreenVS';   profile = 'vs_5_0'; entry = 'FullscreenVS';  src = 'Shaders\Post.hlsl' },
    @{ name = 'CompositePS';    profile = 'ps_5_0'; entry = 'CompositePS';   src = 'Shaders\Post.hlsl' },
    @{ name = 'BloomDownPS';    profile = 'ps_5_0'; entry = 'BloomDownPS';   src = 'Shaders\Post.hlsl' },
    @{ name = 'BloomUpPS';      profile = 'ps_5_0'; entry = 'BloomUpPS';     src = 'Shaders\Post.hlsl' },
    @{ name = 'FinalPS';        profile = 'ps_5_0'; entry = 'FinalPS';       src = 'Shaders\Post.hlsl' },
    @{ name = 'ParticleInterface'; profile = 'ps_5_0'; entry = 'ParticleInterfacePS'; src = 'Shaders\Interface.hlsl' },
    @{ name = 'Atlas';          profile = 'cs_5_0'; entry = 'main';          src = 'Shaders\Atlas.hlsl' }
)

Write-Host 'Compiling shaders...'
foreach ($shader in $shaders) {
    $output = Join-Path $generated ($shader.name + '.cso')
    & $fxc /nologo /T $shader.profile /E $shader.entry /O3 /Fo $output $shader.src | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Shader compilation failed: $($shader.name)" }
}

Write-Host 'Compiling resources...'
$resourceObject = Join-Path $objects 'Resources.res'
& $rc /nologo /fo $resourceObject Resources\Resources.rc
if ($LASTEXITCODE -ne 0) { throw 'Resource compilation failed.' }

Write-Host "Compiling and linking PUvniverse for $Architecture..."
$executable = if ($Architecture -eq 'x64') { 'PUvniverse x64.exe' } else { 'PUvniverse.exe' }
# Windows PowerShell 5.1 does not re-quote array elements, so paths with spaces carry explicit quotes.
$sources = Get-ChildItem -Path 'Source' -Filter '*.cpp' | ForEach-Object { '"' + $_.FullName + '"' }
$linkArgs = @(
    '/nologo', '/std:c++20', '/O2', '/MT', '/EHsc', '/W3', '/utf-8', '/DNOMINMAX', '/DUNICODE', '/D_UNICODE',
    '/ISource', '/IResources',
    ('/Fo"{0}\\"' -f $objects),
    ('/Fe:"{0}"' -f $executable)
) + $sources + @(
    '/link', ('"' + $resourceObject + '"'), '/MANIFEST:NO', "/MACHINE:$Architecture",
    'd3d11.lib', 'dxgi.lib', 'd2d1.lib', 'dwrite.lib', 'windowscodecs.lib', 'dwmapi.lib',
    'user32.lib', 'gdi32.lib', 'shell32.lib', 'ole32.lib', 'uuid.lib'
)
& cl.exe @linkArgs
if ($LASTEXITCODE -ne 0) { throw 'Compilation or linking failed.' }

if (-not $KeepIntermediate) {
    $buildDirectory = Get-Item -LiteralPath $build
    if ($buildDirectory.FullName -ne $build -or ($buildDirectory.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "Unexpected build output directory: $($buildDirectory.FullName)"
    }
    Remove-Item -LiteralPath $buildDirectory.FullName -Recurse -Force
}

$exe = Get-Item -LiteralPath (Join-Path $root $executable)
Write-Host ("Built {0} ({1:N0} bytes)" -f $exe.Name, $exe.Length)
