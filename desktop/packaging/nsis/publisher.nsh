; Held through file/registry mutation. Fail closed; never terminate any application.
Var PublisherDesktopGuard
Var PublisherAIGuard
!macro PublisherAcquireGuard NAME TAG
  StrCpy $7 0
  publisher_guard_retry_${TAG}:
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "${NAME}") p .r8 ?e'
  Pop $9
  ${If} $8 != 0
  ${AndIf} $9 = 183
  ${AndIf} $UpdateMode = 1
  ${AndIf} $7 < 40
    System::Call 'kernel32::CloseHandle(p r8)'
    IntOp $7 $7 + 1
    Sleep 250
    Goto publisher_guard_retry_${TAG}
  ${EndIf}
  ${If} $8 = 0
  ${OrIf} $9 = 183
    ; A duplicate handle also keeps the mutex alive. Drop it and any earlier guard.
    ${If} $8 != 0
      System::Call 'kernel32::CloseHandle(p r8)'
    ${EndIf}
    !insertmacro PublisherReleaseGuards
    MessageBox MB_OK|MB_ICONEXCLAMATION "请先在 VideoHub 中暂停任务并正常退出，同时停止独立本机 AI，然后重新运行安装程序。" /SD IDOK
    SetErrorLevel 1618
    Quit
  ${EndIf}
  Push $8
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro PublisherAcquireGuard "Global\VideoBuddyYouTube.Product.Desktop.Instance.v1" "Desktop"
  Pop $PublisherDesktopGuard
  !insertmacro PublisherAcquireGuard "Global\VideoBuddyYouTube.Product.Desktop.LocalAI.Instance.v1" "AI"
  Pop $PublisherAIGuard
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro PublisherAcquireGuard "Global\VideoBuddyYouTube.Product.Desktop.Instance.v1" "Desktop"
  Pop $PublisherDesktopGuard
  !insertmacro PublisherAcquireGuard "Global\VideoBuddyYouTube.Product.Desktop.LocalAI.Instance.v1" "AI"
  Pop $PublisherAIGuard
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${If} $NoShortcutMode <> 1
  ${AndIfNot} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}\本机 AI.lnk"
    CreateDirectory "$SMPROGRAMS\${PRODUCTNAME}"
    CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}\本机 AI.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--local-ai"
  ${EndIf}
  ; All file/registry writes have finished. Release before the Finish page can launch the app.
  !insertmacro PublisherReleaseGuards
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  !insertmacro IsShortcutTarget "$SMPROGRAMS\${PRODUCTNAME}\本机 AI.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
  Pop $0
  ${If} $0 = 1
    Delete "$SMPROGRAMS\${PRODUCTNAME}\本机 AI.lnk"
    RMDir "$SMPROGRAMS\${PRODUCTNAME}"
  ${EndIf}
  !insertmacro PublisherReleaseGuards
!macroend

!macro PublisherReleaseGuards
  ${If} $PublisherAIGuard != ""
    System::Call 'kernel32::CloseHandle(p $PublisherAIGuard)'
    StrCpy $PublisherAIGuard ""
  ${EndIf}
  ${If} $PublisherDesktopGuard != ""
    System::Call 'kernel32::CloseHandle(p $PublisherDesktopGuard)'
    StrCpy $PublisherDesktopGuard ""
  ${EndIf}
!macroend

