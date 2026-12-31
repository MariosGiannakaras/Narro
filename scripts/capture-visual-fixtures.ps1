param(
    [string]$OutputDirectory = "artifacts/visual-regression",
    [ValidateSet("all", "focus-editors", "shortcut-modal", "board-metrics", "task-metrics", "m7-integration")][string]$Scope = "all"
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
        if ($candidate -and (Test-Path $candidate)) {
            return $candidate
        }
    }

    throw "Microsoft Edge executable was not found in the standard Windows installation paths."
}

function Wait-ForPreview {
    param([string]$Url)

    for ($attempt = 0; $attempt -lt 60; $attempt++) {
        try {
            $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 2
            if ($response.StatusCode -eq 200) {
                return
            }
        } catch {
            Start-Sleep -Milliseconds 250
        }
    }

    throw "Vite preview did not become reachable at $Url."
}

function Capture-Theme {
    param(
        [string]$EdgePath,
        [string]$Theme,
        [string]$Url,
        [string]$ScreenshotPath,
        [string]$DomPath,
        [int]$VirtualTimeBudgetMs = 0,
        [int]$ViewportHeight = 720,
        [int]$ViewportWidth = 1280,
        [string]$ReadyMarker = "",
        [int]$ReadyMaxAttempts = 4,
        [switch]$ReducedMotion,
        [switch]$NormalMotion
    )

    $tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { [System.IO.Path]::GetTempPath() }
    $captureId = [guid]::NewGuid().ToString('N')
    $profilePath = Join-Path $tempRoot "narro-edge-$Theme-$captureId"
    $stdoutPath = Join-Path $tempRoot "narro-edge-$Theme-$captureId.stdout.txt"
    $stderrPath = Join-Path $tempRoot "narro-edge-$Theme-$captureId.stderr.txt"
    New-Item -ItemType Directory -Path $profilePath -Force | Out-Null

    try {
        if ($Theme -like "list-board-wide-*") {
            # Window-size alone includes headless browser chrome on some Edge hosts.
            # CDP fixes the actual CSS viewport and PNG to the same 1920x1080 extent.
            & node (Join-Path $PSScriptRoot "capture-ready-fixture-cdp.mjs") "--edge=$EdgePath" "--url=$Url" "--profile=$profilePath" "--png=$ScreenshotPath" "--html=$DomPath" "--kind=wide-board"
            if ($LASTEXITCODE -ne 0) { throw "Wide Board actual-viewport capture failed for '$Theme'; retained DOM/PNG/diagnostics identify the first failure." }
            return
        }
        if ($Theme -like "focus-editor-m7-integration-*") {
            & node (Join-Path $PSScriptRoot "capture-m7-fixture-retry.mjs") "--edge=$EdgePath" "--url=$Url" "--profile=$profilePath" "--png=$ScreenshotPath" "--html=$DomPath" "--kind=m7-integration"
            if ($LASTEXITCODE -ne 0) { throw "M7 integration actual-readiness capture failed for '$Theme'; retained DOM/PNG/diagnostics identify the first failure." }
            return
        }
        $arguments = @(
            "--headless=new",
            "--disable-gpu",
            "--disable-background-networking",
            "--hide-scrollbars",
            "--no-first-run",
            "--force-device-scale-factor=1",
            "--window-size=$ViewportWidth,$ViewportHeight",
            "--user-data-dir=$profilePath",
            "--screenshot=$ScreenshotPath",
            "--dump-dom",
            $Url
        )
        if ($VirtualTimeBudgetMs -gt 0) {
            $arguments = @("--virtual-time-budget=$VirtualTimeBudgetMs") + $arguments
        }
        if ($ReducedMotion -and $NormalMotion) { throw "Capture cannot request both normal and reduced motion." }
        if ($ReducedMotion) { $arguments = @("--force-prefers-reduced-motion") + $arguments }
        elseif ($NormalMotion) { $arguments = @("--force-prefers-no-reduced-motion") + $arguments }

        if ($ReadyMaxAttempts -lt 1) {
            throw "ReadyMaxAttempts must be at least 1."
        }
        $maxAttempts = if ($ReadyMarker) { $ReadyMaxAttempts } else { 1 }
        for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
            $edgeProcess = Start-Process `
                -FilePath $EdgePath `
                -ArgumentList $arguments `
                -RedirectStandardOutput $stdoutPath `
                -RedirectStandardError $stderrPath `
                -PassThru `
                -Wait

            $stderrText = if (Test-Path $stderrPath) {
                [System.IO.File]::ReadAllText($stderrPath)
            } else {
                ""
            }

            if ($edgeProcess.ExitCode -ne 0) {
                throw "Edge visual capture failed for theme '$Theme' with exit code $($edgeProcess.ExitCode). $stderrText"
            }
            if (-not (Test-Path $ScreenshotPath)) {
                throw "Edge did not create the screenshot for theme '$Theme'. $stderrText"
            }

            $domText = if (Test-Path $stdoutPath) {
                [System.IO.File]::ReadAllText($stdoutPath)
            } else {
                ""
            }
            if ([string]::IsNullOrWhiteSpace($domText)) {
                throw "Edge did not return captured DOM for theme '$Theme'. $stderrText"
            }
            if ($ReadyMarker -and -not $domText.Contains($ReadyMarker)) {
                if ($attempt -lt $maxAttempts) {
                    Write-Warning "Fixture '$Theme' was captured before it reported ready; retrying capture ($attempt/$maxAttempts)."
                    Start-Sleep -Milliseconds (250 * $attempt)
                    continue
                }
                throw "Fixture '$Theme' did not report ready after $maxAttempts captures. $stderrText"
            }

            [System.IO.File]::WriteAllText(
                $DomPath,
                $domText,
                [System.Text.UTF8Encoding]::new($false)
            )
            break
        }

        if (-not (Test-Path $DomPath) -or (Get-Item $DomPath).Length -eq 0) {
            throw "Captured DOM file is missing or empty for theme '$Theme'."
        }
    } finally {
        Remove-Item -LiteralPath $profilePath -Recurse -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stdoutPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $stderrPath -Force -ErrorAction SilentlyContinue
    }
}

