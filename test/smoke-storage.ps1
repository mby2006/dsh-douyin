param([Parameter(Mandatory)][string]$SdkDirectory)
$ErrorActionPreference = 'Stop'
$fixture = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ("dsh-douyin-test-" + [guid]::NewGuid()))
$site = New-Item -ItemType Directory -Path (Join-Path $fixture 'site')
Set-Content -LiteralPath (Join-Path $site 'index.html') -Value '<title>Session check</title>'
$profile = Join-Path $fixture 'test-profile'
Copy-Item -LiteralPath (Join-Path $SdkDirectory 'Microsoft.Web.WebView2.Core.dll'),(Join-Path $SdkDirectory 'WebView2Loader.dll') -Destination $fixture
$exe = Join-Path $fixture 'StorageSmoke.exe'
$dll = Join-Path $fixture 'Microsoft.Web.WebView2.Core.dll'
& "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /platform:x64 "/out:$exe" "/r:$dll" /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $PSScriptRoot 'StorageSmoke.cs')
if ($LASTEXITCODE) { throw 'Smoke test build failed' }
foreach ($phase in @('save','read','logout','empty')) {
    & $exe $profile $site.FullName $phase
    if ($LASTEXITCODE) { throw "WebView2 verification failed: $phase" }
    # Wait for this test browser to exit before opening the same profile again.
    $limit = [DateTime]::UtcNow.AddSeconds(20)
    do {
        $alive = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profile) })
        if ($alive.Count) { Start-Sleep -Milliseconds 200 }
    } while ($alive.Count -and [DateTime]::UtcNow -lt $limit)
    if ($alive.Count) { throw 'Test browser did not fully exit' }
}
