# Runs reeltest.js on the real page in headless Edge and prints its results (exit code 0 = all passed).
# Usage: powershell -ExecutionPolicy Bypass -File reeltest.ps1
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$utf8 = New-Object System.Text.UTF8Encoding $false
$u = 'file:///' + $here.Replace([string][char]92, '/') + '/'
$html = [IO.File]::ReadAllText("$here\index.html", $utf8)
$html = $html.Replace('<script src="engine.js"></script>', "<script src=`"${u}engine.js`"></script>")
$html = $html.Replace('<script src="app.js"></script>', "<script src=`"${u}app.js`"></script><script src=`"${u}reeltest.js`"></script>")
$tmp = Join-Path $env:TEMP 'tells_reeltest'
New-Item -ItemType Directory -Force $tmp | Out-Null
[IO.File]::WriteAllText("$tmp\reel.html", $html, $utf8)
$edge = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
$url = 'file:///' + $tmp.Replace([string][char]92, '/') + '/reel.html'
$dom = & $edge --headless=new --disable-gpu --no-first-run --allow-file-access-from-files "--user-data-dir=$tmp\prof" --virtual-time-budget=8000 --dump-dom $url 2>$null | Out-String
$m = [regex]::Match($dom, '<pre id="errdump">([\s\S]*?)</pre>')
if (-not $m.Success) { 'NO OUTPUT'; exit 3 }
$t = [System.Net.WebUtility]::HtmlDecode($m.Groups[1].Value)
$t
if ($t -match 'EXIT CODE 0') { exit 0 } else { exit 1 }
