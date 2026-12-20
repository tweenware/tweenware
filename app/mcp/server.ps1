# Tweenware AI link. Uses only what Windows already has (PowerShell), nothing to install.
#   server.ps1          starts the link on http://127.0.0.1:7777  (Tweenware's launcher does this for you)
#   server.ps1 -Stdio   MCP over stdin/stdout for AI apps that start a program (it starts the link if needed)
param([switch]$Stdio, [int]$Port = 7777)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSCommandPath
$base = "http://127.0.0.1:$Port"

if ($Stdio) {
  try { Invoke-RestMethod "$base/status" -TimeoutSec 2 | Out-Null }
  catch {
    Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`""
    for ($i = 0; $i -lt 20; $i++) { Start-Sleep -Milliseconds 300; try { Invoke-RestMethod "$base/status" -TimeoutSec 1 | Out-Null; break } catch {} }
  }
  $out = New-Object System.IO.StreamWriter([Console]::OpenStandardOutput(), (New-Object System.Text.UTF8Encoding $false))
  $in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), (New-Object System.Text.UTF8Encoding $false))
  while ($null -ne ($line = $in.ReadLine())) {
    if (-not $line.Trim()) { continue }
    try {
      $r = Invoke-WebRequest "$base/mcp" -Method Post -Body ([Text.Encoding]::UTF8.GetBytes($line)) -ContentType 'application/json; charset=utf-8' -UseBasicParsing
      if ($r.Content) { $out.WriteLine($r.Content); $out.Flush() }
    } catch {}
  }
  exit
}

Add-Type -AssemblyName System.Web.Extensions
$state = [hashtable]::Synchronized(@{
    queue = New-Object 'System.Collections.Concurrent.ConcurrentQueue[string]'
    results = New-Object 'System.Collections.Concurrent.ConcurrentDictionary[string,string]'
    gen = 0; connected = $false; ever = $false; lastSeen = [DateTime]::UtcNow; started = [DateTime]::UtcNow
    toolsRaw = [IO.File]::ReadAllText((Join-Path $here 'tools.json'), [Text.Encoding]::UTF8)
  })

$handler = {
  param($ctx, $state)
  Add-Type -AssemblyName System.Web.Extensions
  $js = New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $js.MaxJsonLength = [int]::MaxValue; $js.RecursionLimit = 100
  $req = $ctx.Request; $res = $ctx.Response
  $origin = $req.Headers['Origin']
  $path = $req.Url.AbsolutePath

  function Send($code, $text, $type = 'application/json') {
    $res.StatusCode = $code
    $res.ContentType = "$type; charset=utf-8"
    $res.Headers['Access-Control-Allow-Origin'] = $(if ($origin) { $origin } else { '*' })
    $res.Headers['Access-Control-Allow-Headers'] = 'content-type'
    $res.Headers['Access-Control-Allow-Private-Network'] = 'true'
    $res.Headers['Vary'] = 'Origin'
    $b = [Text.Encoding]::UTF8.GetBytes([string]$text)
    $res.ContentLength64 = $b.Length
    if ($b.Length) { $res.OutputStream.Write($b, 0, $b.Length) }
    $res.Close()
  }
  function ReadBody { $r = New-Object IO.StreamReader($req.InputStream, [Text.Encoding]::UTF8); $r.ReadToEnd() }
  function CallEditor($tool, $toolArgs) {
    if (-not $state.connected) { return @{ ok = $false; error = 'The Tweenware editor is not connected. Open Tweenware (its AI link starts automatically) and make sure the Connect AI button says "AI linked".' } }
    $id = [guid]::NewGuid().ToString('N')
    $state.queue.Enqueue($js.Serialize(@{ id = $id; tool = $tool; args = $toolArgs }))
    $end = [DateTime]::UtcNow.AddSeconds(60)
    while ([DateTime]::UtcNow -lt $end) {
      $r = $null
      if ($state.results.TryRemove($id, [ref]$r)) { return $js.DeserializeObject($r) }
      Start-Sleep -Milliseconds 20
    }
    return @{ ok = $false; error = 'The editor did not answer in time.' }
  }
  function ToolResult($name, $toolArgs) {
    $tools = $js.DeserializeObject($state.toolsRaw).tools
    if (-not ($tools | Where-Object { $_.name -eq $name })) { return @{ isError = $true; content = @(, @{ type = 'text'; text = "Unknown tool $name" }) } }
    $r = CallEditor $name $toolArgs
    if (-not $r.ok) { return @{ isError = $true; content = @(, @{ type = 'text'; text = [string]$r.error }) } }
    if ($r.result -is [System.Collections.IDictionary] -and $r.result.ContainsKey('images')) {
      $c = New-Object System.Collections.ArrayList
      foreach ($i in $r.result.images) {
        [void]$c.Add(@{ type = 'text'; text = "Frame at $($i.t)s" })
        [void]$c.Add(@{ type = 'image'; data = ($i.dataUrl -replace '^data:[^,]*,', ''); mimeType = 'image/png' })
      }
      return @{ content = [object[]]$c.ToArray() }
    }
    return @{ content = @(, @{ type = 'text'; text = $js.Serialize($r.result) }) }
  }
  function Rpc($msg) {
    $id = $msg.id; $m = $msg.method
    $reply = { param($result) @{ jsonrpc = '2.0'; id = $id; result = $result } }
    switch ($m) {
      'initialize' {
        $v = $(if ($msg.params -and $msg.params.protocolVersion) { $msg.params.protocolVersion } else { '2025-03-26' })
        return & $reply @{ protocolVersion = $v; capabilities = @{ tools = @{} }; serverInfo = @{ name = 'tweenware'; version = '1.1.0' }; instructions = $js.DeserializeObject($state.toolsRaw).instructions }
      }
      'ping' { return & $reply @{} }
      'tools/list' { return & $reply @{ tools = $js.DeserializeObject($state.toolsRaw).tools } }
      'tools/call' { return & $reply (ToolResult $msg.params.name $msg.params.arguments) }
      default {
        if (-not $msg.ContainsKey('id')) { return $null }
        return @{ jsonrpc = '2.0'; id = $id; error = @{ code = -32601; message = "Method not found: $m" } }
      }
    }
  }

  try {
    if ($req.HttpMethod -eq 'OPTIONS') { return Send 204 '' }

    if ($path -eq '/status') { return Send 200 ($js.Serialize(@{ editorConnected = [bool]$state.connected })) }

    if ($path.StartsWith('/bridge/')) {
      # Only the editor (a local file or the Tweenware site) may use the bridge.
      if ($origin -and $origin -ne 'null' -and $origin -ne 'https://tweenware.github.io') { return Send 403 '{"error":"forbidden"}' }
      if ($path -eq '/bridge/local-models' -or $path -eq '/bridge/local-chat') {
        if ($origin -ne 'null') { return Send 403 '{"error":"Desktop app only"}' }
        try {
          $client = New-Object Net.WebClient
          $client.Proxy = $null
          $client.Encoding = [Text.Encoding]::UTF8
          if ($path -eq '/bridge/local-models' -and $req.HttpMethod -eq 'GET') {
            return Send 200 ($client.DownloadString('http://127.0.0.1:11434/api/tags'))
          }
          if ($path -eq '/bridge/local-chat' -and $req.HttpMethod -eq 'POST') {
            $client.Headers['Content-Type'] = 'application/json'
            return Send 200 ($client.UploadString('http://127.0.0.1:11434/api/chat', 'POST', (ReadBody)))
          }
          return Send 405 '{"error":"Method not allowed"}'
        } catch {
          return Send 502 ($js.Serialize(@{ error = "Could not contact Ollama. Ensure it is running and the selected model is installed. $($_.Exception.Message)" }))
        } finally { if ($client) { $client.Dispose() } }
      }
      if ($path -eq '/bridge/events') {
        $res.StatusCode = 200; $res.ContentType = 'text/event-stream'; $res.SendChunked = $true
        $res.Headers['Cache-Control'] = 'no-cache'
        $res.Headers['Access-Control-Allow-Origin'] = $(if ($origin) { $origin } else { '*' })
        $res.Headers['Access-Control-Allow-Private-Network'] = 'true'
        $state.gen++; $mine = $state.gen; $state.connected = $true; $state.ever = $true
        $out = $res.OutputStream
        $write = { param($s) $b = [Text.Encoding]::UTF8.GetBytes($s); $out.Write($b, 0, $b.Length); $out.Flush() }
        try {
          & $write ": hello`n`n"
          $last = [DateTime]::UtcNow
          while ($state.gen -eq $mine) {
            $cmd = $null
            if ($state.queue.TryDequeue([ref]$cmd)) { & $write "event: cmd`ndata: $cmd`n`n"; $last = [DateTime]::UtcNow }
            else {
              Start-Sleep -Milliseconds 40
              if (([DateTime]::UtcNow - $last).TotalSeconds -gt 10) { & $write ": ping`n`n"; $last = [DateTime]::UtcNow }
            }
            $state.lastSeen = [DateTime]::UtcNow
          }
        } catch {} finally {
          if ($state.gen -eq $mine) { $state.connected = $false }
          try { $res.Close() } catch {}
        }
        return
      }
      if ($path -like '/bridge/result/*' -and $req.HttpMethod -eq 'POST') {
        $state.results[$path.Substring('/bridge/result/'.Length)] = (ReadBody)
        return Send 200 '{"ok":true}'
      }
      return Send 404 '{"error":"not found"}'
    }

    # Everything below is for AI apps. Web pages always send an Origin header and are refused.
    if ($origin) { return Send 403 '{"error":"browser requests are not allowed"}' }

    if ($path -eq '/' -and $req.HttpMethod -eq 'GET') {
      $cfg = $js.DeserializeObject($state.toolsRaw)
      $list = ($cfg.tools | ForEach-Object { "- $($_.name): $($_.description)" }) -join "`n"
      return Send 200 ("Tweenware AI link is running.`n`n$($cfg.instructions)`n`nConnect with MCP: POST http://127.0.0.1:7777/mcp (JSON-RPC, Streamable HTTP).`nOr without MCP: POST http://127.0.0.1:7777/api/<tool> with a JSON body (for example {`"t`":1} to /api/screenshot). Full schemas: GET /tools.`n`nTools:`n$list`n") 'text/plain'
    }
    if ($path -eq '/tools' -and $req.HttpMethod -eq 'GET') { return Send 200 $state.toolsRaw }
    if ($path -like '/api/*' -and $req.HttpMethod -eq 'POST') {
      $body = ReadBody
      $a = $(if ($body.Trim()) { $js.DeserializeObject($body) } else { @{} })
      $name = $path.Substring(5)
      if (-not ($js.DeserializeObject($state.toolsRaw).tools | Where-Object { $_.name -eq $name })) { return Send 404 ($js.Serialize(@{ error = "Unknown tool $name. GET /tools lists them." })) }
      $raw = CallEditor $name $a
      if (-not $raw.ok) { return Send 400 ($js.Serialize(@{ error = [string]$raw.error })) }
      return Send 200 ($js.Serialize($raw.result))
    }
    if ($path -eq '/mcp') {
      if ($req.HttpMethod -ne 'POST') { return Send 405 '{"error":"use POST"}' }
      $msg = $js.DeserializeObject((ReadBody))
      if ($msg -is [System.Collections.IList]) {
        $outs = @($msg | ForEach-Object { Rpc $_ } | Where-Object { $_ })
        if (-not $outs.Count) { return Send 202 '' }
        return Send 200 ($js.Serialize($outs))
      }
      $out = Rpc $msg
      if (-not $out) { return Send 202 '' }
      return Send 200 ($js.Serialize($out))
    }
    Send 404 '{"error":"not found"}'
  } catch {
    try { Send 500 ($js.Serialize(@{ error = $_.Exception.Message })) } catch {}
  }
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
try { $listener.Start() } catch { Write-Host "Port $Port is already in use. Is the AI link already running?"; exit 1 }
Write-Host "Tweenware AI link is running at $base (MCP: $base/mcp). Close this window to stop it."
$pool = [runspacefactory]::CreateRunspacePool(1, 24)
$pool.Open()
$jobs = New-Object System.Collections.ArrayList
try {
  while ($listener.IsListening) {
    $async = $listener.BeginGetContext($null, $null)
    while (-not $async.AsyncWaitHandle.WaitOne(1000)) {
      # Quit by itself once the editor has been closed for a while, so nothing is left running.
      $idle = ([DateTime]::UtcNow - $state.lastSeen).TotalSeconds
      if (-not $state.connected -and (($state.ever -and $idle -gt 90) -or (-not $state.ever -and ([DateTime]::UtcNow - $state.started).TotalMinutes -gt 15))) { exit }
      foreach ($j in @($jobs | Where-Object { $_.h.IsCompleted })) { $j.ps.Dispose(); $jobs.Remove($j) }
    }
    $ctx = $listener.EndGetContext($async)
    $ps = [powershell]::Create()
    $ps.RunspacePool = $pool
    [void]$ps.AddScript($handler).AddArgument($ctx).AddArgument($state)
    [void]$jobs.Add(@{ ps = $ps; h = $ps.BeginInvoke() })
  }
} finally { $listener.Stop() }
