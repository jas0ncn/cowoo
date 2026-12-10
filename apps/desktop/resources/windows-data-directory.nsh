!include nsDialogs.nsh

Var CowooDataDirectory
Var CowooDataField

!macro CowooDataDirectoryPage
  Page custom CowooShowDataDirectoryPage CowooAcceptDataDirectory

  Function CowooSetDefaultDataDirectory
    StrCpy $CowooDataDirectory ""
    ${If} $installMode != "CurrentUser"
    ${OrIf} ${isUpdated}
      Return
    ${EndIf}
    ReadRegStr $0 HKCU "Software\Cowoo" "DataDirectory"
    ReadRegStr $1 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ${If} $0 != ""
    ${OrIf} $1 != ""
      Return
    ${EndIf}
    IfFileExists "$LOCALAPPDATA\Cowoo\daemon\." done
    IfFileExists "$LOCALAPPDATA\Cowoo\desktop\." done
    IfFileExists "$LOCALAPPDATA\.cowoo\daemon\." done
    IfFileExists "$LOCALAPPDATA\.cowoo\desktop\." done
    StrCpy $CowooDataDirectory "$LOCALAPPDATA\.cowoo"
    System::Call 'kernel32::GetDriveTypeW(w "D:\") i.r0'
    ${If} $0 == 3
      IfFileExists "D:\." 0 done
      StrCpy $CowooDataDirectory "D:\.cowoo"
    ${EndIf}
    done:
  FunctionEnd

  Function CowooShowDataDirectoryPage
    # Resolve the program folder after NSIS saves the directory page's selection.
    Call CowooSelectInstallDirectory
    ${If} $installMode != "CurrentUser"
      StrCpy $CowooDataDirectory ""
      Abort
    ${EndIf}
    ${If} $CowooDataDirectory == ""
      Call CowooSetDefaultDataDirectory
      ${If} $CowooDataDirectory == ""
        Abort
      ${EndIf}
    ${EndIf}
    !insertmacro MUI_HEADER_TEXT "Choose a data folder" "Cowoo stores conversations, settings, and installed engines here."
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == "error"
      Abort
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 25u "Choose a folder on a local drive. Cowoo stores data in a .cowoo folder at that location."
    Pop $0
    ${NSD_CreateDirRequest} 0 31u 77% 13u "$CowooDataDirectory"
    Pop $CowooDataField
    ${NSD_CreateBrowseButton} 79% 30u 21% 15u "Browse..."
    Pop $0
    ${NSD_OnClick} $0 CowooBrowseDataDirectory
    nsDialogs::Show
  FunctionEnd

  Function CowooBrowseDataDirectory
    Pop $0
    ${NSD_GetText} $CowooDataField $1
    nsDialogs::SelectFolderDialog "Choose the Cowoo data folder" "$1"
    Pop $0
    ${If} $0 != "error"
      ${NSD_SetText} $CowooDataField "$0"
    ${EndIf}
  FunctionEnd

  Function CowooAcceptDataDirectory
    ${NSD_GetText} $CowooDataField $CowooDataDirectory
    StrCpy $0 $CowooDataDirectory 1 -1
    ${If} $0 == "\"
      StrCpy $CowooDataDirectory $CowooDataDirectory -1
    ${EndIf}
    StrCpy $0 $CowooDataDirectory 7 -7
    ${If} $0 != "\.cowoo"
      StrCpy $CowooDataDirectory "$CowooDataDirectory\.cowoo"
    ${EndIf}
    ${NSD_SetText} $CowooDataField "$CowooDataDirectory"
    Call CowooPrepareDataDirectory
    ${If} $0 != "0"
      MessageBox MB_OK|MB_ICONEXCLAMATION "Choose a new or private folder on a writable local drive, separate from the Cowoo application folder."
      Abort
    ${EndIf}
  FunctionEnd

  Function CowooSelectSilentDataDirectory
    Call CowooSetDefaultDataDirectory
    ${If} $CowooDataDirectory == ""
      Return
    ${EndIf}
    Call CowooPrepareDataDirectory
    ${If} $0 != "0"
      StrCpy $CowooDataDirectory "$LOCALAPPDATA\.cowoo"
      Call CowooPrepareDataDirectory
      ${If} $0 != "0"
        DetailPrint "Could not prepare the Cowoo data directory."
        SetErrorLevel 1
        Quit
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function CowooPrepareDataDirectory
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    File /oname=cowoo-install-data.ps1 "${BUILD_RESOURCES_DIR}\windows-install-data.ps1"
    StrCpy $0 $CowooDataDirectory
    StrCpy $1 $INSTDIR
    System::Call 'kernel32::SetEnvironmentVariableW(w "COWOO_SETUP_DATA_DIRECTORY", w r0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "COWOO_SETUP_PROGRAM_DIRECTORY", w r1)'
    nsExec::ExecToStack /TIMEOUT=15000 '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "& ([ScriptBlock]::Create([IO.File]::ReadAllText([IO.Path]::GetFullPath($\'cowoo-install-data.ps1$\'))))"'
    Pop $0
    Pop $1
    System::Call 'kernel32::SetEnvironmentVariableW(w "COWOO_SETUP_DATA_DIRECTORY", p 0)'
    System::Call 'kernel32::SetEnvironmentVariableW(w "COWOO_SETUP_PROGRAM_DIRECTORY", p 0)'
  FunctionEnd
!macroend
