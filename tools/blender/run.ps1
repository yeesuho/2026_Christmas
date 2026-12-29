# Builds Blender assets in parallel (max 3 at a time). Example: tools\blender\run.ps1 world nook home houses
param([Parameter(Mandatory, Position = 0)][string]$Script, [Parameter(ValueFromRemainingArguments)][string[]]$Parts)
$Max = 3
# BLENDER may name the program; otherwise the newest one in Downloads or Program Files is taken
$bl = if ($env:BLENDER) { $env:BLENDER } else { Get-ChildItem "$env:USERPROFILE\Downloads\blender-*\blender.exe", "$env:ProgramFiles\Blender Foundation\*\blender.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1 -ExpandProperty FullName }
if (-not $bl) { throw 'Blender not found: set $env:BLENDER to blender.exe' }
$log = Join-Path $env:TEMP 'xmas-blender'; New-Item -ItemType Directory -Force $log | Out-Null
$sw = [Diagnostics.Stopwatch]::StartNew(); $run = @{}; $queue = [Collections.Queue]::new($Parts); $all = @()
while ($queue.Count -or $run.Count) {
  while ($queue.Count -and $run.Count -lt $Max) { $n = $queue.Dequeue(); $run[$n] = Start-Process -FilePath $bl -ArgumentList @('-b', '--factory-startup', '-P', "`"$PSScriptRoot\$Script.py`"", '--', $n) -NoNewWindow -PassThru -RedirectStandardOutput "$log\$n.log" -RedirectStandardError "$log\$n.err"; $all += $n }
  Start-Sleep -Milliseconds 200
  foreach ($k in @($run.Keys)) { if ($run[$k].HasExited) { "{0,-8} {1,5:n1}s" -f $k, $sw.Elapsed.TotalSeconds; $run.Remove($k) } }
}
foreach ($n in $all) { "== $n"; Select-String -Path "$log\$n.log", "$log\$n.err" -Pattern '^(ASSET|EXPORT|LM range)|Traceback|Error|File ".*\.py"' | Where-Object { $_.Line -notmatch 'HIPEW' } | Select-Object -First 40 | ForEach-Object Line }
