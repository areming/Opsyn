; Uninstalling: what Opsyn keeps outside its install folder. Never when a newer version replaces this
; one (the installer then runs this uninstaller with /KEEP_APP_DATA, and runs from the update folder itself).
!macro customUnInstall
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "/KEEP_APP_DATA" $R1
  ${if} ${Errors}
  ${andIfNot} ${isUpdated}
    ; Both folders belong to the person, also when Opsyn is installed for all users.
    ${if} $installMode == "all"
      SetShellVarContext current
    ${endif}
    ; Downloaded updates
    RMDir /r "$LOCALAPPDATA\opsyn-updater"
    ; Hosts, passwords, conversations, settings: only when the person says so
    ${ifNot} ${Silent}
    ${andIf} ${FileExists} "$APPDATA\${PRODUCT_FILENAME}\*.*"
      ${if} $LANGUAGE == 2052
      ${orIf} $LANGUAGE == 1028
        StrCpy $R2 "是否同时删除 Opsyn 保存在这台电脑上的数据？包括主机、已保存的密码、对话和设置，删除后无法恢复。$\r$\n$\r$\n选择“否”会保留这些数据，重新安装后可以继续使用。"
      ${else}
        StrCpy $R2 "Also delete the data Opsyn keeps on this computer? This is your hosts, saved passwords, conversations and settings, and it cannot be undone.$\r$\n$\r$\nChoose No to keep it; it is there again if you reinstall."
      ${endif}
      MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$R2" IDNO +2
        RMDir /r "$APPDATA\${PRODUCT_FILENAME}"
    ${endif}
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endif}
!macroend
