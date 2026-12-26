param([switch]$CheckOnly, [int]$Port=5187)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$url="http://127.0.0.1:$Port/"
function Test-DesignEngine {
    try {
        $request=New-Object -ComObject WinHttp.WinHttpRequest.5.1
        $request.SetProxy(1)
        $request.SetTimeouts(500,500,500,1500)
        $request.Open('GET',$url,$false)
        $request.Option(6)=$false
        $request.Send()
    } catch { return $false }
    if ($request.Status -ne 200 -or $request.ResponseText -notmatch '<title>SE Design Engine</title>') {
        throw "端口 $Port 已被其他程序占用，请关闭该程序后重试。"
    }
    return $true
}
try {
    if (-not (Test-DesignEngine)) {
        $node=(Get-Command node.exe -ErrorAction SilentlyContinue).Source
        if (!$node) { $node=Join-Path $env:ProgramFiles 'nodejs\node.exe' }
        if (!(Test-Path $node)) { throw '未找到 Node.js，请安装 Node.js 24 后重试。' }
        if (!(Test-Path (Join-Path $root 'node_modules\vite\bin\vite.js'))) { throw "缺少依赖，请在 $root 运行 npm ci。" }
        $server=Start-Process -FilePath $node -WorkingDirectory $root -WindowStyle Hidden -ArgumentList "node_modules/vite/bin/vite.js --host 127.0.0.1 --port $Port --strictPort" -PassThru
        $deadline=(Get-Date).AddSeconds(30)
        while (!(Test-DesignEngine)) {
            if ($server.HasExited -or (Get-Date) -gt $deadline) { throw "启动失败，请检查端口 $Port 和项目依赖。" }
            Start-Sleep -Milliseconds 250
        }
        if ($CheckOnly) { Write-Output $server.Id }
    }
    if (!$CheckOnly) {
        $edge=Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
        if (Test-Path -LiteralPath $edge) {
            $profile=Join-Path $PSScriptRoot 'browser-data'
            Start-Process -FilePath $edge -ArgumentList "--app=$url --no-first-run --no-default-browser-check --user-data-dir=`"$profile`""
        } else { Start-Process $url }
        Add-Content -LiteralPath "$PSScriptRoot\launch.log" -Value "$(Get-Date -Format s) Started $url" -Encoding UTF8
    }
} catch {
    if ($CheckOnly) { throw }
    Add-Content -LiteralPath "$PSScriptRoot\launch.log" -Value "$(Get-Date -Format s) $_" -Encoding UTF8 -ErrorAction SilentlyContinue
    (New-Object -ComObject WScript.Shell).Popup($_.Exception.Message,0,'SE Design Engine',16) | Out-Null
    exit 1
}

