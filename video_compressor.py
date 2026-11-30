import json
import os
import shutil
import subprocess
import tempfile
from dataclasses import dataclass
from typing import Callable, Optional


class CompressionError(Exception):
    pass


@dataclass
class VideoInfo:
    path: str
    size_bytes: int
    duration_seconds: float
    audio_bitrate_bps: Optional[int]
    has_audio: bool

    @property
    def size_mb(self) -> float:
        return self.size_bytes / (1024 * 1024)

    @property
    def size_gb(self) -> float:
        return self.size_bytes / (1024 * 1024 * 1024)


ProgressCallback = Callable[[float, str], None]


def _find_tool(name: str) -> Optional[str]:
    return shutil.which(name)


def ffmpeg_available() -> bool:
    return _find_tool("ffmpeg") is not None and _find_tool("ffprobe") is not None


def ffmpeg_missing_message() -> str:
    return (
        "FFmpeg/FFprobe were not found on your system.\n\n"
        "This app uses FFmpeg to compress videos.\n"
        "Install it and make sure both 'ffmpeg' and 'ffprobe' are on your PATH.\n\n"
        "Windows install options:\n"
        "  - winget install Gyan.FFmpeg\n"
        "  - choco install ffmpeg\n"
        "  - Download from https://ffmpeg.org/download.html"
    )


