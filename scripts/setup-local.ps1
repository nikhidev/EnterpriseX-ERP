param([int]$DbPort=55442,[switch]$SkipDependencies)
$ErrorActionPreference='Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)
foreach ($tool in 'node.exe','npm.cmd','uv.exe','initdb.exe','psql.exe','pg_ctl.exe') {
  if (!(Get-Command $tool -ErrorAction SilentlyContinue)) { throw "Install $tool and add it to PATH." }
}
$runtime=Join-Path (Get-Location) '.runtime'
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
if (!(Test-Path .env)) {
  $dbSecret=([Guid]::NewGuid()).ToString('N')
  $jwtSecret=([Guid]::NewGuid()).ToString('N')+([Guid]::NewGuid()).ToString('N')
  $serviceKey=([Guid]::NewGuid()).ToString('N')
  @("DATABASE_URL=postgresql://enterprise:$dbSecret@127.0.0.1:$DbPort/enterprise","JWT_SECRET=$jwtSecret",
    "SERVICE_KEY=$serviceKey",("DEMO_PASSWORD="+[Guid]::NewGuid().ToString("N")),'API_PORT=44181',
    'ANALYTICS_URL=http://127.0.0.1:44182','ENABLE_SANDBOX_PAYMENT=true') | Set-Content -Encoding ascii .env
}
$uri=((Get-Content .env | Where-Object {$_ -like 'DATABASE_URL=*'}) -split '=',2)[1]
$database=[Uri]$uri
if ($database.Host -ne '127.0.0.1' -or $database.UserInfo -notmatch '^enterprise:[a-zA-Z0-9]+$' -or $database.AbsolutePath -ne '/enterprise') {
  throw 'setup-local.ps1 requires the generated local EnterpriseX DATABASE_URL. Use the manual setup section for external databases.'
}
if (!(Test-Path .runtime/postgres/PG_VERSION)) {
  $passwordFile=Join-Path $runtime 'pg-init-password'
  try {
    [IO.File]::WriteAllText($passwordFile,($database.UserInfo -split ':',2)[1]+[Environment]::NewLine)
    initdb.exe -D .runtime/postgres -U enterprise -A scram-sha-256 "--pwfile=$passwordFile" --encoding=UTF8
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL initialization failed.' }
  } finally { if (Test-Path $passwordFile) { Remove-Item -LiteralPath $passwordFile } }
}
pg_ctl.exe status -D .runtime/postgres | Out-Null
if ($LASTEXITCODE -ne 0) {
  pg_ctl.exe start -w -t 20 -D .runtime/postgres -l .runtime/postgres.log -o "-h 127.0.0.1 -p $($database.Port)"
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL startup failed.' }
}
$maintenance=$uri -replace '/enterprise$','/postgres'
$exists=psql.exe -X -t -A -c "SELECT 1 FROM pg_database WHERE datname='enterprise'" -d $maintenance
if ($LASTEXITCODE -ne 0) { throw 'Cannot read local database catalog.' }
if ($exists -ne '1') {
  psql.exe -X -v ON_ERROR_STOP=1 -c 'CREATE DATABASE enterprise' -d $maintenance
  if ($LASTEXITCODE -ne 0) { throw 'Cannot create local database.' }
}
if (!$SkipDependencies) {
npm.cmd ci --cache .npm-cache --no-fund --no-audit
if ($LASTEXITCODE -ne 0) { throw 'Node dependency installation failed.' }
$env:UV_CACHE_DIR=Join-Path $runtime 'uv-cache'
if (!(Test-Path .runtime/venv/Scripts/python.exe)) {
  uv.exe venv --python 3.12 .runtime/venv
  if ($LASTEXITCODE -ne 0) { throw 'Python environment creation failed.' }
}
uv.exe pip install --python .runtime/venv/Scripts/python.exe -r python/requirements.txt
if ($LASTEXITCODE -ne 0) { throw 'Python dependency installation failed.' }
}
npm.cmd run migrate
if ($LASTEXITCODE -ne 0) { throw 'Database migration failed.' }
npm.cmd run seed
if ($LASTEXITCODE -ne 0) { throw 'Database seed failed.' }
