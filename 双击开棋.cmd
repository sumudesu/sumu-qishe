@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
set "CHECK=0"
if /i "%~1"=="--check" set "CHECK=1"
pushd "%~dp0" || exit /b 1
title 苏木棋社 · 局域网房间服务
if not exist "server.js" goto :missing
if not exist "game.js" goto :missing
if not exist "engine.js" goto :missing
if not exist "public\index.html" goto :missing

set "NODE="
set "CANDIDATE=%CD%\runtime\node.exe"
call :tryNode
if defined NODE goto :launch
for %%N in (node.exe) do set "CANDIDATE=%%~$PATH:N"
call :tryNode
if defined NODE goto :launch

set "CACHE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime"
set "FRAMEWORK="
if exist "%CACHE%\selected-framework" set /p "FRAMEWORK="<"%CACHE%\selected-framework"
if defined FRAMEWORK set "CANDIDATE=%FRAMEWORK%\dependencies\node\bin\node.exe"
call :tryNode
if defined NODE goto :launch
set "CANDIDATE=%CACHE%\dependencies\node\bin\node.exe"
call :tryNode
if defined NODE goto :launch
echo 未找到可用的 Node.js。请安装 Node.js 长期支持版后重新双击。
echo 也可将官方 Windows 版 node.exe 放进本目录的 runtime 文件夹。
goto :failed

:tryNode
if not defined CANDIDATE exit /b 0
if not exist "%CANDIDATE%" exit /b 0
"%CANDIDATE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 18 ? 0 : 1)" >nul 2>nul
if not errorlevel 1 set "NODE=%CANDIDATE%"
exit /b 0

:launch
rem Bind before opening the browser. Never send the user to an unrelated service.
set "BOOT=const {createServer,lanAddresses}=require('./server.js'); const server=createServer();"
set "BOOT=%BOOT% const check=process.env.CHECK==='1', host=check?'127.0.0.1':'0.0.0.0'; let retry=true;"
set "BOOT=%BOOT% server.on('error',err=>{ if(retry && ['EADDRINUSE','EACCES'].includes(err.code)){"
set "BOOT=%BOOT% retry=false; console.log('8787 端口不可用。将改用空闲端口，新窗口和原窗口的房间互不相通。'); server.listen(0,host);"
set "BOOT=%BOOT% } else { console.error(err.message); process.exitCode=1; } });"
set "BOOT=%BOOT% server.on('listening',()=>{ const url=ip=>'http://'+ip+':'+server.address().port; const local=url('localhost');"
set "BOOT=%BOOT% if(check){ console.log('启动检查通过',process.version,local); server.close(); return; }"
set "BOOT=%BOOT% console.log('\n苏木棋社已启动\n电脑打开  '+local); for(const ip of lanAddresses()) console.log('同网手机  '+url(ip));"
set "BOOT=%BOOT% console.log('\n请保持本窗口开启。关闭窗口或按 Ctrl+C 会结束所有房间。');"
set "BOOT=%BOOT% require('node:child_process').execFile(process.env.ComSpec,['/d','/c','start',local],{windowsHide:true},err=>{"
set "BOOT=%BOOT% if(err) console.log('请手动在浏览器打开 '+local); }); }); server.listen(8787,host);"
"%NODE%" -e "%BOOT%"
if errorlevel 1 goto :failed
popd
exit /b 0

:missing
echo 找不到完整的棋社文件。请先解压整个压缩包，再从解压后的文件夹双击启动。
:failed
if "%CHECK%"=="0" pause
popd
exit /b 1
