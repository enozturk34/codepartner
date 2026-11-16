; CodePartner NSIS eklentisi: kaldırırken Gezgin "CodePartner ile aç" menüsünü (yalnızca HKCU) temizler.
; Sürüm yükseltmede eski kaldırıcı da çalışır; o durumda (isUpdated) kullanıcının menü tercihi korunur.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\Directory\shell\CodePartner"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\CodePartner"
  ${endIf}
!macroend
