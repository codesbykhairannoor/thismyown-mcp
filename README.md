# ThisMyOwn Privacy Suite MCP (`thismyown-mcp`)

[![CI](https://github.com/codesbykhairannoor/thismyown-mcp/actions/workflows/ci-publish.yml/badge.svg?branch=main)](https://github.com/codesbykhairannoor/thismyown-mcp/actions/workflows/ci-publish.yml)
[![npm version](https://img.shields.io/npm/v/thismyown-mcp?color=0ea5e9)](https://www.npmjs.com/package/thismyown-mcp)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](./LICENSE)
[![MCP Compatible](https://img.shields.io/badge/MCP-48%20Tools%20%7C%20Prompts%20%7C%20Resources-6366f1)](https://modelcontextprotocol.io)

> **TL;DR (For Humans & AI Agents):** `thismyown-mcp` is an all-in-one, **100% local-first, zero-upload Model Context Protocol (MCP) server** with **48 tools, 3 workflow prompts, and 1 resource guide**. It gives Claude Desktop, Cursor, Windsurf, VS Code Copilot, Antigravity, and Codex CLI full local superpowers across **PDFs (including text extraction & redaction), Sharp WebP/AVIF/blur/srcset images, QR generation + scanning + industrial barcodes, and GPU-accelerated FFmpeg video/audio engineering** — plus **1-click browser login** across all 4 ThisMyOwn websites.

Built on the engines behind the **ThisMyOwn Privacy Suite**:
- **[HandleMyFile](https://handlemyfile.com)** — 16 local PDF tools: extract text & links (`unpdf`), redact, crop margins, resize A4/Letter/Legal, remove/reorder/reverse pages, merge, split, rotate, strip/edit metadata, watermark + page numbers, compress, images-to-PDF, text-to-PDF
- **[HelpMyIMG](https://helpmyimg.com)** — 10 native `libvips` (`sharp`) image tools: blur/censor regions, fill transparent backgrounds, inspect EXIF/XMP/AI/C2PA markers, WebP/AVIF/JPEG/PNG/TIFF conversion, resize/crop, watermarks, dominant palettes, responsive `<img srcset>` & favicon packs
- **[CreateMy-QR](https://createmy-qr.com)** — 5 QR/Barcode tools: scan & decode QR codes from local images (`jsqr`), generate custom PNG/SVG QR codes, structured Wi-Fi/vCard/Email/Geo QR builders, 12 retail/industrial barcode symbologies (`bwip-js`), and batch export
- **[SolveMyMedia](https://solvemymedia.com)** — 14 hardened FFmpeg/FFprobe tools (`-protocol_whitelist file,pipe` + Auto GPU `NVENC`/`QSV`/`AMF`/`VideoToolbox`): compress, crop (`9:16` / `1:1` / `4:5`), speed control, mute, watermark overlay, strip/edit metadata, format convert, silence detect, EBU R128 loudness normalize (`-16 LUFS`), frame extraction, concat, animated GIFs

---

## Why AI Agents & Developers Pick `thismyown-mcp`

| Capability | `thismyown-mcp` (`v1.4.4`) | Typical Single-Purpose or Cloud MCP |
|---|---|---|
| **Scope in 1 `npx` Server** | **48 tools** (PDF + Image + QR/Barcode + Audio/Video) | Separate servers for each media type |
| **Data Egress** | **0 bytes uploaded** (runs on local CPU/GPU) | Files sent to third-party APIs |
| **PDF Intelligence** | Text/link extraction (`unpdf`), permanent redact, crop, resize, merge | Often merge/split only |
| **Image Forensics & Web** | C2PA/AI/EXIF detector, region blur, WebP/AVIF `<picture>` srcset | Basic resize/convert only |
| **Video Hardware & Safety** | Auto GPU (`NVENC`/`QSV`/`AMF`/`VideoToolbox`) + `-protocol_whitelist file,pipe` | CPU-only or unhardened CLI flags |
| **Instant Account Sync** | 1-click browser login across 4 sites (`login_thismyown`) or Polar `TMO-...` key | Manual multi-service API keys |

---

## Quick Start (Zero Repo Clone)

### Claude Desktop / Cursor / Windsurf / Antigravity

Add to `claude_desktop_config.json`, `.cursor/mcp.json`, or your MCP client config:

```json
{
  "mcpServers": {
    "thismyown": {
      "command": "npx",
      "args": ["-y", "thismyown-mcp"]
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

### 1-Click Browser Login or PRO Key (`TMO-...`)

All single-file core tools are **Free** with zero account needed.  
Sync your Free or **ThisMyOwn PRO** account seamlessly via **1-click browser login** on any of the 4 Privacy Suite sites:

```bash
npx -y thismyown-mcp login
# Or choose your preferred suite portal:
npx -y thismyown-mcp login --site helpmyimg
npx -y thismyown-mcp login --site solvemymedia
npx -y thismyown-mcp login --site createmy-qr
```

Or ask your AI assistant directly: *"Login to my ThisMyOwn account (`login_thismyown`)"*.  
Prefer a Polar.sh license key directly? `npx -y thismyown-mcp activate TMO-YOUR-LICENSE-KEY` ([handlemyfile.com/pricing](https://handlemyfile.com/pricing) / [createmy-qr.com/pricing](https://createmy-qr.com/pricing)).

---

## Complete Tool Reference (48 Tools)

### PDF Tools (16) — HandleMyFile Engine (`pdf-lib` + `unpdf`)
| Tool | Purpose | Tier |
|---|---|---|
| `pdf_info` | Inspect page count, dimensions, encryption & metadata | Free |
| `pdf_extract_text` | Extract selectable text & links page-by-page (`<=10p` Free / Unlimited PRO) | Free + PRO |
| `pdf_merge` | Merge PDFs locally (`<=3` Free / Unlimited PRO) | Free + PRO |
| `pdf_split` | Extract ranges or split 1 PDF per page (`<=10p` Free / Unlimited PRO) | Free + PRO |
| `pdf_remove_pages` | Delete specific 1-based pages/ranges cleanly | Free |
| `pdf_organize_reverse` | Reorder pages by custom list or reverse document order | Free |
| `pdf_rotate` | Rotate all/selected pages 90, 180, or 270 degrees | Free |
| `pdf_crop` | Trim left/right/top/bottom page margins in points | Free |
| `pdf_resize_pages` | Resize pages cleanly onto A4, Letter, or Legal | Free |
| `pdf_redact` | Draw opaque visual blackout rectangles over coordinates (use `handlemyfile.com/redact-pdf` for rasterized PII removal) | Free |
| `pdf_watermark` | Stamp diagonal text watermarks & bottom-right page numbers | Free |
| `pdf_strip_metadata` | Scrub Author, Creator, Producer & timestamps for privacy | Free |
| `pdf_edit_metadata` | Set/update Title, Author, Subject, Keywords, Creator, Producer | Free |
| `pdf_compress` | Compact object streams or run Ghostscript DPI presets | Free |
| `pdf_images_to_pdf` | Combine PNG/JPEG/WebP/TIFF images into PDF (`<=3` Free / Unlimited PRO) | Free + PRO |
| `pdf_text_to_pdf` | Generate paginated A4 PDF from text | Free |

### Image Tools (10) — HelpMyIMG (`sharp` / `libvips`)
| Tool | Purpose | Tier |
|---|---|---|
| `image_info` | Inspect dimensions, color space, alpha & EXIF/XMP/IPTC flags | Free |
| `image_inspect_metadata` | Deep-inspect EXIF/XMP bytes & detect AI/editor markers (C2PA, Midjourney, Photoshop) | Free |
| `image_compress_convert` | Convert/compress WebP, AVIF, JPEG, PNG, TIFF + strip EXIF/GPS | Free |
| `image_resize_crop` | Resize, extract crop region, rotate & grayscale | Free |
| `image_blur_region` | Gaussian-blur sensitive rectangular areas (faces, emails, plates) | Free |
| `image_fill_background` | Flatten transparent PNG/WebP alpha to solid hex background | Free |
| `image_palette_stats` | Extract dominant hex/RGB color, entropy & channel stats | Free |
| `image_watermark` | Overlay SVG text badge or local logo PNG/WebP | Free |
| `image_responsive_srcset` | Generate WebP/AVIF `<img srcset>` bundle or favicon pack (`<=3` sizes Free) | Free + PRO |
| `image_batch_process` | Batch optimize folder (`<=2` files Free / Unlimited PRO) | Free + PRO |

### QR & Barcode Tools (5) — CreateMy-QR (`bwip-js` + `jsqr`)
| Tool | Purpose | Tier |
|---|---|---|
| `qr_scan_decode` | Decode QR codes from any local PNG/JPEG/WebP screenshot or image | Free |
| `qr_generate` | Custom QR code (`PNG <= scale 8` Free / `SVG` & HD PRO) | Free + PRO |
| `qr_structured_generate` | Guided `wifi`, `vcard`, `email`, or `geo` QR payloads (`PNG` Free / `SVG` PRO) | Free + PRO |
| `barcode_generate` | Code128, EAN-13, UPC-A, DataMatrix, PDF417, Aztec, ITF-14 (`PNG` Free / `SVG` PRO) | Free + PRO |
| `qr_batch_generate` | Generate multiple QR files (`<=3` Free / Unlimited PRO) | Free + PRO |

### Audio & Video Tools (14) — SolveMyMedia (Local FFmpeg + Auto GPU)
| Tool | Purpose | Tier |
|---|---|---|
| `media_info` | Inspect codecs, duration, resolution & bitrate | Free |
| `media_compress_video` | Auto GPU (`NVENC` / `QSV` / `AMF` / `VideoToolbox` / `MF`) + `H.264/HEVC` CPU fallback (`<=1080p` Free / 4K PRO) | Free + PRO |
| `media_convert_format` | Convert MP4, WebM, MKV, MOV, MP3, WAV, M4A, OGG, FLAC | Free |
| `media_crop_video` | Center-crop presets (`9:16`, `1:1`, `4:5`, `16:9`) or custom rect | Free |
| `media_video_speed` | Adjust video/audio speed `0.25x`–`4.0x` cleanly | Free |
| `media_mute_video` | Losslessly remove all audio streams (`-an -c:v copy`) | Free |
| `media_watermark_video` | Stamp local PNG/WebP logo overlay onto video | Free |
| `media_strip_edit_metadata` | Strip hidden tags (`-map_metadata -1`) or edit title/artist/album | Free |
| `media_trim_extract_audio` | Lossless clip trim or extract MP3/M4A/WAV/OGG | Free |
| `media_to_gif` | Two-pass Lanczos `palettegen` animated GIF | Free |
| `media_silence_detect` | Return structured silence timestamps (`startSec`, `endSec`, `durationSec`) | Free |
| `media_extract_frames` | Extract single frame or storyboard frames (`<=3` Free / Unlimited PRO) | Free + PRO |
| `media_audio_normalize` | EBU R128 broadcast loudness normalization (`-16 LUFS`) | Free |
| `media_concat` | Concatenate multiple audio/video clips (`<=2` Free / Unlimited PRO) | Free + PRO |

### Suite, Auth & Workflows (3 Tools + 3 Prompts + 1 Resource)
- **Suite Tools:** `thismyown_status`, `login_thismyown`, `activate_pro_license`
- **MCP Prompts:** `privacy_sanitize_files`, `web_asset_optimize`, `podcast_clean_clip`
- **MCP Resource:** `thismyown://guide`

### Example AI Agent Prompts (Copy & Paste)
- **PDF Privacy & Extraction:** *"Extract text from `contract.pdf`, redact coordinates `[72, 680, 220, 20]` on page 1, and strip hidden Author/Producer metadata locally."*
- **Image Forensics & Web Optimization:** *"Inspect `hero.png` for EXIF/C2PA AI markers, blur the email badge at `[120, 40, 260, 44]`, and generate responsive AVIF `<img srcset>` variants."*
- **QR Decode & Branded Generation:** *"Decode the QR inside `screenshot.png`, then generate a dark-navy vector SVG Wi-Fi QR and a Code128 shipping barcode."*
- **Social Video & Podcast Mastering:** *"Crop `demo.mp4` to `9:16`, mute original audio, normalize background narration to `-16 LUFS`, and compress using GPU acceleration."*

---

## Security & Hardening
- **Strict Local FFmpeg Whitelist:** All FFmpeg inputs pass `-protocol_whitelist file,pipe` (prevents SSRF / external URL fetches).
- **Zero Shell Interpolation:** All subprocesses run via `execFile` argument arrays (`shell: false`).
- **Optional Workspace Lock:** Set `THISMYOWN_WORKSPACE=/path/to/folder` to confine all file reads/writes strictly within one directory.

---

## Directory & Inspector Listings

[![Glama MCP Server](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp/badges/card.svg)](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp)

- **Official MCP Registry:** `io.github.codesbykhairannoor/thismyown-mcp`
- **Glama MCP Directory:** Browse `thismyown-mcp` tools, check quality scores, and test online using [MCP Inspector](https://glama.ai/mcp/inspector) at [glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp](https://glama.ai/mcp/servers/codesbykhairannoor/thismyown-mcp).

## License

MIT © [ThisMyOwn Privacy Suite](https://handlemyfile.com)
