# Kabul testi 13 için kontrollü test uygulaması (WinForms).
# Başlık: "CodePartner Test Uygulaması" — ad alanı, parola alanı, Kaydet düğmesi, durum etiketi.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
$f = New-Object System.Windows.Forms.Form
$f.Text = if ($CP_TITLE) { $CP_TITLE } else { 'CodePartner Test Uygulaması' }
$f.Size = New-Object System.Drawing.Size(420, 240)
$f.StartPosition = 'Manual'
$f.Location = New-Object System.Drawing.Point(80, 80)
$f.TopMost = $true

$name = New-Object System.Windows.Forms.TextBox
$name.Name = 'adAlani'
$name.AccessibleName = 'Ad alanı'
$name.Location = New-Object System.Drawing.Point(20, 20)
$name.Width = 360

$pass = New-Object System.Windows.Forms.TextBox
$pass.Name = 'parola'
$pass.AccessibleName = 'Parola'
$pass.UseSystemPasswordChar = $true
$pass.Location = New-Object System.Drawing.Point(20, 55)
$pass.Width = 360

$btn = New-Object System.Windows.Forms.Button
$btn.Name = 'kaydet'
$btn.Text = 'Kaydet'
$btn.Location = New-Object System.Drawing.Point(20, 90)

$status = New-Object System.Windows.Forms.Label
$status.Name = 'durum'
$status.AccessibleName = 'Durum'
$status.Text = 'Bekliyor'
$status.AutoSize = $true
$status.Location = New-Object System.Drawing.Point(20, 130)

$btn.Add_Click({
  $status.Text = 'Kaydedildi: ' + $name.Text
  $status.AccessibleName = 'Durum'
  [Console]::Out.WriteLine('SAVED:' + $name.Text)
  [Console]::Out.Flush()
})

$f.Controls.AddRange(@($name, $pass, $btn, $status))
$f.Add_Shown({ [Console]::Out.WriteLine('READY'); [Console]::Out.Flush() })
[void]$f.ShowDialog()
