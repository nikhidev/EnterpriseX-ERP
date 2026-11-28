param([int]$WebPort = 44180)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $project
if (!(Test-Path .env) -or !(Test-Path .runtime/venv/Scripts/python.exe)) {
  throw 'Set up PostgreSQL, .env, and the Python virtual environment as described in the README.'
}
$settings = Get-Content .env | Where-Object { $_ -match '^[A-Z_][A-Z0-9_]*=' }
foreach ($line in $settings) {
  $name,$value = $line -split '=',2
  [Environment]::SetEnvironmentVariable($name,$value,'Process')
}
if (!$env:ANALYTICS_URL -or !$env:API_PORT) { throw 'Set ANALYTICS_URL and API_PORT in .env.' }
if (Test-Path .runtime/postgres/PG_VERSION) {
  $database = [Uri]$env:DATABASE_URL
  if ($database.Host -ne '127.0.0.1' -or $database.Port -lt 1) { throw 'Unexpected local PostgreSQL URL.' }
  pg_ctl.exe status -D .runtime/postgres | Out-Null
  if ($LASTEXITCODE -ne 0) {
    pg_ctl.exe start -w -t 45 -D .runtime/postgres -l .runtime/postgres.log -o "-h 127.0.0.1 -p $($database.Port)"
    if ($LASTEXITCODE -ne 0) { throw 'EnterpriseX PostgreSQL did not start.' }
  }
}
$processing = [Uri]$env:ANALYTICS_URL
$env:ERP_API_URL = "http://127.0.0.1:$env:API_PORT"
$env:NEXT_TELEMETRY_DISABLED = '1'
function Start-LocalService($name,$executable,$arguments) {
  Start-Process -FilePath $executable -ArgumentList $arguments -WorkingDirectory $project -WindowStyle Hidden -PassThru -RedirectStandardOutput ".runtime/$name.stdout.log" -RedirectStandardError ".runtime/$name.stderr.log"
}
function Wait-LocalService($name,$url,$process) {
  for ($attempt=0; $attempt -lt 90; $attempt++) {
    if ($process.HasExited) { throw "$name exited. See .runtime/$name.stderr.log." }
    try {
      $response = Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 2
      if ($response.StatusCode -eq 200) { return }
    } catch {}
    Start-Sleep -Milliseconds 500
  }
  throw "Could not verify $name at $url."
}
$services = @()
try {
  foreach ($port in @($WebPort,[int]$env:API_PORT,$processing.Port)) {
    $probe = [Net.Sockets.TcpClient]::new()
    try { $probe.Connect('127.0.0.1',$port); $occupied=$true } catch { $occupied=$false } finally { $probe.Dispose() }
    if ($occupied) { throw "Port $port is already occupied." }
  }
  $python = Start-LocalService 'processing' "$project/.runtime/venv/Scripts/python.exe" "-m uvicorn main:app --app-dir python --host 127.0.0.1 --port $($processing.Port)"
  $services += $python
  Wait-LocalService 'processing' "$env:ANALYTICS_URL/health" $python
  $api = Start-LocalService 'api' 'node.exe' 'api/server.mjs'
  $services += $api
  Wait-LocalService 'api' "$env:ERP_API_URL/ready" $api
  $env:LOCAL_WORKER = 'true'
  $worker = Start-LocalService 'worker' 'node.exe' 'api/worker.mjs'
  $services += $worker
  $web = Start-LocalService 'web' 'node.exe' "node_modules/next/dist/bin/next dev -H 127.0.0.1 -p $WebPort"
  $services += $web
  Wait-LocalService 'web' "http://127.0.0.1:$WebPort/" $web
  $services | ForEach-Object { "$($_.Id)|$($_.StartTime.ToUniversalTime().Ticks)" } | Set-Content .runtime/server-pids.txt
  Write-Output "EnterpriseX is ready at http://127.0.0.1:$WebPort/"
} catch {
  foreach ($service in $services) { if (!$service.HasExited) { Stop-Process -Id $service.Id } }
  throw
}