def probe_video(path: str) -> VideoInfo:
    ffprobe = _find_tool("ffprobe")
    if not ffprobe:
        raise CompressionError(ffmpeg_missing_message())

    if not os.path.isfile(path):
        raise CompressionError(f"File not found: {path}")

    cmd = [
        ffprobe,
        "-v",
        "error",
        "-show_entries",
        "format=duration,size,bit_rate:stream=codec_type,bit_rate",
        "-of",
        "json",
        path,
    ]

    try:
        result = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError as exc:
        raise CompressionError(f"Failed to run ffprobe: {exc}") from exc

    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise CompressionError(f"Could not read video info.\n\n{detail}")

    try:
        data = json.loads(result.stdout or "{}")
    except json.JSONDecodeError as exc:
        raise CompressionError("ffprobe returned invalid data.") from exc

    fmt = data.get("format", {})
    streams = data.get("streams", []) or []

    try:
        duration = float(fmt.get("duration", 0))
    except (TypeError, ValueError):
        duration = 0.0

    try:
        size_bytes = int(fmt.get("size", 0))
    except (TypeError, ValueError):
        size_bytes = 0

    if size_bytes <= 0:
        try:
            size_bytes = os.path.getsize(path)
        except OSError:
            size_bytes = 0

    if duration <= 0:
        raise CompressionError("Could not determine video duration.")

    audio_bitrate = None
    has_audio = False
    for stream in streams:
        if stream.get("codec_type") == "audio":
            has_audio = True
            br = stream.get("bit_rate")
            if br is not None:
                try:
                    audio_bitrate = int(br)
                except (TypeError, ValueError):
                    pass
            break

    if has_audio and not audio_bitrate:
        # Fallback: estimate from format bitrate if available, else default.
        fmt_br = fmt.get("bit_rate")
        try:
            fmt_br_int = int(fmt_br) if fmt_br is not None else 0
        except (TypeError, ValueError):
            fmt_br_int = 0
        # Conservative default audio bitrate when unknown.
        audio_bitrate = 128_000 if fmt_br_int <= 0 else min(192_000, max(96_000, fmt_br_int // 8))

    return VideoInfo(
        path=path,
        size_bytes=size_bytes,
        duration_seconds=duration,
        audio_bitrate_bps=audio_bitrate,
        has_audio=has_audio,
    )


def _format_bytes(num_bytes: int) -> str:
    mb = num_bytes / (1024 * 1024)
    if mb >= 1024:
        return f"{mb / 1024:.2f} GB"
    return f"{mb:.1f} MB"


def compute_bitrates(target_size_bytes: int, info: VideoInfo) -> tuple[int, int]:
    if target_size_bytes <= 0:
        raise CompressionError("Target size must be greater than 0.")

    total_bps = int((target_size_bytes * 8) / info.duration_seconds)
    # Leave a small container overhead margin.
    total_bps = int(total_bps * 0.97)

    audio_bps = 0
    if info.has_audio:
        audio_bps = min(info.audio_bitrate_bps or 128_000, 192_000)
        # Keep audio intelligible; lower bound.
        audio_bps = max(64_000, audio_bps)
        # If target is extremely small, reduce audio further.
        if total_bps < audio_bps + 100_000:
            audio_bps = max(48_000, min(audio_bps, total_bps // 4))

    video_bps = total_bps - audio_bps
    min_video_bps = 100_000
    if video_bps < min_video_bps:
        raise CompressionError(
            "Target size is too small for this video's duration.\n"
            f"Duration: {info.duration_seconds:.1f}s, target: {_format_bytes(target_size_bytes)}.\n"
            "Choose a larger target size."
        )

    return video_bps, audio_bps


def compress_video(
    input_path: str,
    output_path: str,
    target_size_bytes: int,
    progress: Optional[ProgressCallback] = None,
    cancel_flag: Optional[Callable[[], bool]] = None,
) -> str:
    ffmpeg = _find_tool("ffmpeg")
    if not ffmpeg:
        raise CompressionError(ffmpeg_missing_message())

    info = probe_video(input_path)
    video_bps, audio_bps = compute_bitrates(target_size_bytes, info)

    if os.path.abspath(input_path) == os.path.abspath(output_path):
        raise CompressionError("Output path must be different from input path.")

    os.makedirs(os.path.dirname(os.path.abspath(output_path)) or ".", exist_ok=True)

    def report(pct: float, msg: str) -> None:
        if progress:
            progress(max(0.0, min(100.0, pct)), msg)

    def cancelled() -> bool:
        return bool(cancel_flag and cancel_flag())

    passlog = os.path.join(tempfile.gettempdir(), f"compresssir_pass_{os.getpid()}")
    output_ext = os.path.splitext(output_path)[1].lower()
    if not output_ext:
        output_ext = os.path.splitext(input_path)[1].lower() or ".mp4"
        output_path = output_path + output_ext

    # Common args: target bitrate, scale not changed, overwrite.
    base = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        input_path,
        "-c:v",
        "libx264",
        "-b:v",
        str(video_bps),
        "-maxrate",
        str(int(video_bps * 1.5)),
        "-bufsize",
        str(int(video_bps * 2)),
    ]

    if info.has_audio:
        base += ["-c:a", "aac", "-b:a", str(audio_bps)]
    else:
        base += ["-an"]

    # Two-pass for better size accuracy. Pass 1 outputs no file.
    pass1 = base + [
        "-pass",
        "1",
        "-passlogfile",
        passlog,
        "-f",
        "null",
        "-an",
        os.devnull,
    ]
    # Re-add audio handling for pass 1? No audio needed in pass 1; already -an.
    # But base already has audio args - override: remove them by rebuilding.
    pass1 = [
        ffmpeg,
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        input_path,
        "-c:v",
        "libx264",
        "-b:v",
        str(video_bps),
        "-maxrate",
        str(int(video_bps * 1.5)),
        "-bufsize",
        str(int(video_bps * 2)),
        "-pass",
        "1",
        "-passlogfile",
        passlog,
        "-an",
        "-f",
        "null",
        os.devnull,
    ]

    pass2 = base + [
        "-pass",
        "2",
        "-passlogfile",
        passlog,
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        "-nostats",
        output_path,
    ]

    def run_ffmpeg(cmd: list[str], phase: str, phase_offset: float, phase_scale: float) -> None:
        if cancelled():
            raise CompressionError("Compression cancelled.")

        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                universal_newlines=True,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except OSError as exc:
            raise CompressionError(f"Failed to start ffmpeg: {exc}") from exc

        stderr_lines: list[str] = []
        try:
            assert proc.stdout is not None
            assert proc.stderr is not None

            # Read progress from stdout; stderr may contain errors.
            # Use non-blocking-ish approach by reading stdout lines.
            while True:
                if cancelled():
                    proc.kill()
                    proc.wait(timeout=5)
                    raise CompressionError("Compression cancelled.")

                line = proc.stdout.readline()
                if line == "" and proc.poll() is not None:
                    break
                if not line:
                    continue
                line = line.strip()
                if line.startswith("out_time_ms="):
                    val = line.split("=", 1)[1].strip()
                    try:
                        out_ms = int(val)
                        # ffmpeg sometimes reports microseconds as out_time_ms; handle both.
                        if out_ms > info.duration_seconds * 1000 * 100:
                            seconds = out_ms / 1_000_000
                        else:
                            seconds = out_ms / 1_000
                        pct = (seconds / info.duration_seconds) * 100
                        report(phase_offset + pct * phase_scale, f"{phase}: {pct:.0f}%")
                    except ValueError:
                        pass
                elif line.startswith("progress=") and line.endswith("end"):
                    report(phase_offset + 100 * phase_scale, f"{phase}: finalizing...")

            remaining_err = proc.stderr.read() or ""
            if remaining_err.strip():
                stderr_lines.append(remaining_err.strip())

            code = proc.wait(timeout=10)
            if code != 0:
                err = "\n".join(stderr_lines).strip() or "ffmpeg failed."
                raise CompressionError(f"{phase} failed.\n\n{err}")
        finally:
            try:
                if proc.stdout:
                    proc.stdout.close()
            except Exception:
                pass
            try:
                if proc.stderr:
                    proc.stderr.close()
            except Exception:
                pass

    try:
        report(0, "Pass 1/2: analyzing video...")
        # Pass 1 has no -progress pipe, but it's usually faster; run and report coarse progress.
        run_simple_pass(pass1, "Pass 1/2", 0, 0.45, info.duration_seconds, report, cancelled)
        report(45, "Pass 2/2: compressing...")
        run_ffmpeg(pass2, "Pass 2/2", 45, 0.55)
        report(100, "Done")
    finally:
        for ext in (".log", ".log.mbtree", ".log.mbtree.temp", ".log.temp"):
            try:
                p = passlog + ext
                if os.path.exists(p):
                    os.remove(p)
            except OSError:
                pass

    if not os.path.exists(output_path):
        raise CompressionError("Compression finished but output file was not created.")

    return output_path


def run_simple_pass(
    cmd: list[str],
    phase: str,
    phase_offset: float,
    phase_scale: float,
    duration_seconds: float,
    report: ProgressCallback,
    cancelled: Callable[[], bool],
) -> None:
    # Pass 1: no -progress output because of null muxer quirks sometimes; we still add progress.
    # Simpler: run with -progress pipe:1 by inserting before output args.
    # We'll rebuild cmd to include progress.
    cmd = list(cmd)
    # insert progress before -f null
    try:
        f_idx = cmd.index("-f")
    except ValueError:
        f_idx = len(cmd) - 1
    cmd = cmd[:f_idx] + ["-progress", "pipe:1", "-nostats"] + cmd[f_idx:]

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            universal_newlines=True,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except OSError as exc:
        raise CompressionError(f"Failed to start ffmpeg: {exc}") from exc

    stderr_lines: list[str] = []
    try:
        assert proc.stdout is not None
        assert proc.stderr is not None
        while True:
            if cancelled():
                proc.kill()
                proc.wait(timeout=5)
                raise CompressionError("Compression cancelled.")
            line = proc.stdout.readline()
            if line == "" and proc.poll() is not None:
                break
            if not line:
                continue
            line = line.strip()
            if line.startswith("out_time_ms="):
                val = line.split("=", 1)[1].strip()
                try:
                    out_ms = int(val)
                    if out_ms > duration_seconds * 1000 * 100:
                        seconds = out_ms / 1_000_000
                    else:
                        seconds = out_ms / 1_000
                    pct = (seconds / duration_seconds) * 100
                    report(phase_offset + pct * phase_scale, f"{phase}: {pct:.0f}%")
                except ValueError:
                    pass
        remaining_err = proc.stderr.read() or ""
        if remaining_err.strip():
            stderr_lines.append(remaining_err.strip())
        code = proc.wait(timeout=10)
        if code != 0:
            err = "\n".join(stderr_lines).strip() or "ffmpeg failed."
            raise CompressionError(f"{phase} failed.\n\n{err}")
    finally:
        for s in (proc.stdout, proc.stderr):
            try:
                if s:
                    s.close()
            except Exception:
                pass
