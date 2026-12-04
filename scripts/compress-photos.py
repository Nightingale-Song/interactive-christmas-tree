"""
把桌面「相册」的 8 张照片压缩成适合网页的大小，输出到 public/photos/。
- 长边限制 1280px，JPEG 质量 82
- 统一转为 .jpg，去除 EXIF（含 GPS 等隐私信息）
"""
import os
from pathlib import Path
from PIL import Image, ImageOps

SRC = Path(r"C:\Users\18011\Desktop\相册")
DST = Path(r"F:\interactive-christmas-tree\public\photos")
DST.mkdir(parents=True, exist_ok=True)

MAX_SIDE = 1280
QUALITY = 82

total_before = 0
total_after = 0

for i in range(1, 9):
    src = SRC / f"{i}.jpg"
    if not src.exists():
        print(f"缺少 {src}")
        continue
    total_before += src.stat().st_size
    img = Image.open(src)
    # 按 EXIF 方向校正，避免手机竖拍照片横着显示
    img = ImageOps.exif_transpose(img)
    if img.mode != "RGB":
        img = img.convert("RGB")

    w, h = img.size
    scale = min(1.0, MAX_SIDE / max(w, h))
    if scale < 1.0:
        new_size = (max(1, round(w * scale)), max(1, round(h * scale)))
        img = img.resize(new_size, Image.LANCZOS)

    out = DST / f"photo-{i}.jpg"
    # 不传 exif 参数 => 不写入任何 EXIF，隐私信息随之丢弃
    img.save(out, "JPEG", quality=QUALITY, optimize=True, progressive=True)
    after = out.stat().st_size
    total_after += after
    print(f"{i}.jpg  {w}x{h} -> {img.size[0]}x{img.size[1]}  "
          f"{src.stat().st_size/1024:7.0f}KB -> {after/1024:6.0f}KB")

print(f"\n合计: {total_before/1024/1024:.1f}MB -> {total_after/1024/1024:.2f}MB")
print(f"输出目录: {DST}")
