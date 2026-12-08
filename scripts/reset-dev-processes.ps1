$workspace = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$debugExecutable = Join-Path $workspace 'src-tauri\target\debug\buff-sentinel.exe'
$killed = @()

$listenerProcessIds = @(
  Get-NetTCPConnection -LocalPort 5274 -State Listen -ErrorAction SilentlyContinue |
    Select-Object -ExpandProperty OwningProcess -Unique
)

foreach ($listenerProcessId in $listenerProcessIds) {
  if (-not $listenerProcessId) {
    continue
  }
  $candidate = Get-CimInstance Win32_Process -Filter "ProcessId=$listenerProcessId" -ErrorAction SilentlyContinue
  if (
    $candidate -and
    $candidate.Name -eq 'node.exe' -and
    $candidate.CommandLine -like "*$workspace*" -and
    $candidate.CommandLine -like '*vite*'
  ) {
    Stop-Process -Id $listenerProcessId -Force -ErrorAction SilentlyContinue
    $killed += "Vite($listenerProcessId)"
  }
}

$debugProcesses = Get-CimInstance Win32_Process -Filter "Name='buff-sentinel.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.ExecutablePath -eq $debugExecutable }

foreach ($debugProcess in $debugProcesses) {
  Stop-Process -Id $debugProcess.ProcessId -Force -ErrorAction SilentlyContinue
  $killed += "BuffFlow($($debugProcess.ProcessId))"
}

if ($killed.Count -gt 0) {
  Write-Host "Cleaned stale development processes: $($killed -join ', ')"
}
