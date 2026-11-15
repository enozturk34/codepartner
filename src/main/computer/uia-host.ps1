# CodePartner Windows UI Automation host.
# Yerel UIA COM API'si (UIAutomationCore) C# interop ile kullanılır ($CP_NATIVE_SRC — uia-native.cs).
# stdin'den satır başına bir JSON istek okur: {"id":1,"cmd":"list_windows","args":{...}}
# stdout'a "@@CP@@" önekli JSON yanıt yazar: {"id":1,"ok":true,"result":...}
# Bu betik dosya olarak değil, scriptblock olarak yüklenir (çalıştırma ilkesi değiştirilmez).

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition $CP_NATIVE_SRC -Language CSharp

Add-Type -Language CSharp -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class CpNative {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  [DllImport("user32.dll", SetLastError = true)] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public KEYBDINPUT ki; public long pad; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  public static void TypeUnicode(string text) {
    foreach (char c in text) {
      INPUT down = new INPUT(); down.type = 1; down.ki.wScan = c; down.ki.dwFlags = 0x0004;
      INPUT up = new INPUT(); up.type = 1; up.ki.wScan = c; up.ki.dwFlags = 0x0004 | 0x0002;
      SendInput(2, new INPUT[] { down, up }, Marshal.SizeOf(typeof(INPUT)));
      System.Threading.Thread.Sleep(2);
    }
  }
}
'@
[void][CpNative]::SetProcessDPIAware()

$U = [CpUiaNative.Uia]
$P_BOUNDS = 30001; $P_PID = 30002; $P_NAME = 30005; $P_ENABLED = 30010; $P_AID = 30011; $P_CLASS = 30012
$P_PASSWORD = 30019; $P_HWND = 30020; $P_OFFSCREEN = 30022; $P_VALUE = 30045; $P_READONLY = 30046
$global:refs = @{}
$global:refSeq = 0

function Out-Result($id, $ok, $payload) {
  $o = if ($ok) { @{ id = $id; ok = $true; result = $payload } } else { @{ id = $id; ok = $false; error = $payload.message; code = $payload.code } }
  [Console]::Out.WriteLine('@@CP@@' + ($o | ConvertTo-Json -Compress -Depth 8))
  [Console]::Out.Flush()
}

function Fail($code, $message) { throw [System.Exception]::new("$code|$message") }

function Proc-Name($procId) {
  try { return (Get-Process -Id $procId -ErrorAction Stop).ProcessName } catch { return '' }
}

function Rect($el) {
  $b = $U::Bounds($el)
  if (-not $b -or $b.Length -lt 4 -or $b[2] -le 0) { return $null }
  return @{ x = [int]$b[0]; y = [int]$b[1]; w = [int]$b[2]; h = [int]$b[3] }
}

function Window-Of($handle) {
  if (-not $handle) { Fail 'BAD_ARGS' 'Pencere tanıtıcısı gerekli' }
  try { return $U::FromHandle([int64]$handle) } catch { Fail 'NOT_FOUND' "Pencere bulunamadı: $handle" }
}

function Register($el) {
  $global:refSeq++
  $id = 'e' + $global:refSeq
  if ($global:refs.Count -ge 5000) { $global:refs = @{} }
  $global:refs[$id] = $el
  return $id
}

function Resolve-Ref($ref) {
  $el = $global:refs[[string]$ref]
  if (-not $el) { Fail 'STALE_REF' "Öğe referansı bulunamadı veya süresi doldu: $ref. desktop_inspect veya desktop_find ile yeniden alın." }
  if (-not $U::Alive($el)) { Fail 'STALE_REF' "Öğe artık mevcut değil: $ref" }
  return $el
}

function Value-Of($el) {
  if ($U::Bool($el, $P_PASSWORD)) { return $null }
  $v = $U::Prop($el, $P_VALUE)
  if ($v -is [string]) { return $v }
  return $null
}

function Describe($el, $withRef) {
  $procId = $U::Int($el, $P_PID)
  $d = @{
    name = $U::Str($el, $P_NAME)
    type = $U::TypeName($el)
    automationId = $U::Str($el, $P_AID)
    className = $U::Str($el, $P_CLASS)
    enabled = $U::Bool($el, $P_ENABLED)
    password = $U::Bool($el, $P_PASSWORD)
    pid = $procId
    process = (Proc-Name $procId)
    bounds = (Rect $el)
    patterns = @($U::Patterns($el))
  }
  $v = Value-Of $el
  if ($v -ne $null) { $d.value = $v }
  if ($withRef) { $d.ref = (Register $el) }
  return $d
}

