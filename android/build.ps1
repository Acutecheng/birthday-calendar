param(
    [Parameter(Mandatory)][string]$Sdk,
    [Parameter(Mandatory)][string]$KeyStore,
    [string]$KeyAlias = 'shengchen',
    [string]$Output
)
$ErrorActionPreference = 'Stop'
if (-not $env:SHENGCHEN_KEYSTORE_PASSWORD) { throw 'Set SHENGCHEN_KEYSTORE_PASSWORD before building.' }
$project = Split-Path $PSScriptRoot -Parent
$build = Join-Path ([IO.Path]::GetTempPath()) ('shengchen-' + [guid]::NewGuid().ToString('N'))
$manifest = [xml][IO.File]::ReadAllText((Join-Path $PSScriptRoot 'AndroidManifest.xml'))
$version = $manifest.DocumentElement.GetAttribute('versionName', 'http://schemas.android.com/apk/res/android')
if ($version -notmatch '^\d+\.\d+\.\d$') {
    throw 'Use major.minor.patch with patch 0-9. After 1.1.9, use 1.2.0.'
}
if (!$Output) {
    $Output = Join-Path $project "dist\ShengchenCalendar-$version.apk"
}
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$KeyStore = (Resolve-Path -LiteralPath $KeyStore).Path
$Sdk = (Resolve-Path -LiteralPath $Sdk).Path
$tools = Join-Path $Sdk 'build-tools\35.0.0'
$platform = Join-Path $Sdk 'platforms\android-34\android.jar'

function Run([string]$Program, [string[]]$Arguments) {
    & $Program @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Program exited with code $LASTEXITCODE" }
}

New-Item -ItemType Directory -Path $build | Out-Null
try {
    Push-Location $build
    try {
        New-Item -ItemType Directory -Force -Path 'assets\web\assets','assets\web\js\vendor','classes' | Out-Null
        # Stamp the packaged footer from the same version used by Android.
        $html = [IO.File]::ReadAllText((Join-Path $project 'index.html'))
        $pattern = [regex]'(<span class="version">[^<]* v)[^<]+(?=</span>)'
        if ($pattern.Matches($html).Count -ne 1) { throw 'Expected one version label in the HTML footer.' }
        $html = $pattern.Replace($html, { param($match) $match.Groups[1].Value + [System.Net.WebUtility]::HtmlEncode($version) })
        [IO.File]::WriteAllText((Join-Path $build 'assets\web\index.html'), $html)
        Copy-Item (Join-Path $project 'assets\styles.css') 'assets\web\assets'
        Copy-Item (Join-Path $project 'js\core.js'),(Join-Path $project 'js\app.js') 'assets\web\js'
        Copy-Item (Join-Path $project 'js\vendor\lunar.js') 'assets\web\js\vendor'
        Copy-Item (Join-Path $project 'THIRD-PARTY-LICENSES') 'assets' -Recurse
        Run "$tools\aapt2.exe" @('compile','--dir',"$PSScriptRoot\res",'-o','resources.zip')
        Run "$tools\aapt2.exe" @('link','--manifest',"$PSScriptRoot\AndroidManifest.xml",'-I',$platform,'-A','assets','-o','unsigned.apk','resources.zip')
        $sources = @(Get-ChildItem -LiteralPath "$PSScriptRoot\src" -Recurse -File -Filter '*.java' | ForEach-Object FullName)
        Run 'javac' (@('-encoding','UTF-8','--release','8','-classpath',$platform,'-d','classes') + $sources)
        Run 'jar' @('cf','classes.jar','-C','classes','.')
        Run "$tools\d8.bat" @('--min-api','26','--lib',$platform,'--output','.','classes.jar')
        # On Windows aapt2 can put backslashes in asset entry names.
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = [IO.Compression.ZipFile]::Open((Join-Path $build 'unsigned.apk'), 'Update')
        try {
            foreach ($entry in @($archive.Entries | Where-Object { $_.FullName.Contains('\') })) {
                $replacement = $archive.CreateEntry($entry.FullName.Replace('\', '/'))
                $inputStream = $entry.Open()
                try {
                    $outputStream = $replacement.Open()
                    try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose() }
                } finally { $inputStream.Dispose() }
                $entry.Delete()
            }
        } finally { $archive.Dispose() }
        # Store the DEX directly. A deflated entry from jar with a ZIP data
        # descriptor caused ART on the phone to reject the APK's startup code.
        Run 'jar' @('u0f','unsigned.apk','classes.dex')
        Run "$tools\zipalign.exe" @('-f','4','unsigned.apk','aligned.apk')
        Run "$tools\apksigner.bat" @('sign','--ks',$KeyStore,'--ks-key-alias',$KeyAlias,'--ks-pass','env:SHENGCHEN_KEYSTORE_PASSWORD','--out','signed.apk','aligned.apk')
        Run "$tools\apksigner.bat" @('verify','--verbose','signed.apk')
        Run "$tools\zipalign.exe" @('-c','4','signed.apk')
        New-Item -ItemType Directory -Force -Path (Split-Path $Output -Parent) | Out-Null
        Copy-Item 'signed.apk' $Output
        Get-Item $Output | Select-Object FullName,Length
    } finally { Pop-Location }
} finally {
    if ((Resolve-Path -LiteralPath $build).Path -eq $build) { Remove-Item -LiteralPath $build -Recurse -Force }
}
