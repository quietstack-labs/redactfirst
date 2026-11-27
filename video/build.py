"""Assemble video/demo.mp4 (1080p, TTS voice-over, burned-in English captions).

Inputs: work/audio/<scene>.mp3 (edge-tts), work/frames/<scene>/*.jpg + index.json
(record.py), work/images/*.png (slides.py + fallback screenshots).
"""
import json, os, re, subprocess

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = os.path.join(HERE, "work")
FF = os.environ.get("FFMPEG_BIN", r"C:\ffmpeg-2023-06-08-git-024c30aa3b-essentials_build\bin")
FFMPEG, FFPROBE = os.path.join(FF, "ffmpeg.exe"), os.path.join(FF, "ffprobe.exe")
PAD = 0.6
VF = "scale=1920:1080:force_original_aspect_ratio=decrease:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x0b0f14,fps=30,format=yuv420p"


def run(args, cwd=WORK):
    subprocess.run(args, cwd=cwd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def duration(path):
    out = subprocess.run([FFPROBE, "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path], capture_output=True, text=True)
    return float(out.stdout.strip())


def concat_file(name, items):
    """items: list of (path, seconds)."""
    lines = ["ffconcat version 1.0"]
    for path, sec in items:
        lines += [f"file '{path.replace(os.sep, '/')}'", f"duration {sec:.3f}"]
    lines.append(f"file '{items[-1][0].replace(os.sep, '/')}'")
    p = os.path.join(WORK, f"{name}.ffconcat")
    open(p, "w").write("\n".join(lines) + "\n")
    return p


def chunks(text, limit=84):
    parts, out = re.split(r"(?<=[.?!:])\s+", text), []
    for s in parts:
        while len(s) > limit:
            cut = s.rfind(", ", 0, limit)
            cut = cut + 1 if cut > 20 else s.rfind(" ", 0, limit)
            out.append(s[:cut].strip())
            s = s[cut:].strip()
        if s:
            out.append(s)
    return out


def ts(t):
    h, m = int(t // 3600), int(t % 3600 // 60)
    return f"{h:02d}:{m:02d}:{t % 60:06.3f}".replace(".", ",")


def main():
    scenes = json.load(open(os.path.join(HERE, "narration.json"), encoding="utf8"))
    index = dict((k, v) for k, v in json.load(open(os.path.join(WORK, "frames", "index.json"))))
    os.makedirs(os.path.join(WORK, "clips"), exist_ok=True)
    clips, srt, t0, n = [], [], 0.0, 1
    for s in scenes:
        sid = s["id"]
        audio = os.path.join(WORK, "audio", sid + ".mp3")
        a = duration(audio)
        target = a + PAD
        if s["kind"] == "live":
            frames = index[sid]
            real = frames[-1][0] - frames[0][0] + 0.25
            scale = min(1.0, target / real)
            items = []
            for i, (t, p) in enumerate(frames):
                nxt = frames[i + 1][0] if i + 1 < len(frames) else t + 0.25
                items.append((p, (nxt - t) * scale))
            used = sum(d for _, d in items)
            if used < target:
                items[-1] = (items[-1][0], items[-1][1] + target - used)
        else:
            imgs = sorted(f for f in os.listdir(os.path.join(WORK, "images")) if f.startswith(sid))
            per = target / len(imgs)
            items = [(os.path.join(WORK, "images", f), per) for f in imgs]
        cf = concat_file(sid, items)
        out = os.path.join(WORK, "clips", sid + ".mp4")
        run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", cf, "-i", audio,
             "-filter_complex", f"[0:v]{VF}[v];[1:a]apad,atrim=0:{target:.3f},aresample=48000[a]",
             "-map", "[v]", "-map", "[a]", "-t", f"{target:.3f}",
             "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac", "-b:a", "160k", out])
        clips.append(out)
        cs = chunks(s["text"])
        total = sum(len(c) for c in cs)
        t = t0 + 0.15
        for c in cs:
            d = a * len(c) / total
            srt.append(f"{n}\n{ts(t)} --> {ts(t + d - 0.05)}\n{c}\n")
            n += 1
            t += d
        t0 += target
        print(f"{sid}: audio {a:.1f}s, clip {target:.1f}s")
    open(os.path.join(WORK, "captions.srt"), "w", encoding="utf8").write("\n".join(srt))
    lst = os.path.join(WORK, "clips.txt")
    open(lst, "w").write("".join(f"file 'clips/{os.path.basename(c)}'\n" for c in clips))
    run([FFMPEG, "-y", "-f", "concat", "-safe", "0", "-i", "clips.txt", "-c", "copy", "joined.mp4"])
    style = "FontName=Arial,FontSize=12,Bold=0,Italic=0,PrimaryColour=&H00FFFFFF,OutlineColour=&H80000000,BackColour=&H99000000,BorderStyle=3,Outline=1,Shadow=0,MarginV=28"
    run([FFMPEG, "-y", "-i", "joined.mp4", "-vf", f"subtitles=captions.srt:force_style='{style}'",
         "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "copy", "-movflags", "+faststart",
         os.path.join("..", "demo.mp4")])
    print("demo.mp4", round(duration(os.path.join(HERE, "demo.mp4")), 1), "s")


if __name__ == "__main__":
    main()
