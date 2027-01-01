; Never replace a helper while an AI client or a code exercise is using it.
; Opening for append does not truncate or write the existing executable.
!macro STUDIO_CHECK_HELPER name
  ${If} ${FileExists} "$INSTDIR\${name}"
    ClearErrors
    FileOpen $R9 "$INSTDIR\${name}" a
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "请先关闭正在运行的 ${name}，然后重试。$\r$\nClose ${name} before retrying." /SD IDOK
      SetErrorLevel 2
      Abort
    ${EndIf}
    FileClose $R9
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ${If} $INSTDIR == "$LOCALAPPDATA\LearningStudio"
  ${OrIf} ${FileExists} "$INSTDIR\study.sqlite3"
    MessageBox MB_OK|MB_ICONEXCLAMATION "请选择学习数据目录以外的安装位置。$\r$\nChoose a folder outside your study data." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  !insertmacro STUDIO_CHECK_HELPER "learning-mcp.exe"
  !insertmacro STUDIO_CHECK_HELPER "learning-runner.exe"
  ; An update initiated from the portable ZIP can be the first NSIS install.
  ReadRegStr $R8 SHCTX "${UNINSTKEY}" "InstallLocation"
  ${If} $R8 == ""
    StrCpy $UpdateMode 0
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro STUDIO_CHECK_HELPER "learning-mcp.exe"
  !insertmacro STUDIO_CHECK_HELPER "learning-runner.exe"
!macroend
