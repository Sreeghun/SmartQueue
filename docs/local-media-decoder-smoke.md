# Local media decoder smoke

This optional smoke test uses an existing Pillow installation and only synthetic
image bytes. Run from the repository root. Select the interpreter that can
already import Pillow; the default below is the system Python on Linux.
No downloads, configuration changes, database, scanner, or backend server
are required. If Pillow cannot be imported, report that the smoke test did
not run; don't substitute a mock.

```bash
cd backend
/usr/bin/python3 - <<'PY'
from io import BytesIO
from PIL import Image, __version__
from app.media_pillow import PillowRasterDecoder
from app.media_processing import MAX_AXIS, MAX_PIXELS, _encode_png

marker = b"Synthetic camera metadata, not publication data"
buffer = BytesIO()
with Image.new("RGB", (6, 4), (20, 80, 140)) as image:
    exif = image.getexif()
    exif[270] = marker.decode("ascii")
    image.save(buffer, format="JPEG", exif=exif.tobytes())
source = buffer.getvalue()
assert marker in source
raster = PillowRasterDecoder().decode(source, max_axis=MAX_AXIS, max_pixels=MAX_PIXELS)
png = _encode_png(raster, "jpeg")
assert marker not in png and png != source
with Image.open(BytesIO(png)) as output:
    assert output.size == (6, 4) and output.format == "PNG" and output.info == {}
    output.load()
print(f"Pillow {__version__}: decoded JPEG and re-encoded a metadata-free 6x4 PNG")
PY
```

Run at `dcd0241` with Python 3.13.5 and installed Pillow 11.1.0: **passed**.
This checks the actual decoder and encoder, not the PostgreSQL storage,
approval, withdrawal, or serving lifecycle. The cached backend test
environment used Python 3.12.16 and did not have a compatible Pillow build;
the integrated gallery decoder lifecycle was not rerun. The repository
does not pin Pillow. No malware-scanning or production readiness was verified.

## Opt-in PostgreSQL gallery lifecycle with a separate Pillow interpreter

If Pillow is already installed in a different Linux Python interpreter,
the backend test environment can run the complete synthetic gallery
lifecycle without installing Pillow or mixing interpreter ABIs. Configure
and migrate a disposable loopback PostgreSQL database named
`smartqueue_test` per the backend test setup, set `TEST_DATABASE_URL`, then
run the following from `backend/` using the backend test environment:

```bash
SMARTQUEUE_TEST_GALLERY_PILLOW_PYTHON=/usr/bin/python3 \
  python -m pytest -q tests/test_media_gallery_decoder_lifecycle.py
```

Set the variable to the absolute path of an existing trusted Python with
Pillow. When it is unset, the test continues to use Pillow in-process if
available. When set, the test uses the committed decoder in the second
interpreter, with a ten-second limit and a 4 KiB file/output ceiling for
the synthetic image. It also uses that interpreter to generate the source
JPEG and inspect the resulting PNG. This is a test-only transport, not a
production isolation design.

The PostgreSQL/gallery path checks real decoding and metadata removal,
private storage, review and publication permissions, and withdrawal from
both public aliases. Its two scanner peers verify protocol and which bytes
were scanned; they do not perform actual malware detection. This exercises
only local opt-in test routes.
