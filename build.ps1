# Bundles index.html + engine.js + app.js into one self-contained file, tells.html, and stamps the build date.
# Same as build.js, for machines without Node. Run:  powershell -ExecutionPolicy Bypass -File build.ps1
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$date = (Get-Date).ToString('yyyy-MM-dd')
$utf8 = New-Object System.Text.UTF8Encoding $false
$html = [IO.File]::ReadAllText("$here\index.html", $utf8)
foreach ($f in 'engine.js', 'app.js') {
  $code = [IO.File]::ReadAllText("$here\$f", $utf8)
  if ($f -eq 'app.js') { $code = $code.Replace("'__BUILD_DATE__'", "'$date'") }
  $tag = "<script src=`"$f`"></script>"
  $i = $html.IndexOf($tag)
  if ($i -lt 0) { throw "script tag for $f not found in index.html" }
  $html = $html.Substring(0, $i) + "<script>`n" + $code + "`n</script>" + $html.Substring($i + $tag.Length)
}
[IO.File]::WriteAllText("$here\tells.html", $html, $utf8)
"wrote tells.html ($($html.Length) chars, built $date)"
