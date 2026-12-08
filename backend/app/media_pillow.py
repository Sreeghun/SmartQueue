"""Single-raster Pillow adapter. Run only in a separately confined private worker."""

from __future__ import annotations

from importlib import import_module
from io import BytesIO

from .media_processing import MAX_AXIS, MAX_PIXELS, PNG_SIGNATURE, ImageFormat, ProcessingError, Raster
from .media_quarantine import MAX_BYTES

_PNG_DENIED = {b"acTL", b"fcTL", b"fdAT", b"iCCP", b"iTXt", b"zTXt"}
_JPEG_SIGNATURE = b"\xff\xd8\xff"
_MAX_PNG_CHUNKS = 2048


def _check_png(data: bytes) -> None:
    cursor = len(PNG_SIGNATURE)
    for index in range(_MAX_PNG_CHUNKS):
        if cursor + 12 > len(data):
            break
        length = int.from_bytes(data[cursor:cursor + 4], "big")
        kind = data[cursor + 4:cursor + 8]
        end = cursor + 12 + length
        if end > len(data) or kind in _PNG_DENIED:
            raise ProcessingError("Unsupported PNG structure.")
        if index == 0 and (kind != b"IHDR" or length != 13):
            raise ProcessingError("Unsupported PNG header.")
        if kind == b"IEND":
            if length != 0 or end != len(data):
                raise ProcessingError("Unsupported PNG ending.")
            return
        cursor = end
    raise ProcessingError("Incomplete or excessively complex PNG.")


class PillowRasterDecoder:
    """Require an explicitly provisioned Pillow build; never permit other codecs."""

    def decode(self, data: bytes, *, max_axis: int, max_pixels: int) -> Raster:
        if (type(data) is not bytes or not 0 < len(data) <= MAX_BYTES
                or not 0 < max_axis <= MAX_AXIS or not 0 < max_pixels <= MAX_PIXELS):
            raise ProcessingError("Invalid raster decode limits.")
        expected: ImageFormat
        if data.startswith(PNG_SIGNATURE):
            expected = "png"
            _check_png(data)
        elif data.startswith(_JPEG_SIGNATURE) and data.endswith(b"\xff\xd9"):
            expected = "jpeg"
        else:
            raise ProcessingError("Only complete PNG and JPEG images are permitted.")

        try:
            image = import_module("PIL.Image")
            image_file = import_module("PIL.ImageFile")
            if image_file.LOAD_TRUNCATED_IMAGES:
                raise ProcessingError("Unsafe decoder configuration.")
            accepted = [expected.upper()]
            with image.open(BytesIO(data), formats=accepted) as source:
                width, height = source.size
                if (source.format != accepted[0] or getattr(source, "n_frames", 1) != 1
                        or not 0 < width <= max_axis or not 0 < height <= max_axis
                        or width * height > max_pixels):
                    raise ProcessingError("Unsupported image type, frame count or dimensions.")
                source.verify()
            with image.open(BytesIO(data), formats=accepted) as source:
                source.load()
                with source.convert("RGBA") as rgba:
                    pixels = rgba.tobytes()
            if len(pixels) != width * height * 4:
                raise ProcessingError("Unexpected decoded raster size.")
            return Raster(expected, width, height, pixels)
        except ProcessingError:
            raise
        except Exception:
            # Decoder diagnostics can contain untrusted metadata or host details.
            raise ProcessingError("The image decoder could not process this file.") from None
