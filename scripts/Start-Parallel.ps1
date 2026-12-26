$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path $PSScriptRoot -Parent)
$ports = @{
    'feature/sede-ui-ux' = 5210
    'feature/native-assets' = 5220
    'feature/kinematics' = 5230
    'feature/construction' = 5240
    'integration/sede' = 5250
}
$branch = git branch --show-current
if (!$branch -or !$ports.ContainsKey($branch)) { throw 'Use an assigned SEDE worktree.' }
$port = $ports[$branch]
if (!(Test-Path node_modules/vite/bin/vite.js)) { throw 'Install dependencies in this worktree with npm.cmd ci.' }
Write-Host "$branch http://127.0.0.1:$port/"
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port $port --strictPort
exit $LASTEXITCODE
