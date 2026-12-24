# 在自己的電腦上開啟關主頁。請點兩下 start-local.bat，不用直接執行這個檔案。
# 只有這台電腦連得到，區網和外部都連不進來。
$ErrorActionPreference = 'Stop'
$port = 8765
$page = "http://localhost:$port/host.html"
$root = [IO.Path]::GetFullPath($PSScriptRoot).TrimEnd([IO.Path]::DirectorySeparatorChar)
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.css' = 'text/css; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.mp3' = 'audio/mpeg'; '.mp4' = 'video/mp4'
}

function Open-HostPage {
  try { Start-Process 'chrome' $page } catch { Start-Process $page }
}

# Windows 不分大小寫，GitHub 會分。這裡也要求完全一樣，才不會本機正常、放上 GitHub 卻找不到檔案。
function Find-File([string]$urlPath) {
  $current = $root
  foreach ($name in $urlPath.Split('/')) {
    if ($name -eq '') { continue }
    if ($name -eq '..' -or $name.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) { return $null }
    $match = [IO.Directory]::GetFileSystemEntries($current) | Where-Object { [IO.Path]::GetFileName($_) -ceq $name }
    if (-not $match) { return $null }
    $current = [string]$match
    if (-not [IO.Directory]::Exists($current)) { break }
  }
  if ([IO.Directory]::Exists($current)) { $current = [IO.Path]::Combine($current, 'index.html') }
  if ([IO.File]::Exists($current)) { return $current }
  return $null
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$port/")
try {
  $listener.Start()
} catch {
  Write-Host '啟動失敗，可能已經開過了。請先找找看有沒有另一個同樣的視窗。'
  Write-Host $_.Exception.Message
  exit 1
}

Write-Host '搶答遊戲已啟動，請不要關閉這個視窗。'
Write-Host "關主頁：$page"
Write-Host '活動結束後，關掉這個視窗就會停止。'
if (-not $env:QUIZ_NO_BROWSER) { Open-HostPage }

while ($listener.IsListening) {
  $context = $listener.GetContext()
  $response = $context.Response
  try {
    $file = Find-File ([Uri]::UnescapeDataString($context.Request.Url.AbsolutePath))
    $response.Headers.Add('Cache-Control', 'no-cache')
    if ($file) {
      # 允許共用，這樣 Excel 還開著時也讀得到已經存檔的內容
      $stream = [IO.File]::Open($file, 'Open', 'Read', 'ReadWrite')
      $memory = New-Object IO.MemoryStream
      try { $stream.CopyTo($memory) } finally { $stream.Dispose() }
      $bytes = $memory.ToArray()
      $type = $types[[IO.Path]::GetExtension($file).ToLowerInvariant()]
      if (-not $type) { $type = 'application/octet-stream' }
      $response.ContentType = $type
      $response.ContentLength64 = $bytes.Length
      $response.OutputStream.Write($bytes, 0, $bytes.Length)
    } else {
      $response.StatusCode = 404
    }
  } catch {
    # 瀏覽器中途取消下載，或檔案暫時讀不到，都不要讓整個程式停掉
    Write-Host "讀取失敗：$($_.Exception.Message)"
    try { $response.StatusCode = 500 } catch { }
  } finally {
    try { $response.Close() } catch { }
  }
}
