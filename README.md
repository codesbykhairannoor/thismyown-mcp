# ThisMyOwn MCP Server (`thismyown-mcp`)

**100% Local-First Privacy Suite MCP Server** for AI assistants (Claude Desktop, Cursor, Windsurf, VS Code Copilot, Antigravity, Goose).

Process **PDFs, Images, QR Codes, Barcodes, Video & Audio** directly on the user's machine with **zero cloud uploads** — powered by the engines behind the **ThisMyOwn Privacy Suite**:
- **HandleMyFile** ([handlemyfile.com](https://handlemyfile.com)) — PDF merge, split, rotate, metadata scrub, structural/Ghostscript compress, text-to-PDF
- **HelpMyIMG** ([helpmyimg.com](https://helpmyimg.com)) — WebP/AVIF/JPEG/PNG/TIFF compression & conversion via native `libvips` (`sharp`), EXIF privacy strip, resize/crop, batch optimize
- **CreateMy-QR** ([createmy-qr.com](https://createmy-qr.com)) — Local PNG/SVG QR codes, 12+ retail/industrial barcodes (Code128, EAN-13, UPC-A, DataMatrix, PDF417, Aztec), batch generator
- **SolveMyMedia** ([solvemymedia.com](https://solvemymedia.com)) — FFmpeg/FFprobe local video compression, audio extraction, clip trimming, and palette-optimized GIF conversion

---

## Quick Start (Zero Repo Clone)

### 1. Claude Desktop / Cursor / Windsurf / Antigravity Config

```json
{
  "mcpServers": {
    "thismyown": {
      "command": "npx",
      "args": ["-y", "thismyown-mcp"],
      "env": {
        "THISMYOWN_LICENSE_KEY": ""
      }
    }
  }
}
```

### 2. Optional: Activate Your Unified PRO Pass (`TMO-...`)

Free tier includes single-file PDF/Image/QR/Media tools out of the box.  
One **ThisMyOwn PRO License Key** (from [handlemyfile.com/pricing](https://handlemyfile.com/pricing) or [createmy-qr.com/pricing](https://createmy-qr.com/pricing)) unlocks unlimited batch processing, SVG vector exports, and 4K media mastering across **all 4 websites + this local MCP**:

```bash
npx -y thismyown-mcp activate TMO-YOUR-LICENSE-KEY
```

Or ask your AI assistant directly:
> *"Activate my ThisMyOwn PRO license key `TMO-...`"*

License keys are verified directly against Polar.sh's public Customer Portal validation endpoint and cached locally at `~/.thismyown/license.json` (with 7-day offline grace support).

---

## Available MCP Tools (20 Tools)

| Category | Tool Name | Description | Tier |
|---|---|---|---|
| **PDF** | `pdf_info` | Inspect page count, sizes & metadata | Free |
| **PDF** | `pdf_merge` | Merge PDFs locally (`<=3` Free / Unlimited PRO) | Free + PRO |
| **PDF** | `pdf_split` | Extract ranges or split 1 PDF per page (`<=10p` Free) | Free + PRO |
| **PDF** | `pdf_rotate` | Rotate pages 90/180/270 degrees | Free |
| **PDF** | `pdf_strip_metadata` | Scrub Author/Creator/Dates for privacy | Free |
| **PDF** | `pdf_compress` | Compact streams or run local Ghostscript preset | Free |
| **PDF** | `pdf_text_to_pdf` | Generate clean A4 PDF from text | Free |
| **Image** | `image_info` | Inspect dimensions, format & EXIF flags | Free |
| **Image** | `image_compress_convert` | Convert/compress WebP/AVIF/JPEG/PNG/TIFF + strip EXIF | Free |
| **Image** | `image_resize_crop` | Resize, crop, rotate, grayscale | Free |
| **Image** | `image_batch_process` | Batch optimize folder (`<=2` Free / Unlimited PRO) | Free + PRO |
| **QR / Barcode** | `qr_generate` | Generate QR code (`PNG` Free / `SVG` & HD PRO) | Free + PRO |
| **QR / Barcode** | `barcode_generate` | 12+ barcode symbologies (`PNG` Free / `SVG` PRO) | Free + PRO |
| **QR / Barcode** | `qr_batch_generate` | Batch QR codes (`<=3` Free / Unlimited PRO) | Free + PRO |
| **Audio / Video** | `media_info` | Inspect streams/codecs via local FFprobe | Free |
| **Audio / Video** | `media_compress_video` | Compress H.264/AAC MP4 (`<=1080p` Free / 4K PRO) | Free + PRO |
| **Audio / Video** | `media_trim_extract_audio` | Extract MP3/M4A/WAV/OGG or trim clip | Free |
| **Audio / Video** | `media_to_gif` | Convert clip to palettegen animated GIF | Free |
| **Suite** | `thismyown_status` | Check local engines, FFmpeg path & PRO tier | Free |
| **Suite** | `activate_pro_license` | Verify & save Polar PRO key (`TMO-...`) | Free |

---

## Security Controls

- **Optional Workspace Lock:** Set `THISMYOWN_WORKSPACE=/path/to/folder` in `env` to restrict all local reads and writes strictly inside that folder.
- **No Shell Interpolation:** Local FFmpeg/FFprobe and Ghostscript invocations use `execFile` argument arrays (`shell: false`).
- **Zero Cloud Upload:** Files never leave your computer.

## License

MIT © [ThisMyOwn](https://handlemyfile.com)
