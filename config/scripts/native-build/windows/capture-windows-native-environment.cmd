@echo off
chcp 65001 >nul
call "%WHALE_WINDOWS_VSDEVCMD%" -no_logo -arch=%WHALE_WINDOWS_NATIVE_ARCH% -host_arch=%WHALE_WINDOWS_NATIVE_ARCH%
if errorlevel 1 exit /b 1
echo WHALE_WINDOWS_NATIVE_ENVIRONMENT
set