function Cmd-ListWindows($a) {
  $fg = [CpNative]::GetForegroundWindow().ToInt64()
  $out = @()
  foreach ($w in $U::Children($U::Root())) {
    $title = $U::Str($w, $P_NAME)
    if ($U::Bool($w, $P_OFFSCREEN) -or [string]::IsNullOrWhiteSpace($title)) { continue }
    $hwnd = $U::Int($w, $P_HWND)
    $procId = $U::Int($w, $P_PID)
    $out += @{ handle = $hwnd; title = $title; process = (Proc-Name $procId); pid = $procId; bounds = (Rect $w); focused = ($hwnd -eq $fg) }
  }
  return ,$out
}

function Cmd-Focus($a) {
  $w = Window-Of $a.handle
  $h = [IntPtr][int64]$a.handle
  if ([CpNative]::IsIconic($h)) { [void][CpNative]::ShowWindow($h, 9) }
  [void][CpNative]::SetForegroundWindow($h)
  try { $U::Focus($w) } catch {}
  return @{ focused = $true; title = $U::Str($w, $P_NAME) }
}

function Cmd-Inspect($a) {
  $w = Window-Of $a.handle
  $script:maxNodes = if ($a.max) { [int]$a.max } else { 200 }
  $script:maxDepth = if ($a.depth) { [int]$a.depth } else { 4 }
  $script:lines = New-Object System.Collections.Generic.List[string]
  $script:count = 0
  function Walk($el, $depth) {
    if ($script:count -ge $script:maxNodes -or $depth -gt $script:maxDepth) { return }
    $ref = Register $el
    $password = $U::Bool($el, $P_PASSWORD)
    $label = if ($password) { '[parola alanı]' } else { $U::Str($el, $P_NAME) }
    $extra = @()
    $aid = $U::Str($el, $P_AID)
    if ($aid) { $extra += "id=$aid" }
    if (-not $U::Bool($el, $P_ENABLED)) { $extra += 'devre dışı' }
    $pats = ($U::Patterns($el)) -join ','
    if ($pats) { $extra += "desenler=$pats" }
    $v = Value-Of $el
    if ($v) { if ($v.Length -gt 80) { $v = $v.Substring(0, 80) + '…' }; $extra += "değer=""$v""" }
    $script:lines.Add(('  ' * $depth) + "[$ref] $($U::TypeName($el)) ""$label"" " + ($extra -join ' '))
    $script:count++
    $child = $U::FirstChild($el)
    while ($child -ne $null -and $script:count -lt $script:maxNodes) {
      Walk $child ($depth + 1)
      $child = $U::NextSibling($child)
    }
  }
  Walk $w 0
  return @{ title = $U::Str($w, $P_NAME); process = (Proc-Name ($U::Int($w, $P_PID))); tree = ($script:lines -join "`n"); truncated = ($script:count -ge $script:maxNodes) }
}

function Cmd-Find($a) {
  $w = Window-Of $a.handle
  $max = if ($a.max) { [int]$a.max } else { 20 }
  $out = @()
  foreach ($el in $U::Descendants($w)) {
    if ($a.name -and $U::Str($el, $P_NAME) -ne [string]$a.name) { continue }
    if ($a.nameContains -and ($U::Str($el, $P_NAME)).IndexOf([string]$a.nameContains, [StringComparison]::OrdinalIgnoreCase) -lt 0) { continue }
    if ($a.automationId -and $U::Str($el, $P_AID) -ne [string]$a.automationId) { continue }
    if ($a.controlType -and $U::TypeName($el) -ne [string]$a.controlType) { continue }
    $out += (Describe $el $true)
    if ($out.Count -ge $max) { break }
  }
  return ,$out
}

function Cmd-Describe($a) {
  $el = Resolve-Ref $a.ref
  return (Describe $el $false)
}

function Cmd-Invoke($a) {
  $el = Resolve-Ref $a.ref
  if (-not $U::Bool($el, $P_ENABLED)) { Fail 'DISABLED' 'Öğe devre dışı' }
  $action = $U::Activate($el)
  if (-not $action) { Fail 'NO_PATTERN' 'Öğe tıklama/değiştirme desenini desteklemiyor; desktop_click ile koordinat tıklaması deneyin.' }
  return @{ action = $action; name = $U::Str($el, $P_NAME) }
}

function Cmd-SetValue($a) {
  $el = Resolve-Ref $a.ref
  if ($U::Bool($el, $P_PASSWORD)) { Fail 'PASSWORD_FIELD' 'Parola alanlarına yazmak engellidir.' }
  if ($U::Bool($el, $P_READONLY)) { Fail 'READ_ONLY' 'Öğe salt okunur' }
  if (-not $U::SetValue($el, [string]$a.text)) { Fail 'NO_PATTERN' 'Öğe değer atamayı desteklemiyor; odaklayıp desktop_type kullanın.' }
  return @{ value = (Value-Of $el) }
}

