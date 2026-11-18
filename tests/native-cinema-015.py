"""在达芬奇注入 project 后执行，只读核对两场自写剧本和一版单句补录。"""
def verify_scene(timeline, expected):
    tracks = {}
    placements = []
    for track in range(1, timeline.GetTrackCount("audio") + 1):
        clips = timeline.GetItemListInTrack("audio", track) or []
        if not clips:
            continue
        name = timeline.GetTrackName("audio", track)
        role = name.removeprefix("EZ 对白 · ")
        assert role in expected and role not in tracks, name
        colors = {clip.GetClipColor() for clip in clips}
        assert len(colors) == 1 and "" not in colors, name
        tracks[role] = {"clips": len(clips), "color": colors.pop()}
        for clip in clips:
            assert clip.GetMediaPoolItem(), "缺少回填媒体"
            placements.append((int(clip.GetStart()), int(clip.GetEnd()), role))
    placements.sort()
    assert [item[2] for item in placements] == expected, "发言顺序或角色数量不符"
    assert len(set(info["color"] for info in tracks.values())) == len(tracks)
    # 样片未设置句间留白，时间线必须逐帧连续，重复回填也不能增加片段。
    assert all(start < end for start, end, _ in placements)
    assert all(left[1] == right[0] for left, right in zip(placements, placements[1:]))
    fps = float(timeline.GetSetting("timelineFrameRate"))
    frames = placements[-1][1] - placements[0][0]
    return {"tracks": tracks, "frames": frames, "fps": fps, "seconds": round(frames / fps, 3)}

base = "EZ 对白验收 · 四号线的末班车"
roles = "程雨 老周 阿满 广播员 程雨 阿满 老周 广播员 程雨 阿满 老周 广播员".split()
expected_by_title = {base: roles, base + " · 长场": roles[:-1] + "程雨 阿满 老周 程雨 广播员".split()}
expected_by_title[base + " · 定稿"] = expected_by_title[base + " · 长场"]
result = {}
for idx in range(1, project.GetTimelineCount() + 1):
    timeline = project.GetTimelineByIndex(idx)
    title = timeline.GetName()
    if title in expected_by_title:
        result[title] = verify_scene(timeline, expected_by_title[title])
assert len(result) == 3, "请先生成两场及补录定稿的验收时间线"
