param([Parameter(Mandatory=$true)][string]$SessionRoot,[Parameter(Mandatory=$true)][string]$ControllerPath,[int]$MaxSeconds=1200)
$ErrorActionPreference='Stop'
$captureGuardRoot=(Resolve-Path -LiteralPath $SessionRoot).Path
$captureGuardEvidence=(Resolve-Path -LiteralPath (Join-Path $env:NARRO_CAPTURE_WORKSPACE 'PhysicalEvidence')).Path
$captureGuardPrefix=$captureGuardEvidence.TrimEnd('\')+'\'
if (!$captureGuardRoot.StartsWith($captureGuardPrefix,[StringComparison]::OrdinalIgnoreCase)) {throw 'Invalid evidence root'}
$captureGuardRelative=$captureGuardRoot.Substring($captureGuardPrefix.Length)
if ($captureGuardRelative -notmatch '^campaign-\d{8}\\\d{4}-\d{2}-\d{2}T[\d-]+Z-[0-9a-f]{8}$' -or $MaxSeconds -lt 30 -or $MaxSeconds -gt 3600) {throw 'Invalid bounded session scope'}
# Operational status stays outside the frozen packet: it cannot race hashing/upload.
$captureGuardDir=Join-Path (Split-Path $captureGuardRoot -Parent) 'watchdogs'
New-Item -ItemType Directory -Force -Path $captureGuardDir | Out-Null
$captureGuardFile=Join-Path $captureGuardDir ((Split-Path $captureGuardRoot -Leaf)+'.json')
$captureGuardState=[ordered]@{pid=$PID;root=$captureGuardRoot;startedUtc=[DateTime]::UtcNow.ToString('o');maxSeconds=$MaxSeconds;status='ARMED';scope='Exact admitted PID/path/hash/creation time only; controlled stop is not normal Quit'}
$captureGuardState | ConvertTo-Json | Set-Content -LiteralPath $captureGuardFile
trap {
 $captureGuardState.status='FAILED'
 $captureGuardState.error=$_.Exception.Message
 $captureGuardState | ConvertTo-Json | Set-Content -LiteralPath $captureGuardFile
 exit 1
}
function Read-CaptureSession {
 for ($captureReadAttempt=0; $captureReadAttempt -lt 15; $captureReadAttempt++) {
  try {
   return (Get-Content -LiteralPath (Join-Path $captureGuardRoot 'session.json') -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop)
  } catch {
   if ($captureReadAttempt -eq 14) {throw}
   Start-Sleep -Milliseconds 200
  }
 }
}
function Get-CaptureExecutableSha256([string]$LiteralPath) {
 $captureHashAlgorithm=[Security.Cryptography.SHA256]::Create()
 try {
  $captureHashInput=[IO.File]::OpenRead($LiteralPath)
  try {
   return [BitConverter]::ToString($captureHashAlgorithm.ComputeHash($captureHashInput)).Replace('-','').ToLowerInvariant()
  } finally {
   $captureHashInput.Dispose()
  }
 } finally {
  $captureHashAlgorithm.Dispose()
 }
}
$captureGuardUntil=[DateTime]::UtcNow.AddSeconds($MaxSeconds)
while([DateTime]::UtcNow -lt $captureGuardUntil) {
 Start-Sleep -Seconds 2
 $captureGuardSession=Read-CaptureSession
 if($captureGuardSession.state -in @('FROZEN','INCOMPLETE')) {
  $captureGuardState.status='DISARMED: supervisor finalized';$captureGuardState | ConvertTo-Json | Set-Content -LiteralPath $captureGuardFile;exit 0
 }
}
$captureGuardSession=Read-CaptureSession
if($captureGuardSession.state -in @('FROZEN','INCOMPLETE')) {
 $captureGuardState.status='DISARMED: supervisor finalized';$captureGuardState | ConvertTo-Json | Set-Content -LiteralPath $captureGuardFile;exit 0
}
if($captureGuardSession.state -ne 'CAPTURING'){throw 'Unexpected state at deadline'}
$captureGuardOwned=@($captureGuardSession.processes | Where-Object {$null -eq $_.exitCode}) | Select-Object -Last 1
if($captureGuardOwned) {
 $captureGuardProcess=Get-Process -Id $captureGuardOwned.pid -ErrorAction SilentlyContinue
 if($captureGuardProcess) {
  if($captureGuardProcess.Path -ne $captureGuardSession.candidate.executable -or (Get-CaptureExecutableSha256 $captureGuardProcess.Path) -ne $captureGuardSession.candidate.sha256){throw 'Ownership/hash mismatch'}
  if([Math]::Abs(($captureGuardProcess.StartTime.ToUniversalTime()-([DateTimeOffset]$captureGuardOwned.startedUtc).UtcDateTime).TotalSeconds) -gt 3){throw 'PID creation time mismatch'}
  node $ControllerPath mark --root $captureGuardRoot --label "$MaxSeconds-second batch deadline reached. Exact-owned controlled stop. Preserve gaps and upload."
  if($LASTEXITCODE -ne 0){throw 'Deadline marker rejected'}
  Stop-Process -Id $captureGuardProcess.Id
 }
}
$captureGuardState.status='DEADLINE FIRED: finish requested';$captureGuardState | ConvertTo-Json | Set-Content -LiteralPath $captureGuardFile
node $ControllerPath finish --root $captureGuardRoot
if($LASTEXITCODE -ne 0){throw 'Deadline finish rejected'}
