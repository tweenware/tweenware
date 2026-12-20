' Starts Tweenware's AI link quietly, then opens the editor.
Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.Run "powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & here & "\mcp\server.ps1""", 0, False
pf = sh.ExpandEnvironmentStrings("%ProgramFiles%")
pf86 = sh.ExpandEnvironmentStrings("%ProgramFiles(x86)%")
la = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%")
browser = ""
For Each p In Array(pf86 & "\Microsoft\Edge\Application\msedge.exe", pf & "\Microsoft\Edge\Application\msedge.exe", pf & "\Google\Chrome\Application\chrome.exe", pf86 & "\Google\Chrome\Application\chrome.exe", la & "\Google\Chrome\Application\chrome.exe")
  If browser = "" And fso.FileExists(p) Then browser = p
Next
If browser = "" Then
  MsgBox "Microsoft Edge or Google Chrome is needed.", 48, "Tweenware"
Else
  sh.Run """" & browser & """ --app=""file:///" & Replace(here, "\", "/") & "/index.html""", 1, False
End If
