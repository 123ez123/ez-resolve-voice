"""达芬奇注入 project 后运行。只读采集四角色验收时间线；同一项目内多次快照可按片段 ID 逐项比较。"""
timeline = project.GetCurrentTimeline()
assert timeline.GetName() == "EZ Voice 020 · 四号线的末班车 · 单句返修"
clips = {}
for track in range(1, timeline.GetTrackCount("audio") + 1):
    for clip in timeline.GetItemListInTrack("audio", track) or []:
        media = clip.GetMediaPoolItem()
        clips[clip.GetUniqueId()] = {
            "track": track,
            "name": timeline.GetTrackName("audio", track),
            "start": clip.GetStart(),
            "end": clip.GetEnd(),
            "media": media.GetUniqueId(),
            "file": media.GetClipProperty("File Path"),
            "in": clip.GetSourceStartFrame(),
            "out": clip.GetSourceEndFrame(),
            "enabled": clip.GetClipEnabled(),
            "color": clip.GetClipColor(),
            "markers": sorted(str(m.get("customData")) for m in clip.GetMarkers().values()),
        }
result = clips