function Cmd-Click($a) {
  $x = $a.x; $y = $a.y
  if ($a.ref) {
    $el = Resolve-Ref $a.ref
    $r = Rect $el
    if (-not $r) { Fail 'NO_BOUNDS' 'Öğenin ekran konumu yok' }
    $x = $r.x + [int]($r.w / 2); $y = $r.y + [int]($r.h / 2)
  }
  [void][CpNative]::SetCursorPos([int]$x, [int]$y)
  Start-Sleep -Milliseconds 40
  $down = 0x0002; $up = 0x0004
  if ($a.button -eq 'right') { $down = 0x0008; $up = 0x0010 }
  $n = if ($a.double) { 2 } else { 1 }
  for ($i = 0; $i -lt $n; $i++) { [CpNative]::mouse_event($down, 0, 0, 0, [UIntPtr]::Zero); [CpNative]::mouse_event($up, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60 }
  return @{ x = [int]$x; y = [int]$y }
}

function Cmd-Type($a) {
  [CpNative]::TypeUnicode([string]$a.text)
  return @{ typed = ([string]$a.text).Length }
}

$VK = @{ ctrl = 0x11; control = 0x11; shift = 0x10; alt = 0x12; win = 0x5B; enter = 0x0D; return = 0x0D; tab = 0x09; esc = 0x1B; escape = 0x1B; backspace = 0x08; delete = 0x2E; del = 0x2E; space = 0x20; up = 0x26; down = 0x28; left = 0x25; right = 0x27; home = 0x24; end = 0x23; pageup = 0x21; pagedown = 0x22; f1 = 0x70; f2 = 0x71; f3 = 0x72; f4 = 0x73; f5 = 0x74; f6 = 0x75; f7 = 0x76; f8 = 0x77; f9 = 0x78; f10 = 0x79; f11 = 0x7A; f12 = 0x7B }
function Cmd-Key($a) {
  $parts = ([string]$a.combo).ToLower().Split('+') | ForEach-Object { $_.Trim() } | Where-Object { $_ }
  $codes = @()
  foreach ($p in $parts) {
    if ($VK.ContainsKey($p)) { $codes += [byte]$VK[$p] }
    elseif ($p.Length -eq 1 -and $p -match '[a-z0-9]') { $codes += [byte][char]$p.ToUpper() }
    else { Fail 'BAD_ARGS' "Bilinmeyen tuş: $p" }
  }
  foreach ($c in $codes) { [CpNative]::keybd_event($c, 0, 0, [UIntPtr]::Zero) }
  [array]::Reverse($codes)
  foreach ($c in $codes) { [CpNative]::keybd_event($c, 0, 2, [UIntPtr]::Zero) }
  return @{ combo = $a.combo }
}

# Pencere görüntüsü PrintWindow ile pencerenin kendi içeriğinden alınır: üstündeki başka pencereler (ve onların
# içeriği) görüntüye girmez; pencere görünür masaüstünde olmasa da çalışır. Görünmez kenarlıklar kırpılır.
function Capture-Window([IntPtr]$hwnd) {
  $wr = New-Object CpNative+RECT
  if (-not [CpNative]::GetWindowRect($hwnd, [ref]$wr)) { return $null }
  $ww = $wr.Right - $wr.Left; $wh = $wr.Bottom - $wr.Top
  if ($ww -le 0 -or $wh -le 0) { return $null }
  $full = New-Object System.Drawing.Bitmap([int]$ww, [int]$wh)
  $g = [System.Drawing.Graphics]::FromImage($full)
  $hdc = $g.GetHdc()
  $ok = [CpNative]::PrintWindow($hwnd, $hdc, 2)  # PW_RENDERFULLCONTENT
  $g.ReleaseHdc($hdc); $g.Dispose()
  if (-not $ok) { $full.Dispose(); return $null }
  # DWMWA_EXTENDED_FRAME_BOUNDS (9): görünür çerçeve
  $fr = New-Object CpNative+RECT
  $vis = @{ x = $wr.Left; y = $wr.Top; w = $ww; h = $wh }
  if ([CpNative]::DwmGetWindowAttribute($hwnd, 9, [ref]$fr, 16) -eq 0) {
    $cx = [Math]::Max(0, $fr.Left - $wr.Left); $cy = [Math]::Max(0, $fr.Top - $wr.Top)
    $cw = [Math]::Min($fr.Right - $fr.Left, $ww - $cx); $ch = [Math]::Min($fr.Bottom - $fr.Top, $wh - $cy)
    if ($cw -gt 0 -and $ch -gt 0 -and ($cw -lt $ww -or $ch -lt $wh)) {
      $crop = $full.Clone((New-Object System.Drawing.Rectangle($cx, $cy, $cw, $ch)), $full.PixelFormat)
      $full.Dispose(); $full = $crop
      $vis = @{ x = $fr.Left; y = $fr.Top; w = $cw; h = $ch }
    }
  }
  return @{ bmp = $full; rect = $vis }
}

function Cmd-Screenshot($a) {
  $bmp = $null
  if ($a.handle) {
    $w = Window-Of $a.handle
    $r = Rect $w
    if (-not $r) { Fail 'NO_BOUNDS' 'Pencere görünür değil' }
    $cap = Capture-Window ([IntPtr][int64]$a.handle)
    if ($cap) { $bmp = $cap.bmp; $r = $cap.rect }
  } else {
    $vs = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $r = @{ x = $vs.X; y = $vs.Y; w = $vs.Width; h = $vs.Height }
  }
  if (-not $bmp) {
    # Tam ekran (veya PrintWindow başarısız): ekrandan kopyala — yalnızca görünür masaüstünde mümkündür
    $bmp = New-Object System.Drawing.Bitmap([int]$r.w, [int]$r.h)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try { $g.CopyFromScreen([int]$r.x, [int]$r.y, 0, 0, $bmp.Size) }
    catch { $g.Dispose(); $bmp.Dispose(); Fail 'NO_SCREEN' 'Ekran görüntüsü alınamadı (masaüstü görünür değil veya kilitli)' }
    $g.Dispose()
  }
  $maxW = if ($a.maxWidth) { [int]$a.maxWidth } else { 1600 }
  if ($bmp.Width -gt $maxW) {
    $scale = $maxW / $bmp.Width
    $small = New-Object System.Drawing.Bitmap($bmp, [int]($bmp.Width * $scale), [int]($bmp.Height * $scale))
    $bmp.Dispose(); $bmp = $small
  }
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  $res = @{ png = $b64; width = $bmp.Width; height = $bmp.Height; origin = $r }
  $bmp.Dispose(); $ms.Dispose()
  return $res
}

function Cmd-Target($a) {
  # İzin kontrolü için: işlemin hedeflediği öğe/pencerenin süreci ve parola alanı olup olmadığı
  if ($a.ref) { $el = Resolve-Ref $a.ref; $procId = $U::Int($el, $P_PID); return @{ process = (Proc-Name $procId); pid = $procId; password = $U::Bool($el, $P_PASSWORD); name = $U::Str($el, $P_NAME) } }
  if ($a.handle) { $w = Window-Of $a.handle; $procId = $U::Int($w, $P_PID); return @{ process = (Proc-Name $procId); pid = $procId; password = $false; name = $U::Str($w, $P_NAME) } }
  $fg = [CpNative]::GetForegroundWindow().ToInt64()
  try {
    $w = $U::FromHandle($fg)
    $f = $U::Focused()
    $pw = if ($f) { $U::Bool($f, $P_PASSWORD) } else { $false }
    $procId = $U::Int($w, $P_PID)
    return @{ process = (Proc-Name $procId); pid = $procId; password = $pw; name = $U::Str($w, $P_NAME) }
  } catch { return @{ process = ''; password = $false; name = '' } }
}

$handlers = @{
  list_windows = ${function:Cmd-ListWindows}; focus = ${function:Cmd-Focus}; inspect = ${function:Cmd-Inspect}; find = ${function:Cmd-Find}
  describe = ${function:Cmd-Describe}; invoke = ${function:Cmd-Invoke}; set_value = ${function:Cmd-SetValue}; click = ${function:Cmd-Click}
  type = ${function:Cmd-Type}; key = ${function:Cmd-Key}; screenshot = ${function:Cmd-Screenshot}; target = ${function:Cmd-Target}
  ping = { param($a) @{ pong = $true } }
}

Out-Result 0 $true @{ ready = $true }
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($line -eq $null) { break }
  if ([string]::IsNullOrWhiteSpace($line)) { continue }
  $req = $null
  try {
    $req = $line | ConvertFrom-Json
    $h = $handlers[[string]$req.cmd]
    if (-not $h) { Fail 'BAD_CMD' "Bilinmeyen komut: $($req.cmd)" }
    $args0 = if ($req.args) { $req.args } else { New-Object PSObject }
    $result = & $h $args0
    Out-Result $req.id $true $result
  } catch {
    $msg = $_.Exception.Message
    $code = 'ERROR'
    if ($msg -match '^([A-Z_]+)\|(.*)$') { $code = $Matches[1]; $msg = $Matches[2] }
    $rid = if ($req) { $req.id } else { -1 }
    Out-Result $rid $false @{ code = $code; message = $msg }
  }
}
