# ThisMyOwn Privacy Suite MCP (`thismyown-mcp`)

[![CI](https://github.com/codesbykhairannoor/thismyown-mcp/actions/workflows/ci-publish.yml/badge.svg?branch=main)](https://github.com/codesbykhairannoor/thismyown-mcp/actions/workflows/ci-publish.yml)
[![npm version](https://img.shields.io/npm/v/thismyown-mcp?color=0ea5e9)](https://www.npmjs.com/package/thismyown-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![MCP Compatible](https://img.shields.io/badge/MCP-Tools%20%7C%20Prompts%20%7C%20Resources-6366f1)](https://modelcontextprotocol.io)

> **TL;DR (For Humans & AI Agents):** `thismyown-mcp` is an all-in-one, **100% local-first, zero-upload Model Context Protocol (MCP) server** with **31 tools, 3 workflow prompts, and 1 resource guide**. It gives Claude Desktop, Cursor, Windsurf, VS Code Copilot, Antigravity, and Codex CLI direct local superpowers for **PDF manipulation, WebP/AVIF/srcset image optimization, QR & industrial barcodes, and FFmpeg audio/video engineering** — plus **1-click browser login** across all 4 ThisMyOwn websites.

Built on the engines behind the **ThisMyOwn Privacy Suite**:
- **[HandleMyFile](https://handlemyfile.com)** — Local PDF merge, split, rotate, metadata scrub, stream/Ghostscript compress, watermarks, page numbers, images-to-PDF, text-to-PDF
- **[HelpMyIMG](https://helpmyimg.com)** — Native `libvips` (`sharp`) WebP/AVIF/JPEG/PNG/TIFF compression, EXIF/GPS stripping, resize/crop, watermarks, dominant color palettes, responsive `<img srcset>` & favicon packs
- **[CreateMy-QR](https://createmy-qr.com)** — Local PNG/SVG QR codes, structured Wi-Fi / vCard / Email / Geo QR builders, and 12 retail/industrial barcode symbologies
- **[SolveMyMedia](https://solvemymedia.com)** — Local FFmpeg/FFprobe video compression, audio extraction, silence detection, storyboard frame extraction, EBU R128 loudness normalization, clip concatenation, and palettegen GIFs

---

## Why `thismyown-mcp` vs Single-Purpose / Cloud MCPs?

| Capability | `thismyown-mcp` | Typical Single-Domain MCPs (e.g., FFmpeg-only wrappers) | Cloud API MCPs |
|---|---|---|---|
| **All-in-One Local Media** | PDF + Image + QR/Barcode + Video/Audio (**30 tools**) | Usually Video/FFmpeg only | Separate paid APIs |
| **Zero Cloud Upload** | **Yes** (100% local disk) | Yes | No (uploads sensitive user files) |
| **Native Image Speed (`libvips`)** | **Yes** via `sharp` (WebP, AVIF, EXIF strip, `srcset`, palettes) | No (uses heavy FFmpeg for images or none) | Cloud rate limits |
| **AI Frontend Helpers** | `<img srcset>` HTML + favicon packs + dominant hex color | No | No |
| **Podcast & Creator Tools** | `media_silence_detect` + EBU R128 `-16 LUFS` normalize + storyboard frames | Basic trim/transcode only | Cloud billing per minute |
| **Structured Security Guard** | Optional `THISMYOWN_WORKSPACE` lock + zero-shell `execFile` | Often raw shell commands | External API keys required |
| **AI Discoverability** | Built-in MCP Prompts + `thismyown://guide` + `llms.txt` + `server.json` | Basic tool list | Proprietary |

---

## Quick Start (Zero Repo Clone)

### Claude Desktop / Cursor / Windsurf / Antigravity

Add to `claude_desktop_config.json`, `.cursor/mcp.json`, or your MCP client config:

```json
{
  "mcpServers": {
    "thismyown": {
      "command": "npx",
      "args": ["-y", "thismyown-mcp"],
      "env": {
        "THISMYOWN_WORKSPACE": "",
        "THISMYOWN_LICENSE_KEY": ""
      }
    }
  }
}
```

### VS Code Copilot (`.vscode/mcp.json`)

```json
{
  "servers": {
    "thismyown": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "thismyown-mcp"]
    }
  }
}
```

### Run Directly from GitHub (Alternative)

```json
{
  "mcpServers": {
    "thismyown": {
      "command": "npx",
      "args": ["-y", "github:codesbykhairannoor/thismyown-mcp"]
    }
  }
}
```

---

## 1-Click Browser Login or PRO Key (`TMO-...`)

All core single-file tools are **Free** with zero account needed.  
To sync your Free or **ThisMyOwn PRO** account seamlessly (just like Figma/Vercel CLI), run 1-click browser login via **any** of the 4 Privacy Suite sites:

```bash
npx -y thismyown-mcp login
# Or choose your preferred suite site:
npx -y thismyown-mcp login --site createmy-qr
npx -y thismyown-mcp login --site helpmyimg
npx -y thismyown-mcp login --site solvemymedia
```

Or ask your AI assistant directly: *"Connect my ThisMyOwn account (`login_thismyown`)"*.  
Prefer a Polar.sh key directly? Use `npx -y thismyown-mcp activate TMO-YOUR-LICENSE-KEY` ([handlemyfile.com/pricing](https://handlemyfile.com/pricing) / [createmy-qr.com/pricing](https://createmy-qr.com/pricing)).

---

## Complete Tool Reference (30 Tools)

### PDF Tools (9) — HandleMyFile Engine
| Tool | Purpose | Tier |
|---|---|---|
| `pdf_info` | Inspect page count, dimensions, encryption & metadata | Free |
| `pdf_merge` | Merge PDFs locally (`<=3` Free / Unlimited PRO) | Free + PRO |
| `pdf_split` | Extract ranges or split 1 PDF per page (`<=10p` Free / Unlimited PRO) | Free + PRO |
| `pdf_rotate` | Rotate all/selected pages 90, 180, or 270 degrees | Free |
| `pdf_strip_metadata` | Scrub Author, Creator, Producer & timestamps for privacy | Free |
| `pdf_compress` | Compact object streams or run Ghostscript DPI presets | Free |
| `pdf_text_to_pdf` | Generate paginated A4 PDF from text | Free |
| `pdf_watermark` | Stamp diagonal text watermarks & bottom-right page numbers | Free |
| `pdf_images_to_pdf` | Combine PNG/JPEG/WebP/TIFF images into PDF (`<=3` Free / Unlimited PRO) | Free + PRO |

### Image Tools (7) — HelpMyIMG (`sharp` / `libvips`)
| Tool | Purpose | Tier |
|---|---|---|
| `image_info` | Inspect dimensions, color space, alpha & EXIF/XMP/IPTC flags | Free |
| `image_compress_convert` | Convert/compress WebP, AVIF, JPEG, PNG, TIFF + strip EXIF/GPS | Free |
| `image_resize_crop` | Resize, extract crop region, rotate & grayscale | Free |
| `image_batch_process` | Batch optimize folder (`<=2` files Free / Unlimited PRO) | Free + PRO |
| `image_palette_stats` | Extract dominant hex/RGB color, entropy & channel stats | Free |
| `image_watermark` | Overlay SVG text badge or local logo PNG/WebP | Free |
| `image_responsive_srcset` | Generate WebP/AVIF `<img srcset>` bundle or favicon pack (`<=3` sizes Free) | Free + PRO |

### QR & Barcode Tools (4) — CreateMy-QR Engine
| Tool | Purpose | Tier |
|---|---|---|
| `qr_generate` | Custom QR code (`PNG <= scale 8` Free / `SVG` & HD PRO) | Free + PRO |
| `qr_structured_generate` | Guided `wifi`, `vcard`, `email`, or `geo` QR payloads (`PNG` Free / `SVG` PRO) | Free + PRO |
| `barcode_generate` | Code128, EAN-13, UPC-A, DataMatrix, PDF417, Aztec, ITF-14 (`PNG` Free / `SVG` PRO) | Free + PRO |
| `qr_batch_generate` | Generate multiple QR files (`<=3` Free / Unlimited PRO) | Free + PRO |

### Audio & Video Tools (8) — SolveMyMedia (Local FFmpeg / FFprobe)
| Tool | Purpose | Tier |
|---|---|---|
| `media_info` | Inspect codecs, duration, resolution & bitrate | Free |
| `media_compress_video` | Auto GPU (`NVENC` / `Intel QSV` / `AMD AMF` / `VideoToolbox`) + `H.264/HEVC` CPU fallback (`<=1080p` Free / 4K `>1920px` PRO) | Free + PRO |
| `media_trim_extract_audio` | Lossless clip trim or extract MP3/M4A/WAV/OGG | Free |
| `media_to_gif` | Two-pass Lanczos `palettegen` animated GIF | Free |
| `media_silence_detect` | Return structured silence timestamps (`startSec`, `endSec`, `durationSec`) | Free |
| `media_extract_frames` | Extract single frame or storyboard frames (`<=3` Free / Unlimited PRO) | Free + PRO |
| `media_audio_normalize` | EBU R128 broadcast loudness normalization (`-16 LUFS`) | Free |
| `media_concat` | Concatenate multiple audio/video clips (`<=2` Free / Unlimited PRO) | Free + PRO |

### Suite & Built-in MCP Workflows
- **Suite Tools:** `thismyown_status`, `login_thismyown` (1-click browser login via any of the 4 sites), `activate_pro_license`
- **MCP Prompts:** `privacy_sanitize_files`, `web_asset_optimize`, `podcast_clean_clip`
- **MCP Resource:** `thismyown://guide`

---

## Frequently Asked Questions (FAQ)

**Do my files ever leave my computer?**  
No. All 30 tools operate strictly on your local filesystem using `pdf-lib`, `sharp` (`libvips`), `bwip-js`, and local `ffmpeg`/`ffprobe` binaries.

**Do I need to install FFmpeg first?**  
Only for the 8 `media_*` audio/video tools. All **22 PDF, Image, QR, Barcode, and Suite tools** work immediately out of the box with zero external system dependencies. If FFmpeg is not installed yet (`winget install Gyan.FFmpeg` / `brew install ffmpeg`), you can also use the browser WASM app at [solvemymedia.com](https://solvemymedia.com).

**How do I lock the server to one safe project directory?**  
Set `THISMYOWN_WORKSPACE=/absolute/path/to/folder` in the MCP `env` configuration. Any read or write outside that directory is blocked.

**Are there machine-readable docs for AI agents?**  
Yes — see [`llms.txt`](./llms.txt), [`llms-full.txt`](./llms-full.txt), [`server.json`](./server.json), and [`glama.json`](./glama.json).

---

## Directory & Inspector Listings

[![Glama MCP Server](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp/badges/card.svg)](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp)

- **Official MCP Registry:** `io.github.codesbykhairannoor/thismyown-mcp`
- **Glama MCP Directory:** Browse `thismyown-mcp` tools, check quality scores, and test online using [MCP Inspector](https://glama.ai/mcp/inspector) at [glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp).

## License

MIT © [ThisMyOwn Privacy Suite](https://handlemyfile.com)
