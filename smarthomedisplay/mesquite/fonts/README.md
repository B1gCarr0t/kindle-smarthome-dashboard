# 字体说明

`NotoSansSC-Regular.otf`（7.95 MB）不随仓库分发——**8MB 的二进制走 git push 在这个网络下反复被 GitHub 断流（HTTP 408）**，所以单独放。

## 怎么拿到

三选一：

```sh
# 1. 直接下（推荐）
sh get-font.sh

# 2. 手动下
curl -L -o NotoSansSC-Regular.otf \
  https://cdn.jsdelivr.net/gh/googlefonts/noto-cjk@main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf

# 3. Release 附件（已上传，直接下）
#    https://github.com/B1gCarr0t/kindle-smarthome-dashboard/releases/download/v0.2.0-pw3/NotoSansSC-Regular.otf
```

下完放在本目录，即 `extensions/smarthomedisplay/mesquite/fonts/NotoSansSC-Regular.otf`。

## 不装会怎样

Kindle 的 Arial 没有中日韩字形，中文实体名会显示成方框。字体栈里有系统兜底
（`Noto Sans CJK SC` / `Heiti SC` / `STHeiti` / `Droid Sans Fallback`），
部分 Kindle 系统自带其中之一，能显示就说明兜底生效了——但这不能保证，联网同步过的
机器通常有内置中文字体，没同步过的干净机器不一定有。

## 想换别的字体

改 `mesquite/css/app.css` 里的 `@font-face` 的 `src`，字体名保持 `KindleCN` 就行。
注意必须是 2011 年 WebKit 能解析的 TTF/OTF/WOFF **第一代**格式，WOFF2 不支持。

## 体积与性能

1GHz 单核解析这个 CFF 字体，启动会多 1~2 秒，只在首次加载时发生，之后浏览器缓存。
32GB 存储不差这点空间。如果嫌慢，可以把字体子集化到只保留你用到的汉字
（`pyftsubset` 一条命令，需 Python 环境）。
