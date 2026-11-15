# CodePartner Türkçe TTS yardımcı süreci (Aşama 10.1).
# stdin: satır başına JSON istek  {"id": n, "cmd": "health" | "say" | "warmup", ...}
# stdout: "@@CPTTS@@" önekli satır başına JSON yanıt (kütüphanelerin kendi çıktıları önekle ayrılır).
# Motorlar: EMA Lightning (Apache-2.0) ve Ahenk Cep (ağırlıklar CC BY 4.0, atıf gerekir).
# Ahenk Cep çıkarım kodu Hugging Face deposundan SABİT bir revizyonla indirilir (değişen uzak kod çalıştırılmaz).
import json
import os
import sys
import time
import traceback

PREFIX = "@@CPTTS@@"
CEP_REPO = "ozgurguler/ahenk-cep-tr"
CEP_REV = "345c4cbb934815fa96ffd0d5061fd913237544bc"
CEP_STYLES = {"neutral", "angry", "calm", "cheerful", "empathetic", "sad", "surprised"}
MAX_CHARS = 5000

_engines = {}


def out(obj):
    sys.stdout.write(PREFIX + json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _threads():
    import torch

    n = int(os.environ.get("CP_TTS_THREADS", "0") or 0)
    if n > 0:
        torch.set_num_threads(n)


def get_ema():
    if "ema" not in _engines:
        from ema_lightning import EMA

        _engines["ema"] = EMA()
    return _engines["ema"]


def get_cep():
    if "cep" not in _engines:
        from huggingface_hub import snapshot_download

        d = snapshot_download(CEP_REPO, revision=CEP_REV, allow_patterns=["student.pt", "decoder.pt", "ahenk_cep.py"])
        if d not in sys.path:
            sys.path.insert(0, d)
        from ahenk_cep import AhenkCep  # noqa: E402

        _engines["cep"] = AhenkCep(os.path.join(d, "student.pt"), os.path.join(d, "decoder.pt"))
    return _engines["cep"]


def health(_req):
    import platform

    info = {"python": platform.python_version(), "engines": {}}
    try:
        import torch

        info["torch"] = torch.__version__
        info["cuda"] = bool(torch.cuda.is_available())
        info["threads"] = torch.get_num_threads()
    except Exception as e:  # noqa: BLE001
        info["torch_error"] = str(e)
    for name, mod in (("ema", "ema_lightning"), ("ahenk-cep", "trnorm")):
        try:
            m = __import__(mod)
            info["engines"][name] = {"available": True, "version": getattr(m, "__version__", None)}
        except Exception as e:  # noqa: BLE001
            info["engines"][name] = {"available": False, "error": str(e)}
    info["loaded"] = sorted(_engines.keys())
    return info


def _write_wav(path, audio, sr):
    import numpy as np
    import soundfile as sf

    a = np.asarray(audio, dtype="float32").reshape(-1)
    d = os.path.dirname(path)
    if d:
        os.makedirs(d, exist_ok=True)
    sf.write(path, a, int(sr), subtype="PCM_16")
    return len(a) / float(sr)


def say(req):
    text = str(req.get("text") or "").strip()
    path = str(req.get("path") or "")
    engine = req.get("engine") or "ema"
    speed = float(req.get("speed") or 1.0)
    if not text:
        raise ValueError("EMPTY_TEXT|Metin boş")
    if len(text) > MAX_CHARS:
        raise ValueError(f"TOO_LONG|Metin en fazla {MAX_CHARS} karakter olabilir")
    if not path.lower().endswith(".wav") or not os.path.isabs(path):
        raise ValueError("BAD_PATH|Çıktı yolu mutlak bir .wav dosyası olmalı")
    if not 0.5 <= speed <= 2.0:
        raise ValueError("BAD_SPEED|Hız 0.5–2.0 aralığında olmalı")
    t0 = time.time()
    if engine == "ema":
        sp = get_ema().say(text, speed=speed, sample_rate=48000)
        audio, sr = sp.audio, sp.sample_rate
        style = None
    elif engine == "ahenk-cep":
        style = req.get("style") or "neutral"
        if style not in CEP_STYLES:
            raise ValueError("BAD_STYLE|Geçersiz duygu stili")
        steps = int(req.get("steps") or 16)
        if steps not in (4, 8, 16):
            raise ValueError("BAD_STEPS|Adım sayısı 4, 8 veya 16 olmalı")
        audio, sr = get_cep().say(text, style=style, steps=steps, speed=speed)
    else:
        raise ValueError("BAD_ENGINE|Bilinmeyen motor")
    duration = _write_wav(path, audio, sr)
    elapsed = time.time() - t0
    return {"path": path, "engine": engine, "style": style, "sampleRate": int(sr), "durationSec": round(duration, 3), "elapsedSec": round(elapsed, 3), "rtf": round(elapsed / duration, 4) if duration > 0 else None}


def warmup(req):
    engine = req.get("engine") or "ema"
    t0 = time.time()
    (get_ema if engine == "ema" else get_cep)()
    return {"engine": engine, "loadSec": round(time.time() - t0, 3)}


HANDLERS = {"health": health, "say": say, "warmup": warmup}


def main():
    try:
        _threads()
    except Exception:  # noqa: BLE001
        pass
    out({"id": 0, "ok": True, "result": "ready"})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:  # noqa: BLE001
            continue
        rid = req.get("id")
        fn = HANDLERS.get(req.get("cmd"))
        if not fn:
            out({"id": rid, "ok": False, "code": "BAD_CMD", "error": "Bilinmeyen komut"})
            continue
        try:
            out({"id": rid, "ok": True, "result": fn(req)})
        except ValueError as e:
            msg = str(e)
            code, _, text = msg.partition("|") if "|" in msg else ("ERROR", "", msg)
            out({"id": rid, "ok": False, "code": code, "error": text})
        except Exception as e:  # noqa: BLE001
            out({"id": rid, "ok": False, "code": "ENGINE_ERROR", "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-1500:]})


if __name__ == "__main__":
    main()
