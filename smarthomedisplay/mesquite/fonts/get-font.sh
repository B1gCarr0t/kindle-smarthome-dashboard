#!/bin/sh
# 下载中文字体到 mesquite/fonts/
# 用法（在电脑上跑也可以，然后把文件拷进 Kindle）：
#   sh get-font.sh
# 也可直接在 Kindle 上跑（需已联网）。

HERE=$(cd "$(dirname "$0")" && pwd)
OUT="$HERE/NotoSansSC-Regular.otf"
URL="https://cdn.jsdelivr.net/gh/googlefonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf"

echo "下载到 $OUT ..."
if command -v curl >/dev/null 2>&1; then
    curl -L --fail -o "$OUT" "$URL"
elif command -v wget >/dev/null 2>&1; then
    wget -O "$OUT" "$URL"
else
    echo "没有 curl 也没有 wget，请手动下载："
    echo "  $URL"
    exit 1
fi

if [ -s "$OUT" ]; then
    echo "完成：$(wc -c < "$OUT") 字节"
else
    echo "下载失败"
    exit 1
fi
