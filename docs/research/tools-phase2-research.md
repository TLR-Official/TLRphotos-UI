# 二期小工具：数据、算法与合规边界调研（B 镜头视场 / C 曝光速算 / E 代码速查 / H 上传前自检）

- **调查日期**：2026-12-27（Asia/Shanghai）
- **关联**：GitHub issue [#20](https://github.com/TLR-Official/TLRphotos-UI/issues/20)（wayfinder research，属于 map #17）
- **参考仓库**：`I:\TLRphotos-UI-main`（只读，main @ `2a20641`，V4.18.0-beta，小工具箱一期已上线 A/F/D/G）
- **落盘分支**：`research/tools-phase2`（worktree `I:\tlr-tools-research2`）
- **方法**：优先读取一手来源（官方规格/标准说明、上游仓库 README 与 LICENSE、npm registry 与包内文件、实际 HTTP 响应、项目代码/PDF 原文）；标「实测」均为 2026-12-27 在本机的结果。外部页面来自 Wikipedia 的正文通过 Wikimedia REST API 读取（页面版本日期随条目列出）；维基百科内容为 CC BY-SA 4.0，本文只做摘要与短引用。本文是工程可用性调研，**不构成法律意见**；许可证结论以落地前法务/权利人复核为准。

## 结论速览

| 项 | 一句话结论 | 初判 |
|---|---|---|
| B 镜头视场 | 全部是确定性几何：裁切系数 = 43.27 ÷ 传感器对角线，等效焦距 = 焦距 × 裁切系数，视角 = 2·arctan(传感器边长 ÷ (2·焦距))，填满画面距离 D = 物体尺寸 × 焦距 ÷ 对应传感器边长；公开规格足够自建约 10–15 条常见画幅预设（约 2–4 KB 源码），无需外部库。 | **推荐自写纯函数** |
| C 曝光速算 | EV = log2(N²/t) 为相机设置口径（EV 0 = f/1、1 s），场景 EV100 与 ISO 换算为 EV_S = EV100 + log2(S/100)；Sunny 16、倒数规则、冻结运动公式与 ND 换算都可由少量公式完成，无外部数据集依赖；EV 对照表与 ND 档位表是可选的小静态表。 | **推荐自写纯函数** |
| E 代码速查 | 机场继续用 Public Domain 的 OurAirports；航司可用 **OpenTravelData（CC BY 4.0，2026-12 仍更新，1,738 行，活跃 IATA 924 行/902 个唯一码）** 或 Wikidata（CC0，2,908 个 IATA 航空条目）；机型 ICAO Doc 8643 只有 ICAO 官方付费出版物与「代码 MIT 但数据权利存疑」的镜像，**只用明确许可数据时无法安全做全量机型速查**。 | **机场+航司可做；机型全量暂缓** |
| H 上传前自检 | 浏览器能读 `File.name/size/type` 与解码后的自然宽高；`File.type` 只按扩展名/系统映射猜测、不读字节流，项目上传校验目前也只信 MIME 字符串；HEIC 在 Chrome/Edge/Firefox 等不能解码，只能走 exifr 的 EXIF 尺寸标签或自读 HEIF `ispe` 盒；EXIF Orientation 在现代浏览器默认自动应用，复用已有 exifr 只读标签、不要重复旋转。 | **可做「提示/警告」型自检，不宜作为硬性审核** |
| 图片尺寸/比例要求 | 现行《网站传图规范》与代码里**没有最小分辨率、像素上下限、长宽比或横竖图限制**；只有 50MB 文件大小与定性质量/构图要求。 | H 的尺寸/比例判定只能是建议项，不能宣称违反既有规则 |
| 现成 JS 库 | 未发现适合 B/C 的轻量专用库；`exposure-utility`（MIT）仅做曝光三角档位换算且停在 2018 年；`@photivra/engine`（Apache-2.0）是 22 MB dist 的全能相机科学引擎，远超需求。 | **自写纯函数 + 复用已有 exifr** |

---

## 1. B 镜头视场 / 拍摄距离换算

### 1.1 项目现状

- 一期 `src/features/tools/` 只有 `GoldenHourTool`、`ExifTool`、`RegLookupTool`、`TimeConverterTool` 及各自纯函数与测试；`package.json` 依赖里与图像/光学相关的只有 `exifr ^7.1.3` 与 `suncalc ^2.1.4`，**没有现成的视场/传感器依赖**（[package.json](../../package.json)）。
- 一期调研已把「镜头视场/距离、曝光速算」列为纯公式、适合离线纯前端的候选（一期笔记 `I:\tlr-tools-research\docs\research\tools-data-sources.md` 第 5.3、8 节；该文件在另一个只读 worktree，仅作背景引用）。

### 1.2 传感器尺寸标准表与裁切系数

**公式与基准**

- 35mm 全画幅标称 36 × 24 mm，对角线 √(36² + 24²) = **43.2666 mm ≈ 43.27 mm**；CIPA DCG-001 的 35mm 等效焦距定义使用 **43.27 mm** 作为 35mm 像场对角线（[Wikipedia: 35 mm equivalent focal length](https://en.wikipedia.org/wiki/35_mm_equivalent_focal_length)，2024-02-16 版本，CC BY-SA 4.0；该条目注明 CIPA DCG-001 口径）。
- 裁切系数（以对角线计）：`CF = diag_35mm / diag_sensor = 43.27 / √(w² + h²)`；等效焦距 `EFL = f × CF`（[Wikipedia: Crop factor](https://en.wikipedia.org/wiki/Crop_factor)，2026-12-13 版本；[35 mm equivalent focal length](https://en.wikipedia.org/wiki/35_mm_equivalent_focal_length)）。
- 相机/镜头标注的焦距是实际焦距；小传感器上只截取像场中央，所以同一支镜头在更小传感器上视角更窄，等效焦距变大（同上两页）。

**可用预设表（数值来源与重算口径见下）**

| 预设（建议 id） | 宽 × 高 (mm) | 对角线 (mm) | 裁切系数（43.27/diag） | 依据 / 备注 |
|---|---:|---:|---:|---|
| 35mm 全画幅 `ff` | 36.00 × 24.00 | 43.27 | 1.00 | 标称尺寸；Wikipedia 表列 35.8–36 × 23.9–24、对角 43.1–43.3、CF 1.0；CIPA 用 43.27 |
| Canon APS-C `apsc_canon` | 22.30 × 14.90 | 26.82 | 1.61 | [Wikipedia: Image sensor format](https://en.wikipedia.org/wiki/Image_sensor_format)（2026-11-23 版本）Canon EF-S/APS-C 行；标称 1.6× 档 |
| APS-C 通用（Nikon DX / Sony E / Fujifilm X / Pentax 等）`apsc` | 23.50 × 15.60 | 28.21 | 1.53 | 示意值。Wikipedia 同表给 23.6–23.7 × 15.60、对角 28.2–28.4、CF 1.52–1.54；Fujifilm X-T5 官方规格为 **23.5 × 15.7 mm**（[Fujifilm X-T5 Specifications](https://app.fujifilm-dsc.com/en/manual/x-t5/technical_notes/spec/index.html)），diag 28.26、CF 1.53 |
| Fujifilm X-T5（仅核对示例） | 23.50 × 15.70 | 28.26 | 1.53 | 厂商官方规格；说明 APS-C 不是单一精确尺寸 |
| Micro Four Thirds `m43` | 17.30 × 13.00 | 21.64 | 2.00 | Wikipedia 表列 17.30 × 13.00、对角 21.60、CF 2.00；Four Thirds 官方 FAQ 称 4/3 型传感器对角线约为 35mm 的一半、焦距约 ×2（[FAQs（Micro Four Thirds）](https://www.four-thirds.org/en/faq/)） |
| 1 英寸 `one_inch` | 13.20 × 8.80 | 15.86 | 2.73 | Wikipedia 表 13.20 × 8.80、对角 15.86、CF 2.72（表内舍入差 ±0.01）；Nikon CX / Sony RX100 / RX10 / ZV-1 等 |
| 中画幅 44×33 `medium_format` | 43.80 × 32.90 | 54.78 | 0.79 | Wikipedia 表 Pentax 645D / Hasselblad X1D / GFX 50S 行（43.8 × 32.9，CF 0.79）；可选预设 |
| 手机 1/1.28" `phone_1128` | 10.07 × 7.56 | 12.59 | 3.44 | Wikipedia 表 OmniVision OVB0B；CF 3.44 |
| 手机 1/1.33" `phone_1133` | 9.60 × 7.20 | 12.00 | 3.61 | Wikipedia 表 Samsung Galaxy S20 Ultra（1/1.33"）；CF 3.61 |
| 手机 1/1.55" `phone_1155` | 8.29 × 6.22 | 10.37 | 4.17 | Wikipedia 表 OmniVision OV50E（1/1.55"）；按宽高重算 diag 10.36，表列 10.37 |
| 手机 1/2" `phone_2` | 6.40 × 4.80 | 8.00 | 5.41 | Wikipedia 表 1/2"（Fujifilm HS30EXR、Xiaomi Mi 9、OnePlus 7 等） |
| 手机/运动相机 1/2.3" `phone_23` | 6.17 × 4.55 | 7.66 | 5.64 | Wikipedia 表 1/2.3"（GoPro HERO3、DJI Phantom 3、Pixel 等） |
| 手机 1/2.5" `phone_25` | 5.76 × 4.29 | 7.18 | 6.02 | Wikipedia 表 1/2.5"（Nokia Lumia 1520、iPhone XS 等） |
| 手机前摄/旧机 1/3" `phone_3` | 4.80 × 3.60 | 6.00 | 7.21 | Wikipedia 表 1/3"（iPhone 5S/6、LG G3 等） |

> 说明：表中「对角线 / 裁切系数」由宽高按 43.27 mm 重算并四舍五入；Wikipedia 表自带的 CF 因舍入会出现 ±0.01 的差异（例如 1 英寸表列 2.72、重算 2.73），产品上应统一用重算值并在 UI 标注「约」。传感器格式并非所有厂都精确一致：APS-C 尤其明显（Canon 22.3×14.9，Fujifilm X-T5 23.5×15.7，Wikipedia 给其他厂 23.6–23.7×15.6）；手机宣传的「1 英寸」「1/1.28 英寸」是光学格式名，不保证等于实际对角线（[Wikipedia: Image sensor format](https://en.wikipedia.org/wiki/Image_sensor_format) 明确说明 inch 命名与实际尺寸不一致）。实际有效成像面积还会随防抖裁切、视频裁切、输出画幅、像素合并等变化，预设只能给近似值。
>
> B 的计算不依赖机场、代码或 EXIF 数据。

### 1.3 视角（FOV）

- 对无畸变（rectilinear）镜头、对焦在无穷远时，`α = 2 · arctan(d / (2f))`，其中 d 是传感器在所求方向上的尺寸（宽→水平视角、高→垂直视角、对角线→对角视角），f 为有效焦距（[Wikipedia: Angle of view (photography)](https://en.wikipedia.org/wiki/Angle_of_view_(photography))，2026-12-18 版本；[Wikipedia: Field of view](https://en.wikipedia.org/wiki/Field_of_view) 第 53 行同样给出 `FOV = 2 × arctan(s / 2f)`）。
- Wikipedia 给出的 50mm 全画幅校验值：水平 `2·atan(36/100) ≈ 39.6°`、垂直 `2·atan(24/100) ≈ 27.0°`、对角 `2·atan(43.3/100) ≈ 46.8°`（同页）。按本表公式实测重算：50mm 全画幅 = 39.6° / 27.0° / 46.8°；200mm 全画幅 = 10.3° / 6.9° / 12.3°；400mm Canon APS-C（22.3×14.9）= 3.2° / 2.1° / 3.8°。
- 边界：鱼眼/非 rectilinear 镜头不适用此式；微距等近距离下有效焦距 f = F·(1+m)（m 为放大率），视角会与「焦距 = 标称值」的近似不同；镜头呼吸也会使实际视角随对焦距离轻微变化（[Wikipedia: Angle of view (photography)](https://en.wikipedia.org/wiki/Angle_of_view_(photography))）。圆形鱼眼、裁切模式、变形镜头需单独说明，首版可只支持常规 rectilinear 镜头并注明。

### 1.4 「填满画面距离」公式

- 小孔/薄透镜相似三角形：距离 D 处、在传感器对应方向上占满画幅的物体尺寸 `S(D) = D · d_s / f`；等价地 `S(D) = 2 · D · tan(α/2)`，其中 d_s 是该方向传感器尺寸、α 是该方向视角、f 是焦距（由 [Angle of view (photography)](https://en.wikipedia.org/wiki/Angle_of_view_(photography)) 的 `α = 2·arctan(d/(2f))` 与 [Field of view](https://en.wikipedia.org/wiki/Field_of_view) 的视角/线性视场定义推导）。
- 反解「物体尺寸 H 恰好填满该方向」所需距离：`D_fill = H · f / d_s = H / (2 · tan(α/2))`。H 与 d_s 用同一长度单位（如米与毫米需换算：H[mm]·f[mm]/d_s[mm]）。
- 例：全画幅 400mm，水平 d_s = 36mm，则 1000 m 处水平可覆盖 `1000 × 36 / 400 = 90 m`，垂直（d_s = 24mm）覆盖 `60 m`，对角（43.27mm）覆盖约 `108 m`；36 m 宽的物体要填满水平画面，需 `D = 36 × 400 / 36 = 400 m`。
- 注意：只有物体长宽比与画幅比例一致时才会四边同时填满；否则以「需要完整容纳的那一边」对应的传感器边长计算。该式按直线传播、对焦无穷远近似，忽略镜头畸变、对焦呼吸、透视/超出画幅；UI 应写「估算，实际以取景器为准」。

### 1.5 开放许可的现成传感器表

- **EmberLightVFX/Camera-Sensor-Database**：[GitHub 仓库](https://github.com/EmberLightVFX/Camera-Sensor-Database)，MIT License（Copyright (c) 2024 Ember Light）；README 自述 “A collection of camera sensor information. Free to use anywhere.”。实测 `data/sensors.json` 为 351,994 B，含 **12 个厂商、187 台相机、849 个传感器模式条目**（ARRI 24、Blackmagic 19、Canon 27、DJI 16、Fujifilm 3、GoPro 15、Nikon 5、Panasonic 14、Panavision 4、RED 14、Sony 45、Vision Research 1）；结构是「Vendor → Camera → 拍摄模式 → mm/inches 宽高与对角」，偏电影机/具体机型，**不是**「全画幅/APS-C/M4/3」这类通用画幅预设表，直接引入对本工具偏重。
- **Wikipedia「Image sensor format」表**：内容协议为 CC BY-SA 4.0（页面通过 Wikimedia API 返回的 license 字段），可作事实核对来源；但整表复制进 MIT 项目会带入署名与相同方式共享义务，不宜整表照搬。传感器物理尺寸属于事实性规格，更稳妥的是按官方规格/Wikipedia 交叉核对后自建一个小预设表，并在文档注明来源。
- 结论：**没有比「自建 10–15 条常见画幅表」更轻、更贴合 B 的开放许可现成预设表**；EmberLight 可作为未来「按相机型号选传感器尺寸」的 MIT 扩展数据源。

### 1.6 自建表规模估算（实测）

- 取 14 条预设（含重复的 X-T5 规格）序列化为紧凑 JSON：**806 B raw / gzip -9 397 B**；写成带 `id/name/w/h` 字段的 TS 常量约 **852 B raw / gzip -9 398 B**。
- 加上中文名、备注、UI 分组、注释与较长的厂商说明，源码预计 **2–4 KB**、gzip 后 **< 1.5 KB**；加上 `sensors.ts` / `fov.ts` 纯函数与测试，整体仍是几 KB 级、零依赖，可随工具页按需分包。

---

## 2. C 曝光 / 快门速算

### 2.1 EV 的定义与 ISO 基准

来源：[Wikipedia: Exposure value](https://en.wikipedia.org/wiki/Exposure_value)（2026-05-04 版本，CC BY-SA 4.0）。

- **相机设置 EV**（与 ISO 无关，只描述光圈/快门组合）：`EV = log2(N² / t) = 2·log2(N) − log2(t)`，N 为 f 数（相对孔径），t 为曝光时间（秒）。**EV 0 = f/1.0、1 s**；同一场景亮度下，凡 `N²/t` 相同的组合 EV 相同（例如 f/8、1/125 s 与 f/5.6、1/250 s 曝光相同）。
- **场景亮度 EV100**：摄影曝光方程（ISO 2720:1974 形式）为 `N²/t = L·S/K`；在 ISO 100 下由测光得到的场景 EV 记为 EV100，EV100 = 15 对应 “sunny sixteen” 的典型晴天光量（Wikipedia 词条：EV = 15 时亮度约 4096 cd/m²、照度约 82,000 lux，取常见标定常数 K=12.5、C=250）。
- **不同 ISO 的换算**：`EV_S = EV100 + log2(S / 100)`。ISO 400 比 ISO 100 大 2 档，EV400 = EV100 + 2。**正确曝光条件**：相机设置 EV = 该 ISO 下的场景 EV_S。
- 反解：已知目标 EV（相机设置口径）与光圈 N，`t = N² / 2^EV`；已知目标 EV 与快门 t，`N = √(t · 2^EV)`。已知拍摄参数反推场景 EV100：`EV100 = log2(N²/t) − log2(S/100)`。
- 计算校验（本机按公式实算）：ISO 100、f/16、1/125 s → EV = 14.97 ≈ 15；ISO 400、f/16、1/400 s → EV设置 = 16.64，EV100 = 16.64 − log2(4) = 14.64；ISO 400、f/2.8、1/500 s → EV设置 = 11.94，EV100 = 9.94 ≈ 10。注意相机常见快门档位 1/125、1/250、1/500 相对精确 2 的幂有舍入（例如 1/125 ≈ 0.008 s 而非 1/128），按实际 t 计算即可，UI 可显示到 0.1 EV。

**常见 EV100 对照表（节选，来源：Wikipedia Exposure value 表 2，数据取自 ANSI PH2.7 曝光指南，均为约数）**

| 场景（原文分类） | EV100 |
|---|---:|
| 阳光下的浅色沙地或雪（阴影清晰） | 16 |
| 典型晴天 / 略薄雾阳光（阴影清晰） | 15 |
| 薄雾阳光（阴影柔和） | 14 |
| 多云但明亮（无阴影） | 13 |
| 阴天 / 晴天的开阔阴影处 | 12 |
| 日落前片刻 | 12–14 |
| 日落时 | 12 |
| 日落后片刻 | 9–11 |
| 夜间体育赛事 | 9 |
| 夜间明亮的街道 | 8 |
| 夜间街景与橱窗 | 7–8 |
| 夜间车流 | 5 |
| 泛光灯照亮的建筑/纪念碑 | 3–5 |
| 远处亮灯建筑 | 2 |

> Wikipedia 提示：表 2 是为 ISO 100 的四舍五入整数，用于一般参考；复杂夜景、强逆光、雪地/沙漠等测光偏差场景仍需曝光补偿或实测。表中室内灯光（办公室 7–8、家居 5–7 等）可按同一来源扩充，但与「航空/铁路/汽车户外摄影」关系较小。

### 2.2 Sunny 16 规则

来源：[Wikipedia: Sunny 16 rule](https://en.wikipedia.org/wiki/Sunny_16_rule)（2026-06-10 版本，CC BY-SA 4.0）。

- 基本规则：晴天直射阳光下，光圈设为 **f/16**，快门设为 **感光度的倒数**（1/ISO 秒）——ISO 100 用 1/100 或相机上最近的 1/125 s，ISO 200 用 1/250 s，ISO 400 用 1/500 s。
- 等价换算：保持 EV 不变，光圈开大一档则快门快一档（例如 1/250 s、f/11 与 1/125 s、f/16 等效）。
- 通用替代表（同页，引自摄影教材）：f/22 雪/沙地；f/16 晴天；f/11 轻微阴天；f/8 阴天；f/5.6 厚重阴天；f/4 开阔阴影/日落；逆光再加 1 档。
- 与 EV 的关系：EV100 = 15 即 “sunny 16” 光量（见上）；ISO 100、f/16、1/125 s 实算 14.97 EV，正好落在一档内。现代相机以 1/3 档显示，按 1/ISO 得到的是近似值，可提示「约 ±1/3 档」。

### 2.3 「冻结运动」的快门建议

**(a) 手持防抖的倒数规则（不是冻结被摄体）**

- 35mm 画幅经验：手持时最慢快门约取 **1/焦距（mm）** 秒（50mm → 约 1/60 s，200mm → 不低于约 1/200 s）（[Wikipedia: Shutter speed](https://en.wikipedia.org/wiki/Shutter_speed)，2026-12-25 版本）。
- 小传感器需乘以裁切系数：`t_handheld ≤ 1 / (f × CF)`（[Wikipedia: Crop factor](https://en.wikipedia.org/wiki/Crop_factor)；[Brisk: How to freeze subject movement](https://www.brisk.org.uk/photog/subblur.html) 结尾也明确写 1/(focal_length × crop factor)）。这只是避免相机抖动的经验，通常远慢于冻结快速被摄体所需快门。

**(b) 按目标速度冻结被摄体（可计算，不靠拍脑袋）**

来源：[Peter Facey, “How to freeze subject movement” (brisk.org.uk)](https://www.brisk.org.uk/photog/subblur.html)，2007 年首版、2013 修正。该文给出的推导与计算器口径如下（属个人经验模型，不是标准；核心是「允许的运动模糊量」需按用途选）：

- 设快门 = 1/N 秒、被摄体横向速度 V（m/s，垂直于光轴方向）、镜头焦距 F（mm）、相机到被摄体距离 D（mm）、全画幅传感器上允许的模糊圆 C（µm）。被摄体在传感器上的像移 = `(F/D) · V / N`；要求 ≤ C，得：
  - **`N ≥ F · V / (D · C)`**（同单位；F、D 用相同长度单位，V 与 C 对应），即 **`t = 1/N ≤ C · D / (F · V)`**。
  - 混用常用单位：`N ≥ 1000 · F[mm] · V[m/s] / (D[m] · C[µm])`。
  - 换成**角速度** ω（rad/s，被摄体在画面中的横向角速度，ω = V/D）：**`t ≤ C / (F · ω)`**（F 用 mm、C 用 mm，或 F mm、C µm 时 `t ≤ C[µm] / (1000 · F[mm] · ω)`）；度/秒先乘 π/180 换成 rad/s。
- C 的取值：Brisk 取 **C = 20 µm（全画幅）** 作为「正常观看可接受」的折中（他提到 33 µm 是普通视力弥散圆量级、11 µm 是 20/20 视力量级，而 100% 放大看半像素约 3–4 µm 会要求极高快门）；**小传感器要把 C 除以裁切系数**（等效为全画幅基准）。产品应让用户选「正常观看 / 严格放大」档，而不是把 20 µm 说成唯一标准。
- Brisk 原文算例：小孩挥手，V≈1.25 m/s、F=200mm、D≈10m、全画幅 C=20µm → N ≥ 1250 → 需 **1/1250 s**（他实际用 1/200 s，手部糊了）；赛马 V≈20 mph（约 8.94 m/s）、F=90mm、D≈8m → 计算器给约 **1/5029 s**（实际 1/800 s，马的画面不可接受地糊）。注意原文只说「横向穿过画面」的速度；迎面/背向运动时横向分量小，所需快门更慢。
- 航空/铁路示例（按同式代入，非外部数据）：全画幅 F=400mm、C=20µm，若目标在画面中的横向角速度为 0.05 rad/s（约 2.9°/s）→ `t ≤ 0.02/(400×0.05) = 0.001 s` → **1/1000 s**；角速度 0.2 rad/s → 约 **1/4000 s**。
- 补充：摇拍（panning）跟随被摄体可让主体相对静止而背景流动，是另一套玩法；螺旋桨/车轮刻意保留动感模糊时反而应选更慢快门，与「冻结」目标相反（[Wikipedia: Motion blur](https://en.wikipedia.org/wiki/Motion_blur)、[Wikipedia: Shutter speed](https://en.wikipedia.org/wiki/Shutter_speed) 对运动模糊与摇拍有说明）。
- 结论：C 工具若做「冻结运动」，应让用户输入焦距、裁切系数、距离、目标速度或角速度、可接受模糊量 C，实时算最快快门；**不要内置一张宣称权威的「汽车 1/xxx、火车 1/xxx」硬编码表**（没有找到标准机构发布的此类表；因距离、焦距、横向角度、像素密度都改变结果）。若要给快捷预设，只能标为「经验起点，按场景校准」。

### 2.4 ND 减光镜的曝光换算

来源：[Wikipedia: Neutral-density filter](https://en.wikipedia.org/wiki/Neutral-density_filter)（2026-10-29 版本，CC BY-SA 4.0）。

- 光学密度 d 与透过率：`T = I/I0 = 10^(−d)`；ND 倍数（factor）= `1/T = 10^d`；**减光档数（stops）`k = log2(factor) = d / log10(2) ≈ 3.3219 · d`**（指数/档位关系与曝光值定义一致：EV 增加 k 档即曝光时间乘 2^k，见 Exposure value）。
- 固定光圈/ISO 时加 ND 后：`t' = t × 2^k = t × 10^d = t × factor`；等价地，加 ND 后要保持原快门则光圈要开大 k 档（或提高 ISO k 档，但噪声/画质另计）。
- 常见标称（Wikipedia ND 表）：ND2/OD 0.3 → 1 档；ND4/0.6 → 2 档；ND8/0.9 → 3 档；ND16/1.2 → 4 档；ND32/1.5 → 5 档；ND64/1.8 → 6 档；ND128/2.1 → 7 档；ND256/2.4 → 8 档；ND512/2.7 → 9 档；**ND1024（常被商家写作 ND1000）/OD 3.0 → 10 档（约 9.97 档）**。厂商标法不同（Hoya/B+W 用 ND2x，Lee/Tiffen 用 0.3ND，Leica 用 1×/4×/8× 等，同页注）。
- 算例：ISO 100、f/16、1/125 s（Sunny 16）+ ND1024（ND 3.0）→ `1/125 × 1024 = 8.192 s`；若按名义 ND1000 算约 8 s（1024/1000 仅差 0.034 档）。ND 表的「档数」为近似整数，长曝光时应按实际 t 计算并考虑倒易律/传感器暗电流等（Wikipedia 同页提示堆叠 ND 会影响画质，未展开倒易律）。
- 实现上可让用户选「ND 倍数（2/4/8/…/1000/1024）」或直接输入 OD / 档数，统一换算为档数加到曝光时间上；不需要外部数据集。

### 2.5 是否需要引用外部数据？

- **不需要外部数据集或 API**：公式来自公开定义；可选的 EV100 场景对照表只是十几行常量，ND 档位可由 OD/倍数实时计算（也可内置 10 行常见 ND 表做展示）。把 EV 表做成 UI 快捷选择时，注明「ANSI PH2.7 指南约数，来源 Wikipedia Exposure value」并允许手输 EV。

---

## 3. E 机场 / 航司 / 机型代码速查

> 一期已测的 OpenFlights、npow、ColtJD45、OurAirports 数据继续保留在一期笔记 `I:\tlr-tools-research\docs\research\tools-data-sources.md` 第 2 节；本轮重点复查是否有更干净/更新的替代、Doc 8643 现状，以及「只用已许可数据能做到什么范围」。以下行数/字节除注明「一期」外均为 2026-12-27 实测。

### 3.1 机场：OurAirports（已有，Public Domain）

- [OurAirports Open data](https://ourairports.com/data/) 与 [davidmegginson/ourairports-data](https://github.com/davidmegginson/ourairports-data)：所有数据发布到 **Public Domain**，每夜更新，CSV 字段含 `iata_code`、`icao_code`、`ident`、名称、经纬度等（一期的实测与数据字典见其第 1.4、2.1 节）。
- 项目现有离线表 `src/shared/airportData.ts`：文件头注明 Public Domain，1,340 条元组 `[IATA, ICAO, 名称, 城市, 国家代码]`，93,411 B，其中 13 条仅 ICAO（一期实测）。E 的机场查询直接用/扩展现有表即可，**不需要换数据源**。

### 3.2 航司二字码（IATA）与三字码（ICAO）

| 数据源 | 许可 | 规模与覆盖（2026-12-27 实测 / 注明一期） | 新鲜度 | 体积 | 评价 |
|---|---|---|---|---|---|
| [OpenFlights `airlines.dat`](https://openflights.org/data.php#airline) | **ODbL 1.0 + DbCL 1.0**（OpenFlights 明示；并提示航司/飞机数据源自 Wikipedia，可能涉及 GFDL） | 一期：6,162 行；格式合法 2 位 IATA 1,517 条、3 位 ICAO 5,808 条；`active=Y` 1,255 | GitHub 最后提交 **2017-02-02T11:32:12Z**（本轮复核）；GitHub 副本自称 sporadically updated snapshot | **396,896 B**（本轮复核） | 覆盖大但陈旧；ODbL 有署名+衍生数据库同许可义务 |
| [npow/airline-codes](https://github.com/npow/airline-codes) | 代码 ISC；**数据仍 ODbL 1.0** | 一期：6,165 条，合法 2 位 1,522、3 位 5,811，active 1,221 | 仓库 pushed 2026-12-15（每周拉取上游+本地修补）；上游停更导致仍偏旧 | `airlines.dat` 322,088 B（一期） | 现成 npm 包，但许可是 ODbL 且不更新真实航司变动 |
| [OpenTravelData `optd_airlines.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airlines.csv) | **CC BY 4.0**（[README Licensing](https://github.com/opentraveldata/opentraveldata#licensing)：OPTD curated/generated 数据采用 CC-BY 4.0，需署名、附许可链接、注明修改；`data/` 目录第三方数据除外。仓库根目录没有 LICENSE 文件，仅有 README 声明） | 实测 **1,738 条**数据行；非空 2 位码 1,704 行（**1,155 个唯一 IATA**）；非空 3 位码 1,515 行（**1,396 个唯一 ICAO**）；两者都有 1,483 行。按 `validity_from/validity_to` 计算 **2026-12-27 有效**：IATA 924 行（**902 个唯一码**）、ICAO 828 行（**828 个唯一码**）、两者都有 815 行；最大 `validity_from` 2026-12-18 | 仓库 pushed **2026-12-19**；数据持续维护 | CSV **282,282 B**（gzip -9 79,134 B）；仅活跃航司的紧凑元组 `[iata,icao,name]` 937 条 = **27,654 B raw / gzip -9 10,843 B** | **更干净的许可（CC BY 4.0）且更新到 2026-12**；覆盖活跃航司为主，量比 OpenFlights 全量（含历史）小；字段无 callsign/country，需另补 |
| [CryptoTraveler dataset-airlines](https://github.com/cryptotraveler-com/dataset-airlines) | **ODbL 1.0 + DbCL 1.0**；[NOTICE](https://github.com/cryptotraveler-com/dataset-airlines/blob/main/NOTICE.md) 说明含 OpenFlights 航司记录 | README：**3,450 条**，快照 2026-11-04，174 个国家/地区；自称仅含「redistribution-cleared subset」，并非全部现役/历史航司 | 快照 2026-11-04；「No automatic refresh schedule is currently promised」 | 未下载完整包 | 只是 OpenFlights 的 ODbL 子集重打包，许可没变干净、覆盖更小 |
| [onspot-travel/aviation-codes](https://github.com/onspot-travel/aviation-codes)（npm `aviation-codes@0.2.2`，2026-12-16 发布） | **代码 MIT，数据混合许可**：README 明示航司名称/分配取自 OPTD（CC BY 4.0），历史标识取自 OpenFlights（ODbL）；机场含 OurAirports PD、FAA、OpenFlights ODbL 回退；时区含 OSM ODbL | 实测 npm：IATA **1,097** 条（active 782）、ICAO **5,925** 条（active 818）；机场 IATA 9,051、ICAO 12,260（含历史/已停运，`active` 标记） | 仓库 pushed 2026-12-20；每周工作流比对刷新 | 包 unpacked 8,546,302 B；airline 数据块 408,886 B raw / gzip -9 144,221 B；机场块 gzip -9 约 1.24 MB | 现成 TypeScript 库、可离线；但**不是单一干净许可**，且体积大；若要干净数据，直接取 OPTD 更简单 |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) 属性 [P229 IATA](https://www.wikidata.org/wiki/Property:P229) / [P230 ICAO](https://www.wikidata.org/wiki/Property:P230) | **CC0**（Wikidata 数据采用 CC0，等效公有领域） | SPARQL 计数（2026-12-27）：有 P229 的条目 **2,908** 个，有 P230 的 **3,633** 个，两者都有 **2,634** 个 | 社区持续编辑；实时 | 需自行 SPARQL/转储抽取，只取所需字段可很小 | 许可最干净、数量大；但包含历史/停运/重复，需清洗与人工抽查；不能保证与 IATA 官方一致 |
| [Wikipedia: List of airline codes](https://en.wikipedia.org/wiki/List_of_airline_codes)（索引+分字母子页） | **CC BY-SA 4.0**（Wikimedia API 返回；需署名+相同方式共享；且条目内容源自 IATA/ICAO 汇总，底层权利另有不确定性） | 索引页含 0–9 及 A–Z 共 27 个字母/数字分页，明确包含历史 IATA/ICAO/呼号；本轮未逐页统计条数 | 社区持续编辑（索引页 2026-08-14 修改） | 全量页面解析成本高 | 不适合直接打包进 MIT 产品；仅适合人工核对 |
| [AviationShop/airline-codes](https://github.com/AviationShop/airline-codes) | **CC0 1.0** | 仅 **86 家**主要航司（README 明示），JSON/CSV | 仓库 pushed 2026-06-18 | 很小 | 许可干净但覆盖太小，不能撑「速查」 |
| IATA 官方 [Airline and Location Code Search](https://www.iata.org/en/publications/directories/code-search/) | 未确认开放许可；本轮直接请求返回 **HTTP 403**，未能读取条款 | 官方权威查询入口 | 官方维护 | — | 不能作为可再分发数据源；如商用/批量需向 IATA 确认授权 |

**关键判断**：

- **OpenTravelData 是真正更干净且更新的替代**：CC BY 4.0 允许商用/改编，只要署名、附许可链接、注明是否修改；数据为事实性代码表，体积小、构建期可生成。它的「活跃」是按 `validity_from/validity_to` 解释的，不等于航司实时运营状态；`type` 字段大多为空，不应当作严格航司分类。覆盖上，OPTD 2026-12-27 有效 IATA 902 个唯一码，足够查主要/活跃航司；若产品需要查已停运/历史航司，则 OPTD 只有 1,155 个唯一 IATA，且更全的历史记录在 OpenFlights（ODbL）或 Wikidata（CC0，需清洗）。
- **OpenFlights 仍可用但要以 ODbL 合规为前提**：须致谢来源、对公开的衍生数据库提供同样免费许可、保留声明等（一期第 2.2 节引 ODbL 第 4.2–4.6 条）；并且数据停在 2017 年，2017 年后新航司/改码会缺或错。npow 与 CryptoTraveler 都是同一 ODbL 系，不改变这一点。
- **onspot/aviation-codes 适合「想直接拿现成库」的路线**，但它把 CC BY 4.0、ODbL、PD、OSM 数据混在一起，需按 README 保留各类归属与数据条款，不能只看包里的 MIT LICENSE。若只做航司速查，自己从 OPTD 生成活跃航司表（27.6 KB raw / 10.8 KB gzip）更小、许可更清晰。
- **Wikidata 是 CC0 的备选/补充**：2,900+ IATA、3,600+ ICAO 条目数量可观且无署名义务；但抽取后需去重、区分客运/货运/历史、校验代码格式与多值冲突，首版不建议单独作为唯一来源，可与 OPTD 交叉核对补齐。

### 3.3 机型：ICAO Doc 8643 的许可与镜像现状

- **官方出版物**：ICAO Doc 8643 *Aircraft Type Designators* 是机型三/四字代码的权威来源。官方说明页（[ICAO Doc 8643](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators)）本轮经 web_fetch 返回 Cloudflare 人机校验页，未能读到完整条款；[ICAO Store: Aircraft Type Designators (Doc 8643/54)](https://store.icao.int/en/aircraft-type-designators-doc-8643) 可访问（HTTP 200），页面含数字/印刷版商品条目，结构化数据标价 **USD 371**。本轮未找到 ICAO 对 Doc 8643 数据的开放许可声明；作为付费出版物，**不能默认可整表再分发**（以 ICAO 条款/法务确认为准）。
- **官方查询服务可达**：ICAO 官方搜索页背后的数据接口 `POST https://doc8643.icao.int/external/aircrafttypes` 在 2026-12-27 实测返回 `HTTP 200`、`Content-Type: application/json; charset=utf-8`、`Content-Length: 1,619,887`，JSON 数组含 `ModelFullName, Description, WTC, WTG, Designator, ManufacturerCode, ShowInPart3Only, AircraftDescription, EngineCount, EngineType`；实测 **7,262 行、2,615 个唯一 Designator**。接口无鉴权不代表数据可自由再分发；响应里没有许可声明。
- **MIT 镜像对比**：

| 镜像 | 声明许可 | 实测数据规模 | 来源与新鲜度 | 风险 |
|---|---|---|---|---|
| [tedtop/icao-aircraft-types](https://github.com/tedtop/icao-aircraft-types)（npm `icao-aircraft-types@1.1.0`，2026-11-15 发布） | 仓库**代码 MIT**；README 明确「bundled data comes from ICAO Doc 8643, which is ICAO's publication: check ICAO's terms before redistributing... not affiliated with or endorsed by ICAO」 | `data/types.json` **508,524 B raw / gzip -9 68,279 B**；**7,261 行 / 2,614 个唯一 designator**；字段 designator/manufacturer/model/classCode/wakeCategory/engineCount/engineType/aircraftKind | 包内 `source` 为 `https://doc8643.icao.int/external/aircrafttypes`，`fetchedAt: 2026-11-13T19:09:00.447Z`；本轮官方接口为 7,262 行/2,615 个 → 快照略旧 1 行/1 个；有 `update-data` 脚本可重拉 ICAO | 代码 MIT 明确，**数据许可未获 ICAO 明示**；作者自己也提醒再分发前查 ICAO 条款 |
| [ColtJD45/icao-aircraft-designator-list](https://github.com/ColtJD45/icao-aircraft-designator-list)（一期） | 仓库声明 MIT | 一期：7,388 行 / **2,688 个唯一 designator**；CSV 376,611 B；列为 manufacturer, model, type_designator, description, engine_type, engine_count, wtc | 一期：最后提交 2025-08-19；本轮仓库 pushed 仍为 2025-08-19；无更新机制 | 同上底层权利存疑；快照更旧；同一 designator 多行需分组 |

- **OpenSky Aircraft Database**（[官方 Aircraft Database 页面](https://opensky-network.org/data/aircraft)）：本轮再次确认原文——现有公开数据集「**not up to date**」；数据库「**unlicensed and does not fall under our terms of use**」，仅按 “as is” 提供、无支持或保证；其来源包括官方注册表、Basestation.sqb、众包数据、openflights.org、ICAO Doc 8643。**不能当作开放许可数据源**。一期列出的 `wiedehopf/tar1090-db` 无 LICENSE 也不建议直接打包。
- **结论**：机型全量库目前只有三条路：① 取得 ICAO 授权/购买相应许可后使用官方数据；② 接受「代码 MIT 镜像 + 数据底权待确认」的风险先上线（需法务签字，作者不背书）；③ 首版不做全量机型。**不存在已经核实、可无保留随 MIT 产品分发的 Doc 8643 开放数据。**

### 3.4 如果只用已许可数据，E 能做到什么范围？

| 子模块 | 只用明确许可数据能否做 | 推荐数据与许可义务 | 覆盖/限制 |
|---|---|---|---|
| 机场 IATA/ICAO/名称 | **能，且可立即做** | OurAirports（Public Domain，无需署名）；沿用 `src/shared/airportData.ts` 1,340 条，或构建期从完整 CSV 扩表 | 完整全球机场；现有离线表已覆盖站点常用机场；扩表体积一期已估算（scheduled+IATA 4,135 条约 318 KB raw / 124 KB gzip9） |
| 航司 IATA/ICAO/名称 | **能** | **OpenTravelData `optd_airlines.csv`（CC BY 4.0）**：页面/关于处署名 OPTD、附 CC BY 4.0 链接、注明已做字段裁剪/筛选；或 **Wikidata P229/P230（CC0）** 作补充；两者可交叉校验 | OPTD 有效（2026-12-27）902 个唯一 IATA、828 个唯一 ICAO，覆盖活跃航司；历史航司少、无呼号/国家字段（可另补或从 Wikidata 取）。若要历史全量：接受 ODbL 用 OpenFlights，或投入 Wikidata CC0 清洗 |
| 机型 ICAO designator / 制造商 / 机型名 | **不能安全做「全量速查」** | 无明确开放许可的权威全量数据；ICAO Doc 8643 是付费出版物；MIT 镜像只覆盖代码、数据权利未明 | 若首版必须只用明确许可数据：**暂缓机型全量模块**；可用「常见机型小表」作过渡（例如约 20–30 个常见 designator，人工按公开资料核对并逐条注明来源），但须标明非官方全集、不是 Doc 8643 镜像，且是否上线由产品/法务决定；或取得 ICAO 授权后再做全量 |

**E 的务实首版范围**：**机场 + 航司（OPTD CC BY 4.0）可上线；机型全量暂缓或仅做人工小表**。实现上建议构建期脚本从 OPTD 生成静态 TS/JSON（仅活跃记录，记录快照日期与许可声明），机场沿用现有 OurAirports 表；这样运行时无网络、无 Key，数据体积约几十 KB 级，维护成本是定期（如季度）重跑生成脚本并人工抽查。

---

## 4. H 上传前图片自检

### 4.1 浏览器端能读到什么

| 信息 | API | 能拿到什么 / 限制 | 来源 |
|---|---|---|---|
| 文件名 | `File.name` | 文件名（不含路径），可做扩展名判断，但可被改名 | [MDN: File](https://developer.mozilla.org/en-US/docs/Web/API/File) |
| 文件大小 | `File.size` | 字节数；与项目 50MB 上限比较 | MDN File |
| MIME 类型 | `File.type` | 字符串，可能为空；**浏览器不会读文件字节流来判断类型，而是按文件扩展名/系统映射猜测**；MDN 举例：PNG 改名为 `.txt` 会得到 `text/plain` 而非 `image/png`；不常见扩展名可能返回空串；客户端配置（如 Windows 注册表）可能让常见类型也出现意外值；**不应作为唯一校验手段** | [MDN: File.type](https://developer.mozilla.org/en-US/docs/Web/API/File/type)（本轮抓取原文） |
| 解码后宽高（`<img>`） | `HTMLImageElement.naturalWidth` / `naturalHeight` | 图像固有（natural）、密度校正后的 CSS 像素宽高；图像未能解码/加载时为 0；通过 `new Image()` + object URL 或 `img.decode()` 获取 | [MDN: naturalWidth](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/naturalWidth)、[naturalHeight](https://developer.mozilla.org/en-US/docs/Web/API/HTMLImageElement/naturalHeight) |
| 解码后宽高（位图） | `createImageBitmap(blob, options)` → `ImageBitmap.width/height` | 返回 Promise；不能解码/格式不支持时 reject；`imageOrientation` 默认 `"from-image"`（按 EXIF 方向旋转后再生成位图），`"none"` 忽略 EXIF，`"flipY"` 再上下翻转 | [MDN: createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap) |
| 像素读取 / 进一步分析 | `canvas` + `getImageData`（或用 `createImageBitmap` 画入 canvas） | 可读像素做亮度直方图、过曝/欠曝比例等，但大图解码耗内存/时间，需降采样并放 Worker；**本轮未要求实现像素分析，仅列为 H 的可选扩展** | MDN Canvas / createImageBitmap |

**HEIC / HEIF 能否取到尺寸？**

- 用 `<img>` / `createImageBitmap` 取尺寸的前提是浏览器能解码 HEIC。按 [Can I use: HEIF/HEIC image format](https://caniuse.com/heif) 的数据（本轮拉取 `features-json/heif.json`，2026-12-27）：**Safari 桌面 17.0+ 起支持、iOS Safari 17.0+ 起支持**；**Chrome（最新 162）、Edge（159）、Firefox（165）、Opera（142）、Samsung Internet（31）、Android Chrome（159）均为不支持**；全球「完全支持」使用率约 15.2%。canIUse 说明 HEIC 因 HEVC 专利许可复杂/昂贵难以被浏览器支持。因此：
  - 在 Chrome/Edge/Firefox/Android WebView 等环境，HEIC 不能靠 `<img>`/`createImageBitmap` 解码取尺寸，`naturalWidth` 为 0 或 `createImageBitmap` reject；项目一期的 EXIF 查看器已采取「HEIC 只解析元数据（EXIF/GPS），不显示预览」的降级态（[ExifTool.tsx](../../src/features/tools/ExifTool.tsx#L41-L45)、[ExifTool.tsx 提示](../../src/features/tools/ExifTool.tsx#L90-L93)）。
  - **不依赖解码的取尺寸途径**：① `exifr` 可读 HEIC 的 EXIF（一期已确认；README「HEIF (HEIC, AVIF) 仅支持 EXIF/GPS 与 ICC」），EXIF IFD 中若有 `ExifImageWidth`(0xA002) / `ExifImageHeight`(0xA003) 则可尝试取宽高（exifr 标签字典确有这两个标签，[tiff-exif-keys.mjs](https://github.com/MikeKovarik/exifr/blob/master/src/dicts/tiff-exif-keys.mjs)；本地 `node_modules/exifr/src/dicts/tiff-exif-keys.mjs` 第 60–61 行）。但 EXIF 尺寸是可选的、并非所有 HEIC 都写入；某些写入方给出的宽高也可能与解码后方向/实际像素不完全一致，需要与 `ispe` 或服务端结果交叉校验。② HEIF 容器是 ISO BMFF，`meta → iprp → ipco` 里的 **`ispe`（ImageSpatialExtentsProperty）** 描述关联图像项的宽高（[Nokia HEIF Technical Information](https://nokiatech.github.io/heif/technical.html)「Properties of Images」表 VII：`Image spatial Extents ('ispe')` — indicates width and height of the associated image item）；可自行写一个小型 ISOBMFF box 解析器读取 `ispe`（32 位宽/高）。注意 `ispe` 的 exifr 源码里没有解析（本轮 grep 无 `ispe` 引用），需自写或引第三方 HEIC 解析库。③ HEIF 还支持 `irot` 变换属性（旋转 90/180/270°，同页表 VII），读 `ispe` 得到的宽高在展示时可能需按旋转属性交换宽/高；HEIC 的 `ftyp` brand 与 `.heic`/`.heif` 对应关系也见同页表 I。
  - 实测限制：本轮**未在真实 iPhone HEIC 文件与目标浏览器/系统上逐一复测**，上面是兼容表 + 格式规范 + 源码/标签字典结论；上线前应准备 HEIC 样例覆盖 Chrome/Windows、Safari macOS/iOS、Firefox、Android。

### 4.2 EXIF Orientation 与旋转

- 项目已依赖 `exifr ^7.1.3`（MIT）；本轮确认本地安装版本 `7.1.3`。`exifr` 提供：
  - `exifr.orientation(file)` → `Promise<number | undefined>`：只解析 Orientation（1–8）。
  - `exifr.rotation(file)` → 返回 `{ deg, rad, scaleX, scaleY, dimensionSwapped, css, canvas }`：`dimensionSwapped` 表示旋转 90°/270° 时显示宽高需互换；`css` / `canvas` 给出「是否可再用 CSS/Canvas 旋转」的兼容性提示（[exifr README](https://github.com/MikeKovarik/exifr#orientationfile)、本地 `node_modules/exifr/src/highlevel/orientation.mjs`）。
  - README 警告：一些现代浏览器会自动旋转 `<img>`、`background-image` 和/或传给 `<canvas>` 的数据而不改 EXIF；iOS 13.4+ Safari 尤其特殊；若再手动旋转可能「旋转两次」（[exifr README](https://github.com/MikeKovarik/exifr#orientationfile)）。
- 浏览器侧：CSS `image-orientation` 的**默认初始值就是 `from-image`**，即按图片内 EXIF 信息旋转（[MDN: image-orientation](https://developer.mozilla.org/en-US/docs/Web/CSS/image-orientation)）；`createImageBitmap` 默认 `imageOrientation: "from-image"` 同理（[MDN: createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap)）。因此：
  - 用 `<img>` / `createImageBitmap` 得到的显示方向通常是「已按 EXIF 校正」的方向；H 若要报告「原图存储像素尺寸」与「显示尺寸」，可用 exifr 的 Orientation（5–8 为 90°/270° 旋转或镜像转置，`rotation()` 的 `dimensionSwapped` 为 true）判断是否交换宽高，而不是把 exifr 的方向再套一次旋转到预览上。
  - 项目一期上传页在选图后用 `<img src=objectURL>` 做水印预览并读取 `naturalWidth/naturalHeight`（[UploadPage.tsx](../../src/features/upload/UploadPage.tsx) 等），现代浏览器会自动应用 EXIF 方向；`exifr.parse(selected,{tiff:true,exif:true,gps:true})` 目前只取拍摄参数，不消费 Orientation（[UploadPage.tsx](../../src/features/upload/UploadPage.tsx#L222-L245)）。H 若新增「横图/竖图」判断，建议以浏览器解码后的宽高为准，并用 `exifr.orientation()` 给出「存储方向/校正方向」的说明；HEIC 不能解码时再走 EXIF Orientation 标签 + 尺寸回退。
  - 截图/无 EXIF 文件：`exifr.orientation()` 返回 `undefined`、`parse` 可能为空；**不应视为错误**，Orientation 缺省按 1（正常）处理；尺寸仍可由浏览器解码得到（截图多为 PNG/JPEG/WebP）。H 可把「未读取到 EXIF」显示为中性提示（可能是截图、社交平台转存或已剥离元数据），而非拒绝理由。

### 4.3 MIME 与实际格式不符的坑 & 项目现有校验链

- **浏览器 MIME 不可信**：MDN 原文明确浏览器不读 bytestream，只按扩展名/系统映射猜；PNG 改名 `.txt` 得到 `text/plain`；不常见扩展名返回空串；Windows 注册表可让常见类型返回意外值；建议不要把它当唯一校验（[MDN: File.type](https://developer.mozilla.org/en-US/docs/Web/API/File/type)）。因此：伪造/改名的扩展名、错误的 MIME、空 MIME（尤其某些系统上的 `.heic`）都可能出现。
- **项目当前上传校验（实测源码）**：

| 位置 | 现有校验 | 备注/缺口 |
|---|---|---|
| 桌面上传 [UploadPage.tsx](../../src/features/upload/UploadPage.tsx#L206-L213) | `validTypes = ['image/jpeg','image/png','image/webp','image/heic']`，只比较 `selected.type`；`selected.size > 50*1024*1024` 拒绝 | 不嗅探魔数、不尝试解码校验；`accept` 为 `image/jpeg,image/png,image/webp,image/heic`（[L537](../../src/features/upload/UploadPage.tsx#L537)）；提示文案「支持 JPG、PNG、WebP、HEIC，最大 50MB，每次仅上传一张」（[L554](../../src/features/upload/UploadPage.tsx#L554)） |
| 移动上传 [MobileUploadPage.tsx](../../src/features/upload/mobile/MobileUploadPage.tsx#L58-L60) | `VALID_TYPES` 同上（不含 `image/heif`）；`MAX_FILE_SIZE = 50 * 1024 * 1024`；只比较 `selected.type` | `accept="image/*"`（[L728](../../src/features/upload/mobile/MobileUploadPage.tsx#L728)），选择器允许更多类型但会被类型判断拦截；与桌面提示一致但「仅接受 `image/heic`、拒绝 `image/heif`」是前后端差异之一 |
| 后端 multer 直传 [photos.ts](../../backend/src/routes/photos.ts#L262-L272) | `limits: { fileSize: 50 * 1024 * 1024 }`；`allowedTypes = ['image/jpeg','image/png','image/webp','image/heic','image/heif']`，只比较 `file.mimetype` | 允许 `image/heif`（前端桌面/移动不含 heif）；MIME 来自客户端/库解析，仍非内容嗅探 |
| 后端预签名直传 [photos.ts](../../backend/src/routes/photos.ts#L1174-L1227)、[ossService.ts](../../backend/src/services/ossService.ts#L71-L90) | `generatePresignedUploadUrl(fileName)` 只用 `PutObjectCommand({ Bucket, Key })` 签名（未设置/签名 ContentType）；`/upload/complete` 只检查对象存在、非空、`size ≤ 50MB`（[photos.ts](../../backend/src/routes/photos.ts#L1386-L1404)） | **格式门只在客户端 MIME 字符串**；改名的非图片可绕过前端提示上传到 OSS，后续图像处理才可能报错；服务端没有魔数校验 |
| EXIF 查看器 [ExifTool.tsx](../../src/features/tools/ExifTool.tsx#L41-L45) | `isHeic` 同时识别 `.heic/.heif` 后缀与 `file.type` 含 heic/heif；HEIC 不预览 | 该降级处理可作为 H 对 HEIC 的参考 |

- **H 可加的校验层次（建议）**：
  1. **文件头魔数嗅探**：JPEG `FF D8 FF`；PNG `89 50 4E 47 0D 0A 1A 0A`；WebP 容器 `RIFF`（偏移 0）且 `WEBP`（偏移 8）；HEIF/HEIC 为 ISO BMFF：偏移 4 起为 `ftyp`，major brand/compatible brands 含 `heic/heix/hevc/hevx/mif1/msf1` 等（品牌与 MIME/扩展名对应见 [Nokia HEIF Technical Information 表 I](https://nokiatech.github.io/heif/technical.html)）；AVIF 对应 `avif/avis`。用 `file.slice(0, 64).arrayBuffer()` 读取头几十字节即可，无需解码整图。若魔数与 `File.type`/扩展名不符，给明确警告（可能不是它声称的格式）。
  2. **解码探测**：对非 HEIC 图片调用 `createImageBitmap(file)` 或 `img.decode()`，失败则提示损坏/格式不支持，并说明「浏览器无法解码，不代表文件一定损坏」；HEIC 在非 Safari 环境直接跳过解码检查并提示「仅做文件级校验，上传后将由服务端处理」。
  3. **尺寸/方向**：解码成功则用 `width/height`（Bitmap 或 natural）报告像素、百万像素、长宽比、横竖；用 `exifr.orientation()` 补充 EXIF 方向标签与是否需交换宽高；HEIC 回退 `exifr.parse` 的 `ExifImageWidth/ExifImageHeight`（若存在），否则读 `ispe`，都没有则明确显示「无法取得尺寸」而不是猜。
  4. **EXIF 有无**：`exifr.parse` 无结果时提示「未检测到相机 EXIF（可能是截图/社交平台转存）」，不阻断；`File.type` 与格式不符/伪造只警告并解释。
  5. **大小/类型与项目一致**：> 50MB 直接复用现有「不能超过 50MB」提示；类型不在前端白名单时可提示现有上传页会拒绝（含 `image/heif` 的差异）。

### 4.4 项目现有上传约束汇总（前后端一致性）

- 上限 **50 MB**：桌面 `selected.size > 50 * 1024 * 1024`、移动 `MAX_FILE_SIZE = 50 * 1024 * 1024`、multer `fileSize: 50 * 1024 * 1024`、预签名完成回调 `MAX_UPLOAD_BYTES = 50 * 1024 * 1024`，四处一致。
- 允许格式：桌面/移动前端 `image/jpeg, image/png, image/webp, image/heic`；后端 multer 额外允许 `image/heif`；预签名路径无 Content-Type/魔数限制（见上表）。桌面 `<input accept>` 未列 `.heif/.heic` 扩展名（仅 MIME `image/heic`），移动是 `image/*`；实际以 `File.type` 白名单为准。**HEIC 在 Chrome/Edge/Firefox 等不能原生预览**（Safari 17+ 可能可以）：一期 ExifTool 明确「HEIC / HEIF 只解析元数据，不显示预览」；上传页预览 `<img>` 对 HEIC 取决于浏览器是否支持（Chrome 下无法显示预览，但上传页当前仍会尝试 `URL.createObjectURL` 作为预览）。
- 输出/派生：后端 `imageService` 用 `sharp` 生成缩略图/预览图等，没有在路由里配置最小尺寸校验；`sharp` 默认像素上限等为库默认行为，项目未见 `limitInputPixels` 等显式设置。

---

## 5. 图片尺寸 / 比例要求（H 的判定依据）

### 5.1 规则 PDF（本轮已抽取文本）

- `public/rule-files/upload-rules.pdf`：**3 页，734,489 B**，PDF 元数据创建/修改时间 2026-12-12，标题《网站传图规范》（页面开头），内容与 `docs/rules/upload-rules-2026-12.pdf` **SHA-256 完全相同**（`679cd5862f3268136d88515abf097ff15c74ea2b388cceee084f4830d5acd7f2`）；用 pypdf 6.21.4 抽得正文约 1,971 字符。要点：合规性（禁止军事/保密等）、必须原创、站点使用 CC BY 4.0 署名许可、只接受交通相关；`二．传图规范` 包含「图片质量」（不过曝、脏点不明显、常规标签不许风格化、去雾可适当使用）、「主体问题」（主体清晰、车号/注册号清晰、居中）、「居中说明」（审核用网格图，上下左右居中，允许小范围偏移；尾翼过高以机身为主体）、光线（不推荐顶光/逆光，推荐顺光晴天；夜拍主体清晰、色温正常）、噪点锐度（夜拍降噪后加锐；过锐/过虚都不行）、地热、接触网遮挡（不宜遮挡主体 10% 以上）、夜拍、风格图、公共交通特别篇（标准图、车身遮挡、主体完整、尽量长焦、主体居中、曝光准确明暗反差适中、同一地点同一车辆同线路原则仅收一张、人文图例外）；末尾说明「本文仅供参考，在实际审核中审核员会通过实际图片进行判定……请以最终审核为准」。
- **未出现任何像素尺寸/最小分辨率/长宽比/横竖图限制**：对抽取正文检索「像素、分辨率、尺寸、比例、横图、竖图、大小、MB、格式、JPG、HEIC、长宽」均无命中；`public/rule-files/site-rules.pdf`（2 页，772 字符，2026-11 版《TLRphotos 网站规则》）同样没有尺寸/比例/分辨率相关条款。规则中的「居中」是构图/裁切审查标准，不是规定图片必须多少像素或必须横/竖构图；也没有禁止竖图或某长宽比。
- 规则明确接受「风格图/人文图」例外，且审核是人工综合判断；这意味着 **H 不能用像素阈值宣称「不符合传图规则」**，只能作为辅助提示（例如分辨率过低可能影响审核清晰度）。

### 5.2 代码里的尺寸/比例检查

- 前端上传页（桌面/移动）只校验类型与 50MB，不校验宽高/比例；未找到 `minWidth`、`minHeight` 或最小分辨率常量。`naturalWidth/naturalHeight` 仅用于水印预览布局与底部信息条计算（[UploadPage.tsx](../../src/features/upload/UploadPage.tsx#L131-L144)、[watermarkBand.ts](../../src/shared/watermarkBand.ts) 等），不是审核门槛。
- 后端 `photos.ts` 上传路由、`imageService.ts` 未见最小分辨率/比例拒绝逻辑；`gallery` 等页面的 `aspect-*` 只是展示布局，与上传判定无关。
- **H 的判定结论**：现行规则与代码均没有可量化的「最小分辨率/长宽比/横竖图」门槛。H 首版应定位为**上传前提示/自检**：
  - 可硬性提示的既有约束：文件 ≤ 50MB、格式属于现有上传支持范围（JPG/PNG/WebP/HEIC，注意前端不接受 `image/heif` 的差异）；文件无法解码/损坏时提示；
  - 可建议但非规则的：长边/总像素偏低（如提醒可能影响审核对细节、噪点、锐度的判断——阈值由产品另定并注明建议，不是规则原文）、极端长宽比或异常横竖、EXIF 缺失/方向、MIME 与魔数不符等；
  - 审核规则中的「主体居中、清晰、曝光/噪点/遮挡」属于人工审核/像素分析范围，首版 H 不应自动判定通过/拒绝。

---

## 6. 现成开放许可 JS 库评估（B/C，可选）

| 库 | 许可 | 体积/新鲜度（2026-12-27） | 能力与对本项目的适配 | 结论 |
|---|---|---|---|---|
| [`exposure-utility`](https://www.npmjs.com/package/exposure-utility)（[GitHub](https://github.com/evanshortiss/exposure-utility)） | MIT | npm 最新 `0.3.0`；**最后发布 2018-09-12**；unpacked 257,631 B，核心 `src/exposure-utilities.js` **13,028 B** | 只做曝光三角档位表（full/half/third stops）互算：改 ISO/光圈/快门时求另一项；README 自述 “nothing particularly scientific... uses predetermined tables and offsets”；**没有 EV 定义/场景 EV 表、Sunny 16、ND 换算、冻结运动/视角/传感器** | 不推荐为 C 引入；若要「按 1/3 档列曝光组合」，自写几十行与标准档位数组更可控 |
| [`@photivra/engine`](https://www.npmjs.com/package/@photivra/engine)（[GitHub](https://github.com/Photivra/engine)） | Apache-2.0 | 最新 `2.32.1`，2026-12-19 发布；unpacked **24,062,509 B**，`dist` 约 **22 MB**；WebAssembly/WebGPU 内核 + JS 参考实现 | 完整相机科学引擎：光学、曝光、对焦、景深、运动、传感器采样、衍射、色彩、GPU 等；`dist/index.js` 入口 39,521 B 但按模块拆分大量代码 | 许可友好但体量/复杂度远超四个小工具；不推荐 |
| [`aviation-codes`](https://www.npmjs.com/package/aviation-codes)（E 用） | 代码 MIT，数据混合许可（见 3.2） | `0.2.2`，2026-12-16 发布；unpacked 8,546,302 B；airline chunk gzip -9 144,221 B | 机场+航司查询/校验，含搜索、历史、active；无依赖 | 若 E 接受其数据许可说明可省实现，但数据不「单一干净」且包偏大 |
| [`icao-aircraft-types`](https://www.npmjs.com/package/icao-aircraft-types)（E 用） | 代码 MIT，数据为 ICAO Doc 8643（README 提醒查 ICAO 条款） | `1.1.0`，2026-11-15 发布；types.json 508,524 B / gzip 68,279 B | 按 designator 查机型、搜索、按厂商型号匹配 | 体积小、API 贴合，但数据权利同 3.3，**不能当作已清权的全量数据** |
| 其他 npm 搜索 | — | 以 `camera fov sensor`、`exposure calculator ev`、`camera sensor database` 等检索 npm registry，Top 结果多为无关的传感器/DOM/相机控制包（如 `size-sensor`、`camera-controls`、`expo-camera`、`react-native-vision-camera` 等），**未见活跃的专用镜头视场/曝光 EV+ND 小库** | — | 自写纯函数更小、更可控、可单测 |

**建议**：B/C 各自写 `sensors.ts` / `fov.ts`、`exposure.ts` 纯函数（输入输出单位明确、边界校验、返回近似标注），用 Vitest 覆盖已知算例（50mm 全画幅视角、Sunny 16、ND1024 算例、冻结运动 Brisk 算例、传感器裁切系数范围）；**不新增依赖**。H 复用已有 `exifr`（动态 import），必要时只增加自写的文件头/`ispe` 小解析器。E 的数据在构建期生成静态模块，不在运行时请求外部 API。

---

## 7. 主要风险与不确定点

1. **许可证不是法律意见**：OpenTravelData 的 CC BY 4.0 仅在 README 声明、仓库根目录无 LICENSE 文件；其数据可能来自 Wikipedia/其他来源，README 只对 OPTD curated/generated 数据作 CC-BY 声明。OpenFlights 自述源自 Wikipedia 可能涉及 GFDL，ODbL 与 GFDL 的底层权利关系是开放问题；Wikidata CC0 只覆盖其数据库，不保证每条事实无第三方权利。E 上线前应让产品/法务确认署名方式与再分发口径。
2. **机型 Doc 8643 权利未清**：ICAO 官方页被人机校验挡住，未能读到完整条款；官方商店标价 USD 371 表明这是付费出版物，官方接口可访问不代表可自由再分发。两个 MIT 镜像都只是代码 MIT，数据源自 ICAO；**不能把 MIT 镜像当作已清权数据**。若首版做机型小表，也需人工核对每条来源，避免整表复制。
3. **航司数据新鲜度/覆盖**：OpenFlights 停更于 2017；npow 只是定期同步旧上游+补丁；CryptoTraveler 声明无自动刷新；OPTD 虽更新到 2026-12，但「active」仅按有效期字段推算，可能包含已停运/货运/共享码，且无呼号/国家字段；Wikidata 覆盖面广但质量参差、含历史与重复。E 应展示数据来源与快照日期，提示「以官方/航司为准」。
4. **B 的传感器值因厂商/机型/裁切模式而异**：APS-C 的 22.3×14.9、23.5×15.7、23.6–23.7×15.6 都是真实差异；手机 inch 命名与实际尺寸不一致；计算出的裁切系数与厂商宣传（1.5×/1.6×/2×）可能差 ±0.01–0.02；镜头呼吸、鱼眼/畸变、近摄、裁切模式都会让公式失准。应标注「估算」，把预设写成可核对的数据表，并允许用户自定义传感器宽高。
5. **C 的近似性**：EV 表是 ANSI 指南四舍五入整数（夜景/逆光/雪地需补偿）；Sunny 16 是经验规则；「冻结运动」没有标准机构发布的按目标类型快门表，Brisk 的 C=20 µm 是个人选择的折中值（严格放大用 3–4 µm 会高得多）；公式忽略快门效率、滚动快门、被摄体纵深/迎面运动、防抖等；ND 标称档数（ND1000 vs ND1024）有约 0.03 档差，长曝光倒易律未展开。产品需把这些写成「参考/估算」，不要给出绝对化保证。
6. **H 的浏览器差异**：HEIC 仅在 Safari 17+（桌面/iOS）支持（canIUse 数据；本轮未在真实设备复测）；`File.type` 受扩展名与操作系统映射影响，可能在 Windows 上对 `.heic` 返回空串或非预期值；`createImageBitmap` 与 `<img>` 的 EXIF 自动旋转行为、特别是 iOS Safari 历史版本有已知怪异（exifr README 警告）；`ispe` 解析需处理 ISOBMFF 嵌套、多层 `ipco`、`irot` 旋转与 HEIC 多图像（封面/缩略图/辅助图），不要声称首版已全面支持所有 HEIC 厂商写法。
7. **规则与代码的边界**：现行《网站传图规范》没有任何像素/比例/分辨率硬阈值，且规则明示「仅供参考，以最终审核为准」；H 若自定阈值只能称「建议阈值」。代码里 HEIC/HEIF 前端与后端白名单不一致（前端不接受 `image/heif`，后端接受）、桌面 `accept` 未含扩展名、预签名路径无服务端格式/魔数校验；这些是现状，不是规则要求。
8. **日期与数据时效**：Wikipedia 条目、npm 包版本、GitHub 仓库 pushed 时间、官方 Doc 8643 接口返回行数均会变化；本笔记记录的是 2026-12-27 的快照，落地时应在构建脚本/文档中写明数据快照日并做一次回归核对。

---

## 8. 给规划阶段的初步建议（按工具）

1. **B 镜头视场/距离**：做纯前端纯函数 + 12–15 条画幅预设（全画幅/Canon APS-C/通用 APS-C/M4/3/1 英寸/手机常见/中画幅可选），输出水平/垂直/对角视角、等效焦距、各方向覆盖宽度与「填满画面距离」；UI 允许自定义传感器宽高与物体尺寸，注明约值/rectilinear/对焦无穷远近似。
2. **C 曝光/快门速算**：做纯函数 EV↔(N,t,ISO) 互算、Sunny 16 快捷、EV100 场景对照（可选）、ND 档数/倍数换算、手持倒数规则与「按速度/角速度冻结」计算器（C 可调并预设正常观看/严格）；不要硬编码宣称权威的题材快门表；所有表注明来源与约数。
3. **E 代码速查**：先上「机场（OurAirports 现有表）+ 航司（OpenTravelData CC BY 4.0 构建期生成活跃表，约 24 KB 级）」，在页面写明来源、许可与快照日期；机型全量等 ICAO 授权/法务决策，或先只做人工核对的小表并明确「非官方全集」。
4. **H 上传前自检**：定位为纯客户端提示工具，不替代审核；第一版检查文件大小/类型、魔数嗅探与 MIME 不符警告、可解码性/像素宽高/长宽比/横竖、EXIF 有无与 Orientation；HEIC 在非 Safari 不预览、尺寸走 EXIF/ispe 回退并如实显示「无法读取」；对规则 PDF 中不存在的分辨率/比例门槛保持克制，不虚称违规。
5. **工程纪律**：B/C/H 均不引入新依赖（H 复用 exifr）；E 的数据生成脚本与静态产物分开，构建期生成并记录来源快照；调研结论在实现前由产品/法务对许可与「仅建议」定位作最终确认。
