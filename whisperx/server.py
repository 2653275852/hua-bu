import logging
import os
import re
import tempfile
import threading
from pathlib import Path

import torch
import whisperx
from faster_whisper import WhisperModel
from fastapi import FastAPI, File, Form, HTTPException, UploadFile

DEVICE = os.getenv("WHISPERX_DEVICE", "cuda" if torch.cuda.is_available() else "cpu")
LANGUAGE = os.getenv("WHISPERX_LANGUAGE", "zh")
MODEL_NAME = os.getenv("WHISPERX_ALIGN_MODEL") or None
TRANSCRIBE_MODEL = os.getenv("WHISPERX_TRANSCRIBE_MODEL", "small")
COMPUTE_TYPE = os.getenv("WHISPERX_COMPUTE_TYPE", "float16" if DEVICE == "cuda" else "int8")
CPU_THREADS = max(1, int(os.getenv("WHISPERX_CPU_THREADS", str(min(4, os.cpu_count() or 1)))))
if DEVICE == "cpu":
    torch.set_num_threads(CPU_THREADS)
MAX_CHARS = int(os.getenv("WHISPERX_SUBTITLE_MAX_CHARS", "18"))
MODEL_DIR = os.getenv("WHISPERX_MODEL_DIR") or None
VAD_THRESHOLD = float(os.getenv("WHISPERX_VAD_THRESHOLD", "0.60"))
VAD_MIN_SPEECH_MS = int(os.getenv("WHISPERX_VAD_MIN_SPEECH_MS", "300"))
VAD_MIN_SILENCE_MS = int(os.getenv("WHISPERX_VAD_MIN_SILENCE_MS", "500"))
VAD_SPEECH_PAD_MS = int(os.getenv("WHISPERX_VAD_SPEECH_PAD_MS", "200"))
NO_SPEECH_THRESHOLD = float(os.getenv("WHISPERX_NO_SPEECH_THRESHOLD", "0.45"))
LOG_PROB_THRESHOLD = float(os.getenv("WHISPERX_LOG_PROB_THRESHOLD", "-0.80"))
PUNCTUATION = "，。！？；：、,.!?;:"
HALLUCINATION_PATTERNS = (
    re.compile(r"^(?:字幕|翻译|校对|后期|时间轴|压制)\s*(?:by|[:：])\s*.+$", re.IGNORECASE),
    re.compile(r"^(?:字幕|翻译|校对)(?:制作|提供|组)?\s+.{1,12}$", re.IGNORECASE),
    re.compile(r"^(?:感谢观看|谢谢观看|请订阅|欢迎订阅|记得订阅|下期再见|未完待续)[！!。.]?$", re.IGNORECASE),
    re.compile(r"^(?:subtitles?|captions?|translated?)\s+by\s+.+$", re.IGNORECASE),
)

app = FastAPI(title="WhisperX forced alignment")
logger = logging.getLogger(__name__)
model_lock = threading.RLock()
models = {}
transcriber = None


def get_model(language: str):
    key = (language, MODEL_NAME)
    if key not in models:
        with model_lock:
            if key not in models:
                models[key] = whisperx.load_align_model(language, DEVICE, MODEL_NAME, MODEL_DIR)
    return models[key]


def get_transcriber():
    global transcriber
    if transcriber is None:
        with model_lock:
            if transcriber is None:
                transcriber = WhisperModel(
                    TRANSCRIBE_MODEL,
                    device=DEVICE,
                    compute_type=COMPUTE_TYPE,
                    download_root=MODEL_DIR,
                    local_files_only=True,
                    cpu_threads=CPU_THREADS,
                )
    return transcriber


def timed_captions(text: str, chars: list[dict], duration: float):
    aligned = [item for item in chars if item.get("char") and not item["char"].isspace()]
    cursor = 0
    mapped = []
    for char in text:
        item = None
        if not char.isspace():
            for index in range(cursor, min(len(aligned), cursor + 8)):
                if aligned[index]["char"].casefold() == char.casefold():
                    item, cursor = aligned[index], index + 1
                    break
            if item is None and cursor < len(aligned) and char not in PUNCTUATION:
                item, cursor = aligned[cursor], cursor + 1
        mapped.append({"char": char, "start": item.get("start") if item else None, "end": item.get("end") if item else None})

    return phrase_captions(mapped, duration)


def phrase_captions(items, duration):
    groups, current = [], []
    last_end = None
    for item in items:
        start, end = item.get("start"), item.get("end")
        spoken = any(not c.isspace() and c not in PUNCTUATION for c in item["char"])
        if spoken and start is not None and last_end is not None and start - last_end >= 0.4 and current:
            groups.append(current)
            current = []
        current.append(item)
        if spoken and end is not None:
            last_end = end
        visible = sum(sum(not c.isspace() and c not in PUNCTUATION for c in part["char"]) for part in current)
        if any(c in "，,。！？!?；;：:" for c in item["char"]) or visible >= MAX_CHARS:
            groups.append(current)
            current = []
    if current:
        groups.append(current)

    captions = []
    for group in groups:
        text = "".join(item["char"] for item in group).strip()
        timed = [item for item in group if item.get("start") is not None and item.get("end") is not None
                 and any(not c.isspace() and c not in PUNCTUATION for c in item["char"])]
        if not timed:
            continue
        start = max(0.0, float(timed[0]["start"]))
        end = min(duration, float(timed[-1]["end"]))
        if captions:
            start = max(start, captions[-1]["end"])
        if end > start:
            captions.append({"text": text, "start": round(start, 3), "end": round(end, 3)})
    return captions


def normalize_transcript_text(text: str):
    return re.sub(r"\s+", " ", text or "").strip()


def is_hallucinated_caption(text: str):
    normalized = normalize_transcript_text(text).strip(PUNCTUATION + " ")
    return not normalized or any(pattern.fullmatch(normalized) for pattern in HALLUCINATION_PATTERNS)


def transcribed_captions(segments):
    captions = []
    for segment in segments:
        if segment.no_speech_prob >= NO_SPEECH_THRESHOLD or segment.avg_logprob < LOG_PROB_THRESHOLD or segment.compression_ratio > 2.4:
            continue
        text = normalize_transcript_text(segment.text)
        if is_hallucinated_caption(text):
            continue
        words = getattr(segment, "words", None) or []
        items = [{"char": word.word, "start": word.start, "end": word.end} for word in words]
        if not items:
            raise HTTPException(422, "Speech timestamps unavailable; cannot create synchronized subtitles")
        captions.extend(phrase_captions(items, float(segment.end)))
    return captions


@app.get("/health")
@app.get("/healthz")
def healthz():
    return {"status": "ok", "device": DEVICE, "language": LANGUAGE, "cuda": torch.cuda.is_available(), "transcribeModel": TRANSCRIBE_MODEL}


def save_upload(audio: UploadFile):
    suffix = Path(audio.filename or "audio.wav").suffix or ".wav"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as target:
        path = target.name
        while chunk := audio.file.read(1024 * 1024):
            target.write(chunk)
    return path


def decode_audio(path: str):
    if Path(path).stat().st_size == 0:
        raise HTTPException(422, "音频文件为空，请上传有效的音频文件")
    try:
        samples = whisperx.load_audio(path)
    except FileNotFoundError as error:
        logger.exception("Audio decoder executable unavailable")
        raise HTTPException(503, "音频解码服务不可用，请联系管理员检查 FFmpeg 配置") from error
    except RuntimeError as error:
        logger.exception("Uploaded audio could not be decoded")
        raise HTTPException(422, "音频文件无法解码，可能已损坏或格式不受支持，请重新上传有效音频") from error
    duration = len(samples) / 16000.0
    if duration <= 0 or duration > 1800:
        raise HTTPException(422, "音频时长无效，请上传有声音且不超过 30 分钟的音频文件")
    return samples, duration


@app.post("/v1/align")
def align(audio: UploadFile = File(...), text: str = Form(...), language: str = Form(LANGUAGE)):
    text = re.sub(r"[\r\n]+", " " , text).strip()
    if not text or len(text) > 5000:
        raise HTTPException(422, "text must contain 1 to 5000 characters")
    path = save_upload(audio)
    try:
        samples, duration = decode_audio(path)
        model, metadata = get_model(language)
        with model_lock:
            result = whisperx.align([{"text": text, "start": 0.0, "end": duration}], model, metadata, samples, DEVICE, return_char_alignments=True)
        chars = [char for segment in result.get("segments", []) for char in segment.get("chars", [])]
        captions = timed_captions(text, chars, duration)
        if not captions:
            raise HTTPException(422, "Dialogue alignment failed; cannot create synchronized subtitles")
        return {"durationSeconds": round(duration, 3), "captions": captions}
    finally:
        Path(path).unlink(missing_ok=True)


@app.post("/v1/transcribe")
def transcribe(audio: UploadFile = File(...), language: str = Form(LANGUAGE)):
    path = save_upload(audio)
    try:
        samples, duration = decode_audio(path)
        model = get_transcriber()
        with model_lock:
            segments, _ = model.transcribe(
                path,
                language=language,
                beam_size=5,
                word_timestamps=True,
                vad_filter=True,
                vad_parameters={
                    "threshold": VAD_THRESHOLD,
                    "min_speech_duration_ms": VAD_MIN_SPEECH_MS,
                    "min_silence_duration_ms": VAD_MIN_SILENCE_MS,
                    "speech_pad_ms": VAD_SPEECH_PAD_MS,
                },
                condition_on_previous_text=False,
                no_speech_threshold=NO_SPEECH_THRESHOLD,
                log_prob_threshold=LOG_PROB_THRESHOLD,
                hallucination_silence_threshold=1.0,
            )
            captions = transcribed_captions(list(segments))
        return {"durationSeconds": round(duration, 3), "captions": captions}
    finally:
        Path(path).unlink(missing_ok=True)
