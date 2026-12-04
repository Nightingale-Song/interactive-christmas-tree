"""修正 themes.ts 里的模板字符串，把错误的 \\photos 改成 ${BASE}photos"""
from pathlib import Path

p = Path(r"F:\interactive-christmas-tree\src\config\themes.ts")
text = p.read_text(encoding="utf-8")

fixed = 0
for i in range(1, 9):
    bad = "`\\photos/photo-" + str(i) + ".jpg`"
    good = "`${BASE}photos/photo-" + str(i) + ".jpg`"
    if bad in text:
        text = text.replace(bad, good)
        fixed += 1

p.write_text(text, encoding="utf-8")
print(f"修正 {fixed} 处")
print("--- 当前 imageUrl 行 ---")
for line in text.splitlines():
    if "imageUrl" in line:
        print(line.strip())
