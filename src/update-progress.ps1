# Opsyn's install window: shown while the in-app update installs, when Opsyn itself has quit.
# Started by updater.cjs with a JSON config next to this file (written there, never from user input).
# Opsyn runs it with -Launch: that copy starts the window copy with a console that has no window
# (started detached, PowerShell gets no console and exits; with a new console Windows may show a terminal),
# and outside Opsyn's process job, so it outlives Opsyn. Then it exits.
# Who runs the installer is settled by a claim file (<config>.claim), created exclusively: the window
# claims it ("window") once it is on screen and Opsyn quits; if the window cannot be shown it writes
# "fallback", and if Opsyn gave up waiting it claimed first ("opsyn"). Either way Opsyn runs the
# installer itself, and the window, if it came up late, closes. The installer never runs twice.
# Stages, each from a real signal: Opsyn closing (its process ends) -> installing (installer runs;
# then the installed exe's version is checked) -> finishing (the wordmark is written to its end) ->
# opening (only now the new Opsyn is started, by this window) -> done (its window is up: this one fades).
# The installer removes the old program files before it copies the new ones, so it cannot roll back.
# What keeps the old version usable: nothing starts until every process running from the install
# folder has ended (a locked file is what leaves an install half done; still busy after 20 s: no
# install, the old version opens again), and Opsyn checks disk space before it quits. If the old
# version is still there afterwards it opens again; if neither version is complete the install runs
# once more, then the window offers the installer with its own window. User data is never touched.
# This file stays ASCII: Windows PowerShell 5.1 reads scripts in the ANSI code page. Text comes from the config.
param([Parameter(Mandatory = $true)][string]$Config, [switch]$Launch)
$ErrorActionPreference = 'Stop'

# What happened, next to the config (install-window.json.log): Opsyn reads from it that this script is
# running (a slow computer needs a while to load the window), and it says why a window did not show.
function Write-Log($text) {
  try { [IO.File]::AppendAllText($Config + '.log', [DateTime]::Now.ToString('yyyy-MM-dd HH:mm:ss.fff') + ' ' + $text + [Environment]::NewLine) } catch {}
}

if ($Launch) {
  Write-Log 'launcher started'
  $start = [Diagnostics.ProcessStartInfo]::new((Join-Path $PSHOME 'powershell.exe'))
  $start.Arguments = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "' + $PSCommandPath + '" -Config "' + $Config + '"'
  $start.UseShellExecute = $false; $start.CreateNoWindow = $true
  [void][Diagnostics.Process]::Start($start)
  exit 0
}

