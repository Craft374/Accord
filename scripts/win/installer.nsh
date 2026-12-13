; 설치·제거 전에 실행 중인 Accord 를 끈다(electron-builder 기본 검사 대신).
; Accord 는 창 X 를 눌러도 트레이로 숨기만 해서(electron/main.js) 정중한 종료는 안 먹고,
; 관리자 권한으로 뜬 Accord(예: 이전 설치가 끝나며 띄운 것)는 일반 권한 taskkill 로 못 끈다
; → 설치가 "Accord cannot be closed" 에서 멈췄다. 그래서 강제 종료 → 안 되면 관리자 권한(UAC)으로 한 번 더.

!macro _ACCORD_IS_RUNNING _OUT
  ; 찾으면 0, 없으면 1
  nsExec::Exec `"$SYSDIR\cmd.exe" /c tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO csv | "$SYSDIR\find.exe" "${APP_EXECUTABLE_FILENAME}"`
  Pop ${_OUT}
!macroend

!macro customCheckAppRunning
  !insertmacro _ACCORD_IS_RUNNING $R0
  ${If} $R0 == 0
    DetailPrint `Closing running "${PRODUCT_NAME}"...`
    nsExec::Exec `"$SYSDIR\cmd.exe" /c taskkill /f /t /im "${APP_EXECUTABLE_FILENAME}" /fi "USERNAME eq %USERNAME%"`
    Pop $R0
    Sleep 800
    !insertmacro _ACCORD_IS_RUNNING $R0
    ${If} $R0 == 0
      ExecShellWait "runas" "$SYSDIR\cmd.exe" `/c taskkill /f /t /im "${APP_EXECUTABLE_FILENAME}" /fi "USERNAME eq %USERNAME%"` SW_HIDE
      Sleep 800
    ${EndIf}
    ; 그래도 남아 있으면(UAC 거절 등) 예전처럼 직접 끄고 다시 시도하게 한다.
    ${Do}
      !insertmacro _ACCORD_IS_RUNNING $R0
      ${If} $R0 != 0
        ${ExitDo}
      ${EndIf}
      ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
        Quit
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend
