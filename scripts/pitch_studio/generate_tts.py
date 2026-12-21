#!/usr/bin/env python3
"""
SabiEdu Kenyan Voiceover & Broadcast Caption Generator
Uses Microsoft Kenyan English Female neural voice (en-KE-AsiliaNeural) via edge-tts.
Produces MP3 audio clips and word-synced cue metadata in scripts/pitch_studio/work/audio/.
"""

import argparse
import asyncio
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import edge_tts

VOICE = "en-KE-AsiliaNeural"
RATE = "+4%"
AUDIO_DIR = Path(__file__).resolve().parent / "work" / "audio"
MANIFEST_PATH = Path(__file__).resolve().parent / "work" / "manifest.json"
DURATIONS_PATH = AUDIO_DIR / "durations.json"

CAPTION_REPLACEMENTS = [
    (r"\bSabi Edu\b", "SabiEdu"),
    (r"\bE R P\b", "ERP"),
    (r"\bP D F\b", "PDF"),
    (r"\bO M R\b", "OMR"),
    (r"\bC R M\b", "CRM"),
    (r"\bH R\b", "HR"),
    (r"\bI T\b", "IT"),
    (r"\bB I\b", "BI"),
    (r"\bK P I\b", "KPI"),
    (r"\bA I\b", "AI"),
    (r"\bS T K\b", "STK"),
    (r"\bK D N four zero two A\b", "KDN 402A"),
    (r"\bK D N four-zero-two-A\b", "KDN 402A"),
    (r"\bfour-zero-two-A\b", "402A"),
    (r"\bfour zero two A\b", "402A"),
    (r"\btwenty-four-seven\b", "24/7"),
    (r"\btwenty four seven\b", "24/7"),
]


def clean_caption_text(text: str) -> str:
    out = text
    for pat, repl in CAPTION_REPLACEMENTS:
        out = re.sub(pat, repl, out)
    out = re.sub(r"\s+([.,!?;:])", r"\1", out)
    out = re.sub(r"\s+", " ", out).strip()
    return out


def probe_duration(mp3_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe",
            "-v",
            "error",
            "-show_entries",
            "format=duration",
            "-of",
            "default=noprint_wrappers=1:nokey=1",
            str(mp3_path),
        ],
        text=True,
    ).strip()
    return float(out)


def attach_punctuation(tts_text: str, words: list[dict]) -> list[dict]:
    """Attach trailing punctuation from tts_text onto corresponding WordBoundary tokens."""
    cursor = 0
    enriched = []
    lower_src = tts_text.lower()
    for w in words:
        tok = w["text"].strip()
        if not tok:
            continue
        idx = lower_src.find(tok.lower(), cursor)
        display = tok
        if idx != -1:
            end_pos = idx + len(tok)
            trail = ""
            while end_pos < len(tts_text) and tts_text[end_pos] in ".,!?;:—–-’'\"":
                if tts_text[end_pos] in ".,!?;:—":
                    trail += tts_text[end_pos]
                    end_pos += 1
                    break
                end_pos += 1
            display = tts_text[idx : idx + len(tok)] + trail
            cursor = idx + len(tok)
        enriched.append({"start": w["start"], "end": w["end"], "text": display})
    return enriched


TOKEN_MERGES = [
    (["sabi", "edu"], "SabiEdu"),
    (["e", "r", "p"], "ERP"),
    (["p", "d", "f"], "PDF"),
    (["o", "m", "r"], "OMR"),
    (["c", "r", "m"], "CRM"),
    (["k", "p", "i"], "KPI"),
    (["s", "t", "k"], "STK"),
    (["h", "r"], "HR"),
    (["i", "t"], "IT"),
    (["b", "i"], "BI"),
    (["a", "i"], "AI"),
    (["k", "d", "n"], "KDN"),
]


def merge_acronym_tokens(tokens: list[dict]) -> list[dict]:
    """Merge multi-word TTS spellings (e.g. 'E R P') BEFORE cue wrapping so acronyms never split across captions."""
    out = []
    i = 0
    n = len(tokens)
    while i < n:
        matched = False
        for seq, repl in TOKEN_MERGES:
            k = len(seq)
            if i + k <= n:
                norms = [re.sub(r"[.,!?;:—–-]+$", "", tokens[i + j]["text"]).lower() for j in range(k)]
                if norms == seq:
                    last_raw = tokens[i + k - 1]["text"]
                    m = re.search(r"([.,!?;:—]+)$", last_raw)
                    trail = m.group(1) if m else ""
                    out.append({"start": tokens[i]["start"], "end": tokens[i + k - 1]["end"], "text": repl + trail})
                    i += k
                    matched = True
                    break
        if not matched:
            out.append(tokens[i])
            i += 1
    return out