Write-Log 'loading'
function Set-Claim($who) {
  try {
    $file = [IO.File]::Open($Config + '.claim', [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
    $bytes = [Text.Encoding]::ASCII.GetBytes($who); $file.Write($bytes, 0, $bytes.Length); $file.Close(); return $true
  } catch { return $false }
}

try {
  $cfg = [IO.File]::ReadAllText($Config, [Text.Encoding]::UTF8) | ConvertFrom-Json
  Add-Type -AssemblyName PresentationFramework, PresentationCore, WindowsBase
} catch { Write-Log "cannot load: $_"; [void](Set-Claim 'fallback'); exit 1 }

# The taskbar goes by a program's identity before its window's icon, and this one runs in powershell.exe:
# with an identity of its own the button shows the window's icon. (WPF's own call for it; nothing is
# compiled. Not Opsyn's identity: that one takes its icon from the shortcut to the exe being replaced.)
try {
  $native = [Windows.Window].Assembly.GetType('Standard.NativeMethods')
  [void]$native.GetMethod('SetCurrentProcessExplicitAppUserModelID', [Reflection.BindingFlags]'Static, NonPublic, Public').Invoke($null, @('local.opsyn.desktop.update'))
} catch {}   # only the taskbar icon depends on it

$c = $cfg.colors
$t = $cfg.text
$xaml = @"
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation" xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
  Width="440" SizeToContent="Height" WindowStyle="None" AllowsTransparency="True" Background="Transparent" ResizeMode="NoResize"
  Topmost="True" ShowInTaskbar="True" WindowStartupLocation="CenterScreen" UseLayoutRounding="True"
  FontFamily="Segoe UI, Microsoft YaHei UI" TextOptions.TextFormattingMode="Display">
  <Border Margin="16" CornerRadius="14" Background="$($c.panel)" BorderBrush="$($c.line)" BorderThickness="1">
    <Border.Effect><DropShadowEffect BlurRadius="24" ShadowDepth="6" Direction="270" Opacity="0.28" Color="#000000"/></Border.Effect>
    <Grid Margin="32,28,32,24">
      <Grid.RowDefinitions><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/><RowDefinition Height="Auto"/></Grid.RowDefinitions>
      <StackPanel Orientation="Horizontal" HorizontalAlignment="Center">
        <Viewbox Width="52" Height="52">
          <Canvas Width="256" Height="256">
            <Rectangle Canvas.Left="6" Canvas.Top="6" Width="244" Height="244" RadiusX="54" RadiusY="54" Stroke="$($c.tileEdge)" StrokeThickness="2">
              <Rectangle.Fill><LinearGradientBrush StartPoint="0,0" EndPoint="0,1"><GradientStop Offset="0" Color="$($c.tileTop)"/><GradientStop Offset="1" Color="$($c.tileBottom)"/></LinearGradientBrush></Rectangle.Fill>
            </Rectangle>
            <Path Data="M58,76 L108,128 L58,180" Stroke="$($c.accent)" StrokeThickness="26" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round"/>
            <Path x:Name="Star" Data="M172,106 Q179.04,142.96 216,150 Q179.04,157.04 172,194 Q164.96,157.04 128,150 Q164.96,142.96 172,106 Z" Fill="$($c.star)" RenderTransformOrigin="0.5,0.5">
              <Path.RenderTransform><TransformGroup><ScaleTransform x:Name="StarScale"/><RotateTransform x:Name="StarTurn"/></TransformGroup></Path.RenderTransform>
            </Path>
          </Canvas>
        </Viewbox>
        <Grid Margin="16,0,0,0" VerticalAlignment="Center">
          <Viewbox Height="30" Width="94.5"><Canvas Width="296" Height="94" Opacity="0.22">
            <Canvas.RenderTransform><TranslateTransform Y="-38"/></Canvas.RenderTransform>
            <Path Stroke="$($c.text)" StrokeThickness="12" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round" Data="M54,70 A24,24 0 1 1 54,69.99 M72,46 V124 M120,70 A24,24 0 1 1 120,69.99 M188,46 L209,94 M230,46 L198,124 M246,46 V94 M246,66 C246,54 256,46 268,46 C280,46 290,54 290,66 V94 M172,52 C168,46.5 161,46 154,46 C142,46 136,52 136,58.5 C136,66 144,69 154,70 C164,71 172,74 172,82 C172,89 165,94 154,94 C146,94 139,91 136,86"/>
          </Canvas></Viewbox>
          <Viewbox Height="30" Width="94.5"><Canvas Width="296" Height="94">
            <Canvas.Clip><RectangleGeometry x:Name="Reveal" Rect="0,0,0,94"/></Canvas.Clip>
            <Canvas><Canvas.RenderTransform><TranslateTransform Y="-38"/></Canvas.RenderTransform>
              <Path Stroke="$($c.text)" StrokeThickness="12" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round" Data="M54,70 A24,24 0 1 1 54,69.99 M72,46 V124 M120,70 A24,24 0 1 1 120,69.99 M188,46 L209,94 M230,46 L198,124 M246,46 V94 M246,66 C246,54 256,46 268,46 C280,46 290,54 290,66 V94"/>
              <Path Stroke="$($c.accent)" StrokeThickness="12" StrokeStartLineCap="Round" StrokeEndLineCap="Round" StrokeLineJoin="Round" Data="M172,52 C168,46.5 161,46 154,46 C142,46 136,52 136,58.5 C136,66 144,69 154,70 C164,71 172,74 172,82 C172,89 165,94 154,94 C146,94 139,91 136,86"/>
            </Canvas>
          </Canvas></Viewbox>
        </Grid>
      </StackPanel>
      <TextBlock x:Name="Status" Grid.Row="1" Margin="0,22,0,0" HorizontalAlignment="Center" FontSize="13" Foreground="$($c.text)" TextTrimming="CharacterEllipsis"/>
      <TextBlock x:Name="Hint" Grid.Row="2" Margin="0,4,0,0" HorizontalAlignment="Center" TextAlignment="Center" TextWrapping="Wrap" FontSize="12" LineHeight="18" Foreground="$($c.hint)"/>
      <Button x:Name="Reinstall" Grid.Row="3" Margin="0,16,0,0" HorizontalAlignment="Center" Visibility="Collapsed" Cursor="Hand" IsDefault="True">
        <Button.Template><ControlTemplate TargetType="Button">
          <Border x:Name="Face" CornerRadius="6" Background="$($c.accent)" Padding="16,6"><ContentPresenter HorizontalAlignment="Center"/></Border>
          <ControlTemplate.Triggers><Trigger Property="IsKeyboardFocused" Value="True"><Setter TargetName="Face" Property="BorderBrush" Value="$($c.text)"/><Setter TargetName="Face" Property="BorderThickness" Value="2"/></Trigger></ControlTemplate.Triggers>
        </ControlTemplate></Button.Template>
        <TextBlock x:Name="ReinstallText" FontSize="13" FontWeight="SemiBold" Foreground="$($c.accentInk)"/>
      </Button>
    </Grid>
  </Border>
</Window>
"@

try {
  $window = [Windows.Markup.XamlReader]::Parse($xaml)
  $window.Title = $t.title
  if ($cfg.icon -and (Test-Path -LiteralPath $cfg.icon)) { $window.Icon = [Windows.Media.Imaging.BitmapFrame]::Create([Uri]$cfg.icon) }
  $reveal = $window.FindName('Reveal'); $status = $window.FindName('Status'); $hint = $window.FindName('Hint')
  $starScale = $window.FindName('StarScale'); $starTurn = $window.FindName('StarTurn')
  $reinstall = $window.FindName('Reinstall'); $window.FindName('ReinstallText').Text = $t.reinstall
} catch { Write-Log "cannot draw: $_"; [void](Set-Claim 'fallback'); exit 1 }

# Animations off in Windows: the star stays still and the window closes without fading. The wordmark is
# the progress itself, so it is still written to its end before the new version opens.
$motion = [Windows.SystemParameters]::ClientAreaAnimation
Write-Log "ready, animations: $motion"
$s = @{ stage = 'closing'; since = [DateTime]::Now; shown = 0.0; target = 0.04; installer = $null; attempts = 0; started = $false; lastPoll = [DateTime]::MinValue; shot = $true }

function Set-Text($status_, $hint_, $danger) {
  $status.Text = $status_; $hint.Text = $hint_
  if ($danger) { $status.Foreground = [Windows.Media.BrushConverter]::new().ConvertFromString($c.danger) }
}
function Enter-Stage($name) { Write-Log $name; $s.stage = $name; $s.since = [DateTime]::Now; $s.shot = $true }
# Tests only (config "snapshots": a folder): the window as drawn, once per stage.
function Save-Snapshot {
  if (-not $cfg.snapshots) { return }
  $box = $window.Content
  $bitmap = [Windows.Media.Imaging.RenderTargetBitmap]::new([int]$window.ActualWidth * 2, [int]$window.ActualHeight * 2, 192, 192, [Windows.Media.PixelFormats]::Pbgra32)
  $bitmap.Render($box)
  $png = [Windows.Media.Imaging.PngBitmapEncoder]::new(); $png.Frames.Add([Windows.Media.Imaging.BitmapFrame]::Create($bitmap))
  $file = [IO.File]::Create((Join-Path $cfg.snapshots ($s.stage + '.png'))); $png.Save($file); $file.Close()
}
function Get-Seconds { ([DateTime]::Now - $s.since).TotalSeconds }
function Test-Opsyn-Window { [bool](Get-Process -Name 'Opsyn' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero }) }
function Start-Opsyn { if (Test-Path -LiteralPath $cfg.exe) { try { Start-Process -FilePath $cfg.exe } catch {} } }
# Anything still running from the install folder (Opsyn's helpers, a terminal's console host) holds files.
function Test-Busy {
  $dir = [IO.Path]::GetFullPath($cfg.installDir).TrimEnd('\') + '\'
  [bool](Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dir, [StringComparison]::OrdinalIgnoreCase) })
}
# new / old: that version is there in full; broken: neither (the installer stopped half way).
function Get-Installed {
  try {
    if (-not (Test-Path -LiteralPath (Join-Path $cfg.installDir 'resources\app.asar'))) { return 'broken' }
    # The exe carries 3.2.6 as "3.2.6.0": compare whole versions (3.2.10 must not pass for 3.2.1).
    $version = [string](Get-Item -LiteralPath $cfg.exe).VersionInfo.ProductVersion
    if ($version.EndsWith('.0') -and $version.Split('.').Count -eq 4) { $version = $version.Substring(0, $version.Length - 2) }
    if ($version -eq $cfg.version) { return 'new' }
    if ($version -eq $cfg.current) { return 'old' }
  } catch {}
  return 'broken'
}
function Start-Install {
  $s.attempts++
  try { $s.installer = Start-Process -FilePath $cfg.installer -ArgumentList $cfg.args -PassThru; return $true }
  catch { Enter-Stage 'failed'; Set-Text $t.failed $t.failedHint $true; Start-Opsyn; return $false }
}

