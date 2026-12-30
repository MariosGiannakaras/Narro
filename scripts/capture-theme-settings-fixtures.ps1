param(
    [string]$OutputDirectory = "artifacts/visual-regression"
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

$repoRoot = Split-Path -Parent $PSScriptRoot
$outputPath = Join-Path $repoRoot $OutputDirectory
$port = 4173
$baseUrl = "http://127.0.0.1:$port"

function Resolve-EdgePath {
    $candidates = @(
        "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe"
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) { return $candidate }
    }
    throw "Microsoft Edge executable was not found in the standard Windows installation paths."
}

function Wait-ForPreview {
    param([string]$Url)
    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2
            if ($response.StatusCode -eq 200) { return }
        } catch {
            Start-Sleep -Milliseconds 250
        }
    }
    throw "Vite preview did not become reachable at $Url."
}

function Capture-ThemeSettingsState {
    param(
        [string]$EdgePath,
        [string]$Label,
        [string]$Url,
        [string]$ScreenshotPath,
        [string]$DomPath
    )

    $tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
    $captureId = [guid]::NewGuid().ToString('N')
    $profilePath = Join-Path $tempRoot "narro-theme-settings-$captureId"
    $stdoutPath = Join-Path $tempRoot "narro-theme-settings-$captureId.stdout.txt"
    $stderrPath = Join-Path $tempRoot "narro-theme-settings-$captureId.stderr.txt"
    New-Item -ItemType Directory -Path $profilePath -Force | Out-Null

    try {
        if ($Label -like "theme-settings-shortcuts-dialog-*") {
            & node (Join-Path $PSScriptRoot "capture-ready-fixture-cdp.mjs") "--edge=$EdgePath" "--url=$Url" "--profile=$profilePath" "--png=$ScreenshotPath" "--html=$DomPath" "--kind=shortcuts"
            if ($LASTEXITCODE -ne 0) { throw "Shortcuts actual-viewport layout capture failed for '$Label'; retained DOM/PNG/diagnostics identify the first failure." }
            return
        }
        if ($Label -like "theme-settings-preferences-dialog-*") {
            & node (Join-Path $PSScriptRoot "capture-ready-fixture-cdp.mjs") "--edge=$EdgePath" "--url=$Url" "--profile=$profilePath" "--png=$ScreenshotPath" "--html=$DomPath" "--kind=preferences"
            if ($LASTEXITCODE -ne 0) { throw "Preferences actual-readiness capture failed for '$Label'; retained DOM/PNG/diagnostics identify the first failure." }
            return
        }
        $readyMarker = 'data-theme-settings-fixture-ready="true"'
        $maxAttempts = 4
        for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
            $process = Start-Process `
                -FilePath $EdgePath `
                -ArgumentList @(
                    "--headless=new",
                    "--disable-gpu",
                    "--disable-background-networking",
                    "--hide-scrollbars",
                    "--no-first-run",
                    "--force-device-scale-factor=1",
                    "--window-size=1280,720",
                    "--virtual-time-budget=800",
                    "--user-data-dir=$profilePath",
                    "--screenshot=$ScreenshotPath",
                    "--dump-dom",
                    $Url
                ) `
                -RedirectStandardOutput $stdoutPath `
                -RedirectStandardError $stderrPath `
                -PassThru `
                -Wait

            $stderrText = if (Test-Path $stderrPath) { [System.IO.File]::ReadAllText($stderrPath) } else { "" }
            if ($process.ExitCode -ne 0) {
                throw "Edge theme-settings capture failed for '$Label' with exit code $($process.ExitCode). $stderrText"
            }
            if (-not (Test-Path $ScreenshotPath)) {
                throw "Edge did not create theme-settings screenshot '$Label'. $stderrText"
            }
            $domText = if (Test-Path $stdoutPath) { [System.IO.File]::ReadAllText($stdoutPath) } else { "" }
            if ([string]::IsNullOrWhiteSpace($domText)) {
                throw "Edge did not return theme-settings DOM for '$Label'. $stderrText"
            }
            [System.IO.File]::WriteAllText($DomPath, $domText, [System.Text.UTF8Encoding]::new($false))
            if (-not $domText.Contains($readyMarker)) {
                if ($attempt -lt $maxAttempts) {
                    Write-Warning "Theme-settings fixture '$Label' was captured before it reported ready; retrying capture ($attempt/$maxAttempts)."
                    Start-Sleep -Milliseconds (250 * $attempt)
                    continue
                }
                throw "Theme-settings fixture '$Label' did not report ready after $maxAttempts captures. $stderrText"
            }

            [System.IO.File]::WriteAllText($DomPath, $domText, [System.Text.UTF8Encoding]::new($false))
            break
        }

        if (-not (Test-Path $DomPath) -or (Get-Item $DomPath).Length -eq 0) {
            throw "Captured theme-settings DOM file is missing or empty for '$Label'."
        }
    } finally {
        Remove-Item -LiteralPath $profilePath -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stdoutPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
    }
}

