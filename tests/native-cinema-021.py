"""在官方脚本环境注入 project 后运行。输出不含音频内容，用于比对同一测试时间线不同轮次的剪点、媒体和启用状态。"""
timeline = project.GetCurrentTimeline()
assert timeline.GetName() == "EZ Voice 021 · 四号线的末班车 · 画面表演"
clips = {}
for kind in ["audio", "video"]:
    for track in range(1, timeline.GetTrackCount(kind) + 1):
        for clip in timeline.GetItemListInTrack(kind, track) or []:
            clips[clip.GetUniqueId()] = {
                "track": timeline.GetTrackName(kind, track),
                "media": clip.GetMediaPoolItem().GetUniqueId(),
                "start": clip.GetStart(),
                "end": clip.GetEnd(),
                "left": clip.GetLeftOffset(),
                "right": clip.GetRightOffset(),
                "enabled": clip.GetClipEnabled(),
                "color": clip.GetClipColor(),
                "markers": sorted(str(m.get("customData")) for m in clip.GetMarkers().values()),
            }
result = clips