function Step-Stage {
  switch ($s.stage) {
    'closing' {
      $s.target = [Math]::Min(0.1, 0.04 + (Get-Seconds) * 0.02)
      $closed = -not (Get-Process -Id $cfg.pid -ErrorAction SilentlyContinue)
      if ($closed -and -not (Test-Busy)) {
        if (Start-Install) { Enter-Stage 'installing'; Set-Text $t.installing $t.installingHint $false }
      } elseif ((Get-Seconds) -gt 20) {
        # Nothing has been touched: the old version stays as it was.
        Enter-Stage 'failed'; Set-Text $t.failed $t.busyHint $true; Start-Opsyn
      }
    }
    'installing' {
      # No percentage comes out of a silent install: ease towards 90 % over its usual length.
      $s.target = 0.1 + 0.8 * (1 - [Math]::Exp(-(Get-Seconds) / 9))
      if ($s.installer.HasExited) {
        switch (Get-Installed) {
          'new' { Enter-Stage 'finishing'; Set-Text $t.done $t.opening $false }
          'old' { Enter-Stage 'failed'; Set-Text $t.failed $t.failedHint $true; Start-Opsyn }
          default {
            if ($s.attempts -lt 2) { $hint.Text = $t.retrying; [void](Start-Install) }
            else { Enter-Stage 'broken'; Set-Text $t.broken $t.brokenHint $true; $reinstall.Visibility = 'Visible' }
          }
        }
      }
    }
    'finishing' { $s.target = 1.0; if ($s.shown -ge 0.995) { Enter-Stage 'opening'; Start-Opsyn } }
    'opening' {
      # Not up after 15 s: once more (one instance wins).
      if ((Get-Seconds) -gt 15 -and -not $s.started) { $s.started = $true; Start-Opsyn }
      if ((Test-Opsyn-Window) -or (Get-Seconds) -gt 30) { Enter-Stage 'done' }
    }
    'done' { if (-not $motion) { $window.Close() } }   # with motion: faded out by the timer
    'failed' { if ((Get-Seconds) -gt 8) { $window.Close() } }
    'broken' { }
  }
}