New-Item -ItemType Directory -Path $outputPath -Force | Out-Null
$edge = Resolve-EdgePath
$preview = $null
$locationPushed = $false

try {
    Push-Location $repoRoot
    $locationPushed = $true
    $preview = Start-Process -FilePath "npm.cmd" -ArgumentList @(
        "run", "preview", "--", "--host", "127.0.0.1", "--port", "$port", "--strictPort"
    ) -PassThru -WindowStyle Hidden

    Wait-ForPreview -Url "$baseUrl/theme-settings-fixture.html?preference=system"

    $states = @(
        @{ Label = "system"; Url = "$baseUrl/theme-settings-fixture.html?preference=system" },
        @{ Label = "dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark" },
        @{ Label = "light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light" },
        @{ Label = "error"; Url = "$baseUrl/theme-settings-fixture.html?preference=system&error=1" },
        @{ Label = "shortcut-conflict"; Url = "$baseUrl/theme-settings-fixture.html?preference=system&shortcutConflict=1" },
        @{ Label = "preferences-upper"; Url = "$baseUrl/theme-settings-fixture.html?preference=system&section=upper" },
        @{ Label = "preferences-middle"; Url = "$baseUrl/theme-settings-fixture.html?preference=system&section=middle" },
        @{ Label = "preferences-lower"; Url = "$baseUrl/theme-settings-fixture.html?preference=system&section=lower" },
        @{ Label = "shortcuts-dialog-dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark&shortcutsDialog=1" },
        @{ Label = "shortcuts-dialog-light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light&shortcutsDialog=1" },
        @{ Label = "preferences-dialog-dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark&preferencesDialog=1" },
        @{ Label = "preferences-dialog-light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light&preferencesDialog=1" },
        @{ Label = "workspace-general-dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark&workspace=general" },
        @{ Label = "workspace-general-light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light&workspace=general" },
        @{ Label = "workspace-focus-dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark&workspace=focus" },
        @{ Label = "workspace-focus-light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light&workspace=focus" },
        @{ Label = "workspace-appearance-dark"; Url = "$baseUrl/theme-settings-fixture.html?preference=dark&workspace=appearance" },
        @{ Label = "workspace-appearance-light"; Url = "$baseUrl/theme-settings-fixture.html?preference=light&workspace=appearance" }
    )

    foreach ($state in $states) {
        $label = "theme-settings-$($state.Label)"
        Capture-ThemeSettingsState `
            -EdgePath $edge `
            -Label $label `
            -Url $state.Url `
            -ScreenshotPath (Join-Path $outputPath "$label.png") `
            -DomPath (Join-Path $outputPath "$label.html")
    }
} finally {
    if ($preview -and -not $preview.HasExited) {
        & taskkill.exe /PID $preview.Id /T /F 2>$null | Out-Null
    }
    if ($locationPushed) { Pop-Location }
}

Write-Host "Theme settings fixture captures written to $outputPath"