; 2.0.0 carried the previous binary name. Registration may already be gone.
; Only retire the two shipped payloads, never a registry-supplied path.
Var PublisherLegacy
Var PublisherLegacyAbsent
!macro PublisherOpenLegacy
  StrCpy $PublisherLegacyAbsent 0
  StrCpy $PublisherLegacy 0
  StrCpy $0 "$INSTDIR"
  publisher_check_parent:
    System::Call 'kernel32::GetFileAttributesW(w r0) i.r1 ?e'
    Pop $2
    ${If} $1 = -1
      ${If} $2 != 2
      ${AndIf} $2 != 3
        Goto publisher_legacy_busy
      ${EndIf}
    ${Else}
      IntOp $1 $1 & 0x400
      ${IfThen} $1 != 0 ${|} Goto publisher_legacy_busy ${|}
    ${EndIf}
    ${GetParent} "$0" $1
    ${If} $1 != ""
    ${AndIf} $1 != $0
      StrLen $2 $1
      ${If} $2 > 2
        StrCpy $0 $1
        Goto publisher_check_parent
      ${EndIf}
    ${EndIf}

  ; GENERIC_READ | DELETE, FILE_SHARE_READ, OPEN_EXISTING, OPEN_REPARSE_POINT.
  StrCpy $1 "$INSTDIR\VideoBuddy-YouTube.exe"
  System::Call 'kernel32::CreateFileW(w r1, i 0x80010000, i 1, p 0, i 3, i 0x200000, p 0) p.r0 ?e'
  Pop $2
  ${If} $0 = -1
    ${If} $2 = 2
    ${OrIf} $2 = 3
      StrCpy $PublisherLegacyAbsent 1
      Goto publisher_legacy_done
    ${EndIf}
    Goto publisher_legacy_busy
  ${EndIf}
  StrCpy $PublisherLegacy $0
  System::Call 'kernel32::GetFileSizeEx(p r0, *l .r1) i.r2'
  ${IfThen} $2 = 0 ${|} Goto publisher_legacy_busy ${|}
  ${If} $1 S!= "44127232"
  ${AndIf} $1 S!= "42881024"
    Goto publisher_legacy_unknown
  ${EndIf}
  System::Call 'advapi32::CryptAcquireContextW(*p .r1, p 0, p 0, i 24, i 0xf0000000) i.r6'
  ${IfThen} $6 = 0 ${|} Goto publisher_legacy_busy ${|}
  System::Call 'advapi32::CryptCreateHash(p r1, i 0x800c, p 0, i 0, *p .r2) i.r6'
  ${IfThen} $6 = 0 ${|} Goto publisher_free_provider ${|}
  System::Alloc 65536
  Pop $3
  StrCpy $6 0
  ${IfThen} $3 = 0 ${|} Goto publisher_free_hash ${|}
  publisher_hash_legacy:
    System::Call 'kernel32::ReadFile(p r0, p r3, i 65536, *i .r4, p 0) i.r6'
    ${IfThen} $6 = 0 ${|} Goto publisher_free_buffer ${|}
    ${If} $4 != 0
      System::Call 'advapi32::CryptHashData(p r2, p r3, i r4, i 0) i.r6'
      ${IfThen} $6 = 0 ${|} Goto publisher_free_buffer ${|}
      Goto publisher_hash_legacy
    ${EndIf}
    System::Call 'advapi32::CryptGetHashParam(p r2, i 2, p r3, *i 32, i 0) i.r6'
    ${IfThen} $6 = 0 ${|} Goto publisher_free_buffer ${|}
    System::Call 'crypt32::CryptBinaryToStringW(p r3, i 32, i 0x4000000c, w .r5, *i 65) i.r6'
  publisher_free_buffer:
    System::Free $3
  publisher_free_hash:
    System::Call 'advapi32::CryptDestroyHash(p r2)'
  publisher_free_provider:
    System::Call 'advapi32::CryptReleaseContext(p r1, i 0)'
    ${IfThen} $6 = 0 ${|} Goto publisher_legacy_busy ${|}
    ${If} $5 == "895ccffbdd0bfd468c11998d525b1e573f5935aba52faea5554bc756b37aacb5"
    ${OrIf} $5 == "3e58e1a5027294bf7c46068784250594b093bd698a8ba15502d6dcd413df55d5"
      Goto publisher_legacy_done
    ${EndIf}
  publisher_legacy_unknown:
    System::Call 'kernel32::CloseHandle(p r0)'
    StrCpy $PublisherLegacy 0
    Goto publisher_legacy_done
  publisher_legacy_busy:
    !insertmacro PublisherReleaseGuards
    MessageBox MB_ICONSTOP|MB_OK "无法安全检查或移除程序。请退出 VideoHub，确认安装目录可写且未使用目录链接，再重试。" /SD IDOK
    SetErrorLevel 1618
    Quit
  publisher_legacy_done:
!macroend

!macro PublisherRetireLegacy
  ${If} $PublisherLegacy != 0
    StrCpy $0 $PublisherLegacy
    System::Call 'kernel32::SetFileInformationByHandle(p r0, i 4, *i 1, i 4) i.r1'
    System::Call 'kernel32::CloseHandle(p r0)'
    StrCpy $PublisherLegacy 0
    ${IfThen} $1 = 0 ${|} Goto publisher_legacy_busy ${|}
  ${EndIf}
!macroend

; Owner and version have been checked. Leave the verified legacy executable
; alone if the current executable is still busy.
!macro PublisherRemoveCurrent
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\${MAINBINARYNAME}.exe", i 0x10000, i 1, p 0, i 3, i 0x200000, p 0) p.r0 ?e'
  Pop $2
  ${If} $0 = -1
    ${If} $2 != 2
    ${AndIf} $2 != 3
      Goto publisher_legacy_busy
    ${EndIf}
  ${Else}
    System::Call 'kernel32::SetFileInformationByHandle(p r0, i 4, *i 1, i 4) i.r1'
    System::Call 'kernel32::CloseHandle(p r0)'
    ${IfThen} $1 = 0 ${|} Goto publisher_legacy_busy ${|}
  ${EndIf}
!macroend

; Preserve launch arguments and repair existing links even during /NS.
!macro PublisherMigrateLink LINK
  !insertmacro IsShortcutTarget "${LINK}" "$INSTDIR\VideoBuddy-YouTube.exe"
  Pop $0
  ${If} $0 = 1
    !insertmacro SetShortcutTarget "${LINK}" "$INSTDIR\${MAINBINARYNAME}.exe"
  ${EndIf}
!macroend

!macro PublisherMigrateLinks
  ${If} $PublisherLegacy != 0
  ${OrIf} $PublisherLegacyAbsent = 1
    !insertmacro PublisherMigrateLink "$DESKTOP\${PRODUCTNAME}.lnk"
    !insertmacro PublisherMigrateLink "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro PublisherMigrateLink "$SMPROGRAMS\${PRODUCTNAME}\${PRODUCTNAME}.lnk"
    !insertmacro PublisherMigrateLink "$SMPROGRAMS\${PRODUCTNAME}\本机 AI.lnk"
  ${EndIf}
!macroend
