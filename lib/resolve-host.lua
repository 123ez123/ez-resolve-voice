-- 由达芬奇脚本直接承载官方 API。通过本机私有目录传递 JSON，不开启网络端口。
return function(config)
local json = dofile(config.plugin..'/lib/vendor/dkjson.lua')
local r = config.resolve or fusion:GetResolve()
local objects = {[1]=r}
local count = 1
local allowed = {}
for name in string.gmatch([[GetProductName GetVersion GetProjectManager GetCurrentProject GetCurrentTimeline GetTrackTypeAndIndex GetMediaPoolItem GetSourceStartFrame GetSourceEndFrame GetSourceStartTime GetSourceEndTime GetSelectedClips GetCurrentFolder GetClipList GetStart GetEnd GetUniqueId GetName GetClipColor GetCurrentTimecode SetCurrentTimecode GetSetting GetTrackCount GetTrackName GetItemListInTrack GetLinkedItems GetIsTrackEnabled GetLeftOffset GetRightOffset GetClipEnabled SetClipEnabled SaveProject GetTimelineCount GetTimelineByIndex SetCurrentTimeline GetStartFrame GetEndFrame MoveItems ExportThumbnails GetMediaPool DeleteTimelines GetRenderJobList GetRenderPresetList GetCurrentPage OpenPage DeleteRenderJob LoadRenderPreset DeleteRenderPreset IsRenderingInProgress SaveAsNewRenderPreset DuplicateTimeline DeleteClips DeleteTrack SetCurrentRenderMode SetRenderSettings AddRenderJob StartRendering GetRenderJobStatus GetMarkers AddMarker SetClipColor ImportMedia GetClipProperty GetIsTrackLocked AddTrack SetTrackName AppendToTimeline]], '%S+') do allowed[name]=true end
local function read(file)
    local f=io.open(file,'rb');if not f then return nil end
    local data=f:read('*a');f:close();return data
end
local function write(file,value)
    local f=assert(io.open(file..'.tmp','wb'));f:write(json.encode(value));f:close();assert(os.rename(file..'.tmp',file))
end
local function encode(value)
    if type(value)=='userdata' then count=count+1;objects[count]=value;return {_object=count} end
    -- Resolve 的 Lua 列表带 __flags 元数据，不能把它当成第 N 个片段返回。
    if type(value)=='table' then local out={};for k,v in pairs(value) do if k~='__flags' then out[k]=encode(v) end end;return out end
    if value==nil then return json.null end
    return value
end
local function decode(value)
    if type(value)=='table' then
        if value._object then return assert(objects[value._object],'远程对象已失效') end
        local out={};for k,v in pairs(value) do out[k]=decode(v) end;return out
    end
    return value
end
write(config.dir..'/ready.json',{ready=true})
local started=os.time()
while true do
    if read(config.dir..'/stop') then break end
    local alive=read(config.dir..'/alive.json')
    if alive then local data=json.decode(alive);if data and os.time()-data.time>30 then break end
    elseif os.time()-started>120 then break end
    local raw=read(config.dir..'/request.json')
    if raw then
        os.remove(config.dir..'/request.json')
        local request,_,err=json.decode(raw)
        if request and type(request.id)=='string' and request.id:match('^[a-f0-9%-]+$') then
            local ok,value=pcall(function()
                local object=assert(objects[request.handle],'对象已失效')
                -- JS 代理对任意方法名都返回函数，只有 Lua 宿主能辨认实际时间线接口。
                if request.method=='EZRhythmCapabilities' then
                    return {move=type(object.MoveItems)=='function',picture=type(object.ExportThumbnails)=='function'}
                end
                assert(allowed[request.method],'不支持的达芬奇方法：'..tostring(request.method))
                local method=assert(object[request.method],'达芬奇版本不支持此方法')
                local args=decode(request.args or {})
                return encode(method(object,unpack(args)))
            end)
            write(config.dir..'/response-'..request.id..'.json',ok and {ok=true,value=value} or {ok=false,error=tostring(value)})
        end
    end
    bmd.wait(0.01)
end
end