function Capture-FocusEditors([string]$theme) {
    $editorScenarios = if ($Scope -eq "m7-integration") { @('m7-integration') } elseif ($Scope -eq "shortcut-modal") { @('shortcut-modal') } elseif ($Scope -in @("board-metrics", "task-metrics")) { @('board-metrics') } else {
        @('notes-panel-compact', 'notes-panel-large', 'notes-timerExpanded-compact', 'notes-timerExpanded-large', 'quick-success', 'quick-error', 'quick-empty', 'motion-panel-timerCompact', 'motion-timerCompact-panel', 'board-narrow', 'board-metrics', 'timer-geometry', 'shortcut-modal', 'm7-integration')
    }
    foreach ($editorScenario in $editorScenarios) {
        $motionVariants = if ($editorScenario.StartsWith('quick-')) { @($false) } else { @($false, $true) }
        foreach ($reduced in $motionVariants) {
            $suffix = if ($reduced) { '-reduced' } else { '' }
            $editorLabel = "focus-editor-$editorScenario-$theme$suffix"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $editorLabel `
                -Url "$baseUrl/focus-editor-fixture.html?theme=$theme&scenario=$editorScenario&motion=$reduced" `
                -ScreenshotPath (Join-Path $outputPath "$editorLabel.png") `
                -DomPath (Join-Path $outputPath "$editorLabel.html") `
                -VirtualTimeBudgetMs $(if ($editorScenario -eq 'm7-integration') { 10000 } else { 2500 }) `
                -ViewportHeight $(if ($editorScenario -eq 'm7-integration') { 1080 } else { 720 }) `
                -ReadyMarker 'data-focus-editor-fixture-ready="true"' `
                -ReducedMotion:$reduced `
                -NormalMotion:(-not $reduced)
        }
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

    Wait-ForPreview -Url "$baseUrl/visual-fixtures.html?theme=light"

    foreach ($theme in @("light", "dark")) {
        if ($Scope -eq "task-metrics") {
            Capture-Theme -EdgePath $edge -Theme "task-metrics-$theme" `
                -Url "$baseUrl/task-metric-fixture.html?theme=$theme" `
                -ScreenshotPath (Join-Path $outputPath "task-metrics-$theme.png") `
                -DomPath (Join-Path $outputPath "task-metrics-$theme.html")
            Capture-FocusEditors $theme
            continue
        }
        if ($Scope -in @("focus-editors", "shortcut-modal", "board-metrics", "m7-integration")) { Capture-FocusEditors $theme; continue }
        $url = "$baseUrl/visual-fixtures.html?theme=$theme"
        $screenshot = Join-Path $outputPath "$theme.png"
        $dom = Join-Path $outputPath "$theme.html"
        Capture-Theme -EdgePath $edge -Theme $theme -Url $url -ScreenshotPath $screenshot -DomPath $dom

        $fixtures = @(
            "app-shell",
            "home",
            "list-card-states",
            "list-editor-create",
            "list-editor-edit",
            "list-board",
            "list-board-all",
            "list-board-wide",
            "task-card-states",
            "task-recurring-menu",
            "habits",
            "board-filters",
            "board-filters-reduced",
            "board-empty",
            "board-loading",
            "board-error",
            "board-long-titles",
            "board-inline",
            "board-inline-reduced",
            "calendar-day",
            "calendar-week",
            "matrix",
            "matrix-review",
            "routines-tasks",
            "routines-habits"
        )

        foreach ($fixture in $fixtures) {
            $fixtureUrl = "$baseUrl/visual-fixtures.html?theme=$theme&fixture=$fixture"
            $fixtureLabel = "$fixture-$theme"
            $fixtureScreenshot = Join-Path $outputPath "$fixtureLabel.png"
            $fixtureDom = Join-Path $outputPath "$fixtureLabel.html"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $fixtureLabel `
                -Url $fixtureUrl `
                -ScreenshotPath $fixtureScreenshot `
                -DomPath $fixtureDom `
                -ViewportWidth $(if ($fixture -eq 'list-board-wide') { 1920 } else { 1280 }) `
                -ViewportHeight $(if ($fixture -eq 'list-board-wide') { 1080 } else { 720 }) `
                -ReducedMotion:($fixture -in @('board-filters-reduced', 'board-inline-reduced')) `
                -NormalMotion:($fixture -in @('board-filters', 'board-inline')) `
                -ReadyMarker 'data-visual-fixture-ready="true"'
        }

        foreach ($listSettingsMode in @("archive", "archived", "delete")) {
            $listSettingsLabel = "list-settings-$listSettingsMode-$theme"
            $listSettingsUrl = "$baseUrl/list-settings-fixture.html?theme=$theme&mode=$listSettingsMode"
            $listSettingsScreenshot = Join-Path $outputPath "$listSettingsLabel.png"
            $listSettingsDom = Join-Path $outputPath "$listSettingsLabel.html"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $listSettingsLabel `
                -Url $listSettingsUrl `
                -ScreenshotPath $listSettingsScreenshot `
                -DomPath $listSettingsDom `
                -ReadyMarker 'data-list-settings-fixture-ready="true"' `
                -VirtualTimeBudgetMs 800
        }

        foreach ($searchMode in @("empty", "results", "no-results", "task-create")) {
            $searchLabel = "search-palette-$searchMode-$theme"
            $searchUrl = "$baseUrl/search-palette-fixture.html?theme=$theme&mode=$searchMode"
            $searchScreenshot = Join-Path $outputPath "$searchLabel.png"
            $searchDom = Join-Path $outputPath "$searchLabel.html"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $searchLabel `
                -Url $searchUrl `
                -ScreenshotPath $searchScreenshot `
                -DomPath $searchDom `
                -VirtualTimeBudgetMs 800
        }

        # The production Main Search is modeless; retain the historical modal captures.
        foreach ($searchMode in @("empty", "results")) {
            $searchLabel = "search-palette-main-$searchMode-$theme"
            $searchUrl = "$baseUrl/search-palette-fixture.html?theme=$theme&mode=$searchMode&presentation=nonmodal"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $searchLabel `
                -Url $searchUrl `
                -ScreenshotPath (Join-Path $outputPath "$searchLabel.png") `
                -DomPath (Join-Path $outputPath "$searchLabel.html") `
                -VirtualTimeBudgetMs 800 `
                -ReadyMarker 'data-search-palette-fixture-ready="true"'
        }

        $reorderLabel = "task-reorder-$theme"
        $reorderUrl = "$baseUrl/task-reorder-fixture.html?theme=$theme"
        $reorderScreenshot = Join-Path $outputPath "$reorderLabel.png"
        $reorderDom = Join-Path $outputPath "$reorderLabel.html"
        Capture-Theme `
            -EdgePath $edge `
            -Theme $reorderLabel `
            -Url $reorderUrl `
            -ScreenshotPath $reorderScreenshot `
            -DomPath $reorderDom

        $metricLabel = "task-metrics-$theme"
        $metricUrl = "$baseUrl/task-metric-fixture.html?theme=$theme"
        $metricScreenshot = Join-Path $outputPath "$metricLabel.png"
        $metricDom = Join-Path $outputPath "$metricLabel.html"
        Capture-Theme `
            -EdgePath $edge `
            -Theme $metricLabel `
            -Url $metricUrl `
            -ScreenshotPath $metricScreenshot `
            -DomPath $metricDom

        $noteLabel = "task-notes-$theme"
        $noteUrl = "$baseUrl/task-notes-fixture.html?theme=$theme"
        $noteScreenshot = Join-Path $outputPath "$noteLabel.png"
        $noteDom = Join-Path $outputPath "$noteLabel.html"
        Capture-Theme `
            -EdgePath $edge `
            -Theme $noteLabel `
            -Url $noteUrl `
            -ScreenshotPath $noteScreenshot `
            -DomPath $noteDom `
            -VirtualTimeBudgetMs 1000

        $noteLargeLabel = "task-notes-large-$theme"
        $noteLargeUrl = "$baseUrl/task-notes-fixture.html?theme=$theme&presentation=large"
        $noteLargeScreenshot = Join-Path $outputPath "$noteLargeLabel.png"
        $noteLargeDom = Join-Path $outputPath "$noteLargeLabel.html"
        Capture-Theme `
            -EdgePath $edge `
            -Theme $noteLargeLabel `
            -Url $noteLargeUrl `
            -ScreenshotPath $noteLargeScreenshot `
            -DomPath $noteLargeDom `
            -VirtualTimeBudgetMs 1200

        Capture-FocusEditors $theme

        $subtaskLabel = "task-subtasks-$theme"
        $subtaskUrl = "$baseUrl/task-subtasks-fixture.html?theme=$theme"
        $subtaskScreenshot = Join-Path $outputPath "$subtaskLabel.png"
        $subtaskDom = Join-Path $outputPath "$subtaskLabel.html"
        Capture-Theme `
            -EdgePath $edge `
            -Theme $subtaskLabel `
            -Url $subtaskUrl `
            -ScreenshotPath $subtaskScreenshot `
            -DomPath $subtaskDom

        foreach ($scheduleMode in @("repeat", "no-repeat")) {
            $scheduleLabel = if ($scheduleMode -eq "repeat") { "task-scheduling-$theme" } else { "task-scheduling-no-repeat-$theme" }
            $scheduleUrl = "$baseUrl/task-schedule-fixture.html?theme=$theme&mode=$scheduleMode"
            $scheduleScreenshot = Join-Path $outputPath "$scheduleLabel.png"
            $scheduleDom = Join-Path $outputPath "$scheduleLabel.html"
            Capture-Theme `
                -EdgePath $edge `
                -Theme $scheduleLabel `
                -Url $scheduleUrl `
                -ScreenshotPath $scheduleScreenshot `
                -DomPath $scheduleDom `
                -VirtualTimeBudgetMs 10000 `
                -ReadyMarker 'data-task-schedule-fixture-ready="true"' `
                -ReadyMaxAttempts 8
        }
    }

    if ($Scope -eq "all") {
        & node (Join-Path $PSScriptRoot "run-finding33-large-notes-escape.mjs") $baseUrl $edge
        if ($LASTEXITCODE -ne 0) {
            throw "Finding33 large Notes real Escape regression failed with exit code $LASTEXITCODE."
        }
    }
} finally {
    if ($preview -and -not $preview.HasExited) {
        & taskkill.exe /PID $preview.Id /T /F 2>$null | Out-Null
    }
    if ($locationPushed) {
        Pop-Location
    }
}

Write-Host "Visual fixture captures written to $outputPath"
