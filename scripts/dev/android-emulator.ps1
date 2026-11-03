param([ValidatePattern('^[A-Za-z0-9_.-]+$')][string]$Avd = 'Lens_API_36', [int]$Port = 5554)
$ErrorActionPreference = 'Stop'
$sdkPath = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android/Sdk' }
$adbPath = Join-Path $sdkPath 'platform-tools/adb.exe'
$emulatorPath = Join-Path $sdkPath 'emulator/emulator.exe'
if (!(Test-Path -LiteralPath $emulatorPath)) { throw 'Android Emulator is missing from the SDK.' }
if ($Port -lt 5554 -or $Port -gt 5682 -or $Port % 2) { throw 'Emulator port must be an even number from 5554 to 5682.' }
$serial = "emulator-$Port"
$devices = & $adbPath devices
if (!($devices -match "^$serial\s")) {
  $installed = & $emulatorPath -list-avds
  if ($Avd -notin $installed) { throw "AVD '$Avd' is not installed." }
  $logPath = Join-Path $PSScriptRoot '../../.harness'
  New-Item -ItemType Directory -Force -Path $logPath | Out-Null
  Start-Process -FilePath $emulatorPath -ArgumentList '-avd', $Avd, '-port', $Port, '-no-window', '-no-snapshot', '-no-boot-anim', '-gpu', 'host', '-feature', '-Vulkan', '-memory', '1024', '-cores', '2', '-no-audio', '-skin', '480x800' -WindowStyle Hidden -RedirectStandardOutput (Join-Path $logPath 'emulator.log') -RedirectStandardError (Join-Path $logPath 'emulator-error.log')
}
$deadline = (Get-Date).AddMinutes(5)
do {
  try { $boot = & $adbPath -s $serial shell getprop sys.boot_completed 2>$null }
  catch { $boot = '' }
  if ($boot -match '^1$') {
    & $adbPath -s $serial shell wm density 160
    & $adbPath -s $serial reverse tcp:3000 tcp:3000
    & $adbPath -s $serial reverse tcp:8081 tcp:8081
    if ($LASTEXITCODE -ne 0) { throw 'Could not configure emulator port forwarding.' }
    Write-Output "$Avd ready ($serial); backend :3000 and Metro :8081 forwarded."
    exit 0
  }
  Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)
throw "Emulator did not boot within five minutes. See .harness/emulator-error.log."
