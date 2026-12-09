!ifndef BUILD_UNINSTALLER
  AllowRootDirInstall true
!endif

!macro customInit
  Call CowooSetDefaultInstallDirectory
  ${If} ${Silent}
    # A silent /D value is the final path, so keep rejecting drive and share roots.
    ${GetRoot} "$INSTDIR" $0
    ${If} $INSTDIR == "$0"
    ${OrIf} $INSTDIR == "$0\"
      Abort
    ${EndIf}
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Function CowooSetDefaultInstallDirectory
    ReadRegStr $1 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    !insertmacro GetDParameter $0
    ${If} $1 == ""
    ${AndIf} $0 == ""
      System::Call 'kernel32::GetDriveTypeW(w "D:\") i.r0'
      ${If} $0 == 3
        StrCpy $INSTDIR "D:\Cowoo"
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function CowooPrepareDirectoryPage
    ${If} ${isUpdated}
      Abort
    ${EndIf}
    Call CowooSetDefaultInstallDirectory
  FunctionEnd

  Function CowooSelectInstallDirectory
    ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $INSTDIR == $0
      Return
    ${EndIf}

    ${GetFileName} "$INSTDIR" $0
    ${If} $0 == "${APP_FILENAME}"
      Return
    ${EndIf}

    StrCpy $0 $INSTDIR 1 -1
    ${If} $0 == "\"
      StrCpy $INSTDIR $INSTDIR -1
    ${EndIf}
    StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
  FunctionEnd

  !define MUI_PAGE_CUSTOMFUNCTION_PRE CowooPrepareDirectoryPage
  !insertmacro MUI_PAGE_DIRECTORY
  # Resolve the page's selection after NSIS has saved it to $INSTDIR.
  !define MUI_PAGE_CUSTOMFUNCTION_PRE CowooSelectInstallDirectory
!macroend

!macro customRemoveFiles
  # The install directory also holds user data. Only remove the program payload.
  SetOutPath $TEMP
  !include "${BUILD_RESOURCES_DIR}/../build/windows-uninstall-files.nsh"
  Delete "$INSTDIR\${UNINSTALL_FILENAME}"
  Delete "$INSTDIR\uninstallerIcon.ico"
  RMDir "$INSTDIR"
!macroend