def build_cues_from_words(tts_text: str, words: list[dict], duration: float) -> list[dict]:
    if not words:
        return build_fallback_cues(tts_text, duration)

    tokens = merge_acronym_tokens(attach_punctuation(tts_text, words))
    cues = []
    buf = []
    buf_len = 0

    def flush():
        nonlocal buf, buf_len
        if not buf:
            return
        raw_line = " ".join(x["text"] for x in buf)
        text = clean_caption_text(raw_line)
        start = max(0.0, buf[0]["start"])
        end = min(duration, max(start + 0.35, buf[-1]["end"] + 0.12))
        if text:
            cues.append({"start": round(start, 3), "end": round(end, 3), "text": text})
        buf = []
        buf_len = 0

    for tok in tokens:
        t = tok["text"]
        projected = buf_len + (1 if buf else 0) + len(t)
        if buf and (projected > 66 or len(buf) >= 11):
            flush()
        buf.append(tok)
        buf_len += (1 if len(buf) > 1 else 0) + len(t)
        if t.endswith((".", "?", "!", ";", "—")) and len(buf) >= 3:
            flush()
        elif t.endswith(",") and buf_len >= 38:
            flush()
    flush()

    # Clamp gaps cleanly so back-to-back cues never overlap and feel seamless
    for i in range(len(cues) - 1):
        if cues[i]["end"] > cues[i + 1]["start"]:
            cues[i]["end"] = round(cues[i + 1]["start"], 3)
        elif cues[i + 1]["start"] - cues[i]["end"] < 0.20:
            cues[i]["end"] = round(cues[i + 1]["start"], 3)
    if cues:
        cues[-1]["end"] = round(min(duration, cues[-1]["end"] + 0.15), 3)
    return cues


def build_fallback_cues(tts_text: str, duration: float) -> list[dict]:
    clean = clean_caption_text(tts_text)
    parts = [p.strip() for p in re.split(r"(?<=[.!?;—])\s+", clean) if p.strip()]
    if not parts:
        parts = [clean]
    # Sub-split very long clauses
    chunks = []
    for p in parts:
        if len(p) <= 68:
            chunks.append(p)
        else:
            words = p.split()
            cur = []
            for w in words:
                if cur and sum(len(x) + 1 for x in cur) + len(w) > 66:
                    chunks.append(" ".join(cur))
                    cur = [w]
                else:
                    cur.append(w)
            if cur:
                chunks.append(" ".join(cur))
    total_chars = max(1, sum(len(c) for c in chunks))
    t = 0.05
    avail = max(0.5, duration - 0.1)
    cues = []
    for c in chunks:
        seg = avail * (len(c) / total_chars)
        cues.append({"start": round(t, 3), "end": round(t + seg, 3), "text": c})
        t += seg
    return cues


async def synth_scene(scene_id: str, tts_text: str, mp3_path: Path) -> list[dict]:
    comm = edge_tts.Communicate(tts_text, voice=VOICE, rate=RATE, boundary="WordBoundary")
    words = []
    tmp_path = mp3_path.with_suffix(".tmp.mp3")
    with open(tmp_path, "wb") as f:
        async for ch in comm.stream():
            ctype = ch.get("type")
            if ctype == "audio":
                f.write(ch["data"])
            elif ctype == "WordBoundary":
                start = ch["offset"] / 10_000_000.0
                dur = ch["duration"] / 10_000_000.0
                words.append({"start": start, "end": start + dur, "text": ch.get("text", "")})
    os.replace(tmp_path, mp3_path)
    return words


async def run_all(args):
    if not MANIFEST_PATH.exists():
        print(f"Manifest not found: {MANIFEST_PATH}", file=sys.stderr)
        sys.exit(1)

    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    durations = json.loads(DURATIONS_PATH.read_text(encoding="utf-8")) if DURATIONS_PATH.exists() else {}

    targets = []
    if args.pillar:
        for s in manifest["scenes"]:
            if s.get("pillarId") == args.pillar:
                targets.append(s)
    else:
        targets = manifest["scenes"]

    if not targets:
        print("No matching scenes in manifest.", file=sys.stderr)
        sys.exit(1)

    print(f"Synthesizing {len(targets)} scene(s) with voice {VOICE} ({RATE})...")
    for idx, sc in enumerate(targets, 1):
        sid = sc["id"]
        mp3_path = AUDIO_DIR / f"{sid}.mp3"
        if mp3_path.exists() and sid in durations and not args.force:
            print(f"  [{idx}/{len(targets)}] {sid}: cached ({durations[sid]['durationSec']:.2f}s)")
            continue
        words = await synth_scene(sid, sc["tts"], mp3_path)
        dur = probe_duration(mp3_path)
        cues = build_cues_from_words(sc["tts"], words, dur)
        durations[sid] = {
            "durationSec": round(dur, 3),
            "mp3File": mp3_path.name,
            "wordCount": len(words),
            "cues": cues,
        }
        DURATIONS_PATH.write_text(json.dumps(durations, indent=2), encoding="utf-8")
        print(f"  [{idx}/{len(targets)}] {sid}: {dur:.2f}s | {len(words)} words | {len(cues)} cues")

    print(f"Saved timings to {DURATIONS_PATH}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pillar", help="Only synthesize a specific pillar (e.g. p01)")
    parser.add_argument("--all", action="store_true", help="Synthesize all scenes")
    parser.add_argument("--force", action="store_true", help="Regenerate cached MP3s")
    args = parser.parse_args()
    asyncio.run(run_all(args))


if __name__ == "__main__":
    main()
