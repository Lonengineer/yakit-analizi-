Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
batPath = fso.BuildPath(baseDir, "baslat-uygulama.bat")
shell.CurrentDirectory = baseDir
shell.Run "cmd.exe /c """ & batPath & """", 0, False
