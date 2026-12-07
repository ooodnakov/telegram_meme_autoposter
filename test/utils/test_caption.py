import sys
import types

from telegram_auto_poster.utils.caption import (
    extract_ocr_text,
    get_tesseract_info,
)


def _patch_ocr(monkeypatch, text: str | None, raise_err: bool = False) -> None:
    fake_pytesseract = types.SimpleNamespace()
    if raise_err:

        def _raise(*args, **kwargs):
            raise RuntimeError("ocr fail")

        fake_pytesseract.image_to_string = _raise
    else:
        fake_pytesseract.image_to_string = lambda img, lang=None: text
    fake_pytesseract.get_tesseract_version = lambda: "5.3.0"

    class FakeImageHandle:
        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

    fake_image = types.SimpleNamespace(open=lambda path: FakeImageHandle())
    fake_pil = types.ModuleType("PIL")
    fake_pil.Image = fake_image
    monkeypatch.setitem(sys.modules, "pytesseract", fake_pytesseract)
    monkeypatch.setitem(sys.modules, "PIL", fake_pil)
    monkeypatch.setitem(sys.modules, "PIL.Image", fake_image)


def test_extract_ocr_text_success(monkeypatch):
    _patch_ocr(monkeypatch, text="  Hello meme  ")
    result = extract_ocr_text("dummy.jpg", "eng")
    assert result.status == "completed"
    assert result.text == "Hello meme"
    assert result.has_text is True


def test_extract_ocr_text_failure(monkeypatch):
    _patch_ocr(monkeypatch, text=None, raise_err=True)
    result = extract_ocr_text("dummy.jpg", "eng")
    assert result.status == "failed"
    assert result.text == ""
    assert result.has_text is False


def test_get_tesseract_info_with_stub(monkeypatch):
    _patch_ocr(monkeypatch, text="hola")
    info = get_tesseract_info()
    assert info.available is True
    assert info.version == "5.3.0"