$timer = [Windows.Threading.DispatcherTimer]::new()
$timer.Interval = [TimeSpan]::FromMilliseconds(33)
$timer.Add_Tick({
  $now = [DateTime]::Now
  if (($now - $s.lastPoll).TotalMilliseconds -ge 250) {
    $s.lastPoll = $now
    if ($s.shot -and (Get-Seconds) -gt 1.2) { $s.shot = $false; try { Save-Snapshot } catch {} }
    try { Step-Stage } catch { Enter-Stage 'failed'; Set-Text $t.failed $t.failedHint $true }
  }
  # The wordmark is written in as the work goes: ink 6..290 of the 296-wide mark.
  $s.shown += ($s.target - $s.shown) * $(if ($s.stage -eq 'finishing') { 0.24 } else { 0.12 })
  $reveal.Rect = [Windows.Rect]::new(0, 0, 4 + 290 * $s.shown, 94)
  if ($motion -and $s.stage -eq 'done') {
    $window.Opacity = [Math]::Max(0.0, $window.Opacity - 0.2)   # 0.0: Max(int, int) would round it back to 1
    if ($window.Opacity -le 0) { $window.Close(); return }
  }
  if ($motion -and $s.stage -in 'closing', 'installing', 'finishing', 'opening') {
    $phase = [Math]::Sin(($now.TimeOfDay.TotalMilliseconds / 1100) * [Math]::PI)
    $k = 1 + 0.16 * $phase * $phase
    $starScale.ScaleX = $k; $starScale.ScaleY = $k; $starTurn.Angle = 25 * $phase * $phase
  } else { $starScale.ScaleX = 1; $starScale.ScaleY = 1; $starTurn.Angle = 0 }
})

$window.Add_ContentRendered({
  if (Set-Claim 'window') { Write-Log 'shown'; $timer.Start() } else { Write-Log 'too late: Opsyn runs the installer'; $window.Close() }
})
# This window is what opens Opsyn again, so it stays until it has (Alt+F4 does nothing before that).
$window.Add_Closing({ if ($timer.IsEnabled -and $s.stage -in 'closing', 'installing', 'finishing') { $_.Cancel = $true } })
$window.Add_KeyDown({ if ($_.Key -eq 'Escape' -and ($s.stage -eq 'failed' -or $s.stage -eq 'broken')) { $window.Close() } })
# The installer with its own window: it shows what is wrong and can be retried there.
$reinstall.Add_Click({ try { Start-Process -FilePath $cfg.installer } catch {}; $window.Close() })
$window.Add_MouseLeftButtonDown({ try { $window.DragMove() } catch {} })
Set-Text $t.closing '' $false
if ($cfg.bounds) {
  $window.WindowStartupLocation = 'Manual'
  $window.Left = $cfg.bounds.x + ($cfg.bounds.width - $window.Width) / 2
  $window.Top = $cfg.bounds.y + ($cfg.bounds.height - 196) / 2
}
[void]$window.ShowDialog()
