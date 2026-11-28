$ErrorActionPreference='Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
if (!(Test-Path .runtime/server-pids.txt)) { return }
foreach ($line in Get-Content .runtime/server-pids.txt) {
  $record=$line -split '\|',2
  if ($record.Count -ne 2 -or $record[0] -notmatch '^\d+$') { continue }
  $process=Get-Process -Id ([int]$record[0]) -ErrorAction SilentlyContinue
  if ($process -and $process.StartTime.ToUniversalTime().Ticks.ToString() -eq $record[1]) {
    Stop-Process -Id $process.Id
  }
}
Remove-Item -LiteralPath .runtime/server-pids.txt
