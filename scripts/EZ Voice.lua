-- 在达芬奇脚本环境启动窗口和 API 桥接；不需要单独安装 Python/Node。
local windows=package.config:sub(1,1)=="\\"
local function exists(p) local f=io.open(p,"rb");if f then f:close();return true end;return false end
local function quote(s) return windows and ('"'..s..'"') or ("'"..s:gsub("'", "'\\''").."'") end
local base=windows and ((os.getenv('PROGRAMDATA') or 'C:\\ProgramData')..'/Blackmagic Design/DaVinci Resolve/Support') or '/Library/Application Support/Blackmagic Design/DaVinci Resolve'
local plugin=base..'/Workflow Integration Plugins/com.ez.voice'
local state=windows and ((os.getenv('APPDATA') or '')..'/EZ Voice') or ((os.getenv('HOME') or '')..'/Library/Application Support/EZ Voice')
local root=windows and ((os.getenv('PROGRAMFILES') or 'C:\\Program Files')..'/Blackmagic Design/DaVinci Resolve') or '/Applications/DaVinci Resolve/DaVinci Resolve.app/Contents/Applications/.hidden/Electron.app/Contents/MacOS'
local candidates=windows and {root..'/Electron/Electron.exe',root..'/electron.exe',root..'/libs/Electron/Electron.exe',plugin..'/runtime/electron/electron.exe'} or {root..'/Electron'}
local executable=nil
local configFile=io.open(plugin..'/host-config.json','rb')
if configFile then local json=dofile(plugin..'/lib/vendor/dkjson.lua');local config=json.decode(configFile:read('*a'));configFile:close();if config and config.electron and exists(config.electron) then executable=config.electron end end
if not executable then for _,p in ipairs(candidates) do if exists(p) then executable=p;break end end end
if not executable then print('EZ Voice：缺少达芬奇窗口组件，请重新运行一键安装器。');return end
math.randomseed(os.time())
local dir=state..'/ipc/'..os.time()..'-'..math.random(100000,999999)
if windows then os.execute('mkdir '..quote(dir)..' >nul 2>&1') else os.execute('mkdir -p '..quote(dir)..' && chmod 700 '..quote(dir)) end
local command=quote(executable)..' '..quote(plugin..'/main.cjs')..' '..quote('--ez-bridge='..dir)
if windows then os.execute('start "EZ Voice" '..command) else os.execute(command..' > /dev/null 2>&1 &') end
local host=dofile(plugin..'/lib/resolve-host.lua')
local ok,err=pcall(host,{dir=dir,plugin=plugin,resolve=resolve or fusion:GetResolve()})
if not ok then
    local file=io.open(dir..'/host-error.txt','wb');if file then file:write(tostring(err));file:close() end
    print('EZ Voice：'..tostring(err))
end
