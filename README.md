# Kindle 床头面板（Paperwhite 3 适配版）

把闲置的 Kindle Paperwhite 3 变成床头触控面板：看时间天气、开关灯和风扇、调空调温度和加湿器湿度。

Fork 自 [1RandomDev/kindle-smarthome-dashboard](https://github.com/1RandomDev/kindle-smarthome-dashboard)（原版只支持 Paperwhite 2，作者明确说过这是个半成品）。这个 fork 做了三件原版没做的事，让它能真的当日常工具用。

## 相比原版改了什么

### 1. 适配 Paperwhite 3

| 项目 | 原版（PW2） | 本 fork（PW3） |
|---|---|---|
| 画布 | 1024×758 | **1448×1072** 横屏 |
| 前光 | 写 `max77696` sysfs 节点 | **`lipc-set-prop com.lab126.powerd flIntensity`** |
| 方向 | `supportedOrientation 'U'` | `'L'` |

PW3 上根本没有 `max77696-bl` 那个 sysfs 路径（前光芯片不同），原版代码在那里是静默失败——点屏幕左侧调亮度什么都不会发生。

### 2. 中文字体内置

Kindle 的 Arial 不含中日韩字形，HA 里中文实体名在屏上会变成一排方框。

本 fork 把 **Noto Sans SC Regular** 打包进 `mesquite/fonts/`，用 `@font-face` 加载，字体栈还兜底了 Kindle 系统自带的 CJK 字体：

```css
font-family: 'KindleCN', 'Noto Sans CJK SC', 'Heiti SC', 'STHeiti', 'Droid Sans Fallback', Arial, sans-serif;
```

代价是字体 8 MB（OTF 未做子集化）。32GB 存储无所谓，但 1GHz 单核解析这个 CFF 字体启动会慢 1~2 秒，只在启动时一次性发生。

字体**不随仓库分发**（8MB 二进制在这个网络下推 git 会被 GitHub 断流），装完代码后跑一次：

```sh
cd smarthomedisplay/mesquite/fonts && sh get-font.sh
```

详见 [`smarthomedisplay/mesquite/fonts/README.md`](smarthomedisplay/mesquite/fonts/README.md)。不装也能用，会回落到 Kindle 系统自带的 CJK 字体——但干净机器上不保证有。

### 3. 配置化重写 + 床头交互

原版把实体 ID 硬编码在 HTML 和 JS 里，换一个设备要改一堆地方。这个 fork：

- **所有实体抽到 `js/config.js`**，改一行就能换设备
- **布局按床头场景重排**：左上超大时间、右上天气；中部左右两栏各放一个房间的加湿器和空调；底部四个大开关
- **触控目标全部 ≥ 130px**，戴眼镜摸黑也能按中
- **乐观更新**：点下去立刻反白，不等 HA 回包；4 秒内没收到状态就回滚
- **残影清除**：每 15 分钟整屏闪黑一次（墨水屏长时间静止会积残影）
- **心跳**：15 秒发一次 ping，代理端 21 秒收不到会断

## 架构

Kindle 自带 WebKit 是 2011 年的，只支持老版本 WebSocket 协议，直连不上现代 HA。所以必须走代理：

```
Kindle (WAF)  --ws-->  websocket-proxy (Node)  --ws-->  Home Assistant
```

前端只用到三个消息类型，协议极简：

| 方向 | 消息 |
|---|---|
| 客户端 → 代理 | `{type:'init', subscribeEntities:[...], subscribeEvents:[]}` |
| 客户端 → 代理 | `{type:'call_service', domain, service, entityId, data}` |
| 代理 → 客户端 | `{type:'state_change', states:{...}, firstUpdate:bool}` |

## 部署

### 服务器端

```bash
cd websocket-proxy
cp config.sample.json config.json   # 填 HA 地址、长期令牌、给 Kindle 用的 accessToken
docker compose up -d                # 或直接 node main.js
```

**镜像必须是 `node:22-alpine` 或更新**。原项目的 HA 模块用了全局 `WebSocket` 对象，Node 20 里没有，会报 `WebSocket is not defined` 然后一直连不上 HA。

端口在 `config.json` 的 `kindle-display.port` 里改，compose 的 `ports` 要跟着改（两边写同一个端口号，别写 `19001:4365` 那种映射，容易搞混）。

HA 长期令牌：头像 → 安全 → 长期访问令牌 → 创建。

### Kindle 端

1. `smarthomedisplay/` 整个拷进 Kindle 的 `extensions/`
2. 改 `mesquite/js/config.js`：`wsUrl`（含 accessToken）、`rooms`、`toggles`
3. KUAL → **Launch SmartHome Display**

退出：按一下电源键（run.sh 会杀应用并恢复系统 UI）。屏幕会先显示 "Please wait while Kindle UI is starting"，十几秒。

## config.js 字段

```js
rooms: [{
  title: '主卧',
  temp: 'sensor.bedroom_temperature',        // 室温
  humidity: 'sensor.bedroom_humidity',       // 湿度
  humidifier: 'humidifier.bedroom',          // 加湿器，目标值取属性 humidity
  water: 'sensor.bedroom_humidifier_water',  // 剩余水量，没有填 ''
  climate: 'climate.bedroom_ac'              // 空调
}]
```

调温调湿走的是 `humidifier.set_humidity` / `climate.set_temperature`，开关统一用 `homeassistant.toggle`——所以 `toggles` 里放 `light`、`fan`、`switch` 都行。

## 已知限制

- **中文实体名依赖打包字体**。如果你把字体删了，且 Kindle 系统也没装 CJK 字体，中文会变方框。
- **只画了两栏**。三栏以上要改 CSS 里的 `.room` 宽度和 `config.js` 的 room 数量（当前左右各 788 / 660 px）。
- **图表删了**。原版的 `chart.min.js` 在 16 级灰度上基本糊成一团，床头场景也不需要折线图。文件还在，但没引用。
- **没在真机上跑过**。这个 fork 是按 PW3 的屏幕参数和 LIPC 接口写的，第一次上机请留意前光是否生效、中文是否正常。
- 旧前端留在 `mesquite/_legacy/` 里，需要回滚可以直接换回来。

## 许可与致谢

原项目 GPL-3.0，本 fork 沿用。
原作者 [1RandomDev](https://github.com/1RandomDev)，以及把这个思路移植到 PW3 的 XDA 作者。
