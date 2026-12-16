; Installer hooks for the NSIS bundle, wired through
; bundle.windows.nsis.installerHooks in tauri.conf.json.

!macro NSIS_HOOK_POSTINSTALL
  ; Explorer caches file icons by path, so replacing the executable in place
  ; (an in-app update) leaves the desktop and Start menu shortcuts showing the
  ; previous icon. SHCNE_ASSOCCHANGED makes the shell drop that cache and read
  ; the icons again; SHCNF_FLUSH waits for the shell to process the event.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0x1000, i 0, i 0)'
!macroend
