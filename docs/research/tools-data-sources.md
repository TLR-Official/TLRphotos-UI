# 候选小工具：算法与数据源可用性调研

- **调查日期**：2026-12-27（Asia/Shanghai；线上探针约于当日 07:45–07:58 发出）
- **关联**：GitHub issue #15（wayfinder research），所属 map #10
- **参考仓库**：`I:\TLRphotos-UI-main`（只读，main @ `e61f000`，V4.17.16-beta）
- **落盘分支**：`research/tools-data-sources`（worktree `I:\tlr-tools-research`）
- **方法**：优先读取一手来源（官方文档、上游仓库源码与 LICENSE、npm registry、实际 HTTP 响应头/正文、本地安装包实测）；下文凡标「实测」均为 2026-12-27 在本机的结果，不能代替生产服务器/目标浏览器实测。本文是工程可用性调研，**不构成法律意见**；许可证结论以落地前法务/权利人复核为准。

## 结论速览

| # | 调研项 | 一句话结论 | 初判 |
|---|---|---|---|
| 1 | 太阳位置 / 黄金时刻 | SunCalc v2（BSD-2-Clause，约 25 KB ESM / 9 KB gzip）或自写 NOAA/Meeus 公式可纯前端离线计算；OurAirports 为 Public Domain 且含经纬度，现有机场表可在构建期回填坐标 | **推荐做**，精度约 0.08°/15 秒级（上游自述） |
| 2 | 航司 / 机型 / 注册号前缀代码 | 机场有 Public Domain 的 OurAirports；航司 OpenFlights 系为 ODbL 但上游数据停更于 2017；机型 ICAO Doc 8643 只有来源存疑的 MIT 镜像；注册号前缀没有干净的 PD/开放数据集 | **机场可做；航司/机型需先做许可与维护决策；注册号前缀暂缓** |
| 3 | 注册号 → 机型 / 航司（adsbdb） | 现有后端已做 90 天缓存、5 秒超时、重试 1 次、本机 IP 60 次/分且需登录；上游代码 MIT 但**数据来自 PlaneBase，无明确数据许可**，上游限速代码为每 IP 512 次/分后拦截 | **可继续服务登录上传；公开工具页需新公开端点 + 更严限流/负缓存 + 条款确认** |
| 4 | EXIF（exifr） | 项目已依赖 exifr ^7.1.3（即 npm 最新版），MIT；支持 JPEG/TIFF/PNG/HEIC/AVIF/IIQ 元数据，full 约 75.5 KB / gzip9 26.3 KB；HEIC 只能读 EXIF/GPS/ICC，无 XMP/IPTC/缩略图 | **推荐做**，复用现有依赖并保持动态 import |
| 5 | 外部实时数据（METAR / 航班动态） | aviationweather.gov 无 Key、全球 METAR，但 100 次/分、单次 ≤400 条、**禁止 CORS**；OpenSky 匿名 400 credits/日、CORS 仅限自身域名，且 REST 没有实时航班状态/航线 | **首版不引入实时数据**；METAR 可选做后端代理只读卡片；OpenSky 不宜用于航班动态 |
| 6 | 时区 | `Intl.DateTimeFormat` 的 IANA `timeZone` 自 2017-09 Baseline 广泛可用，`supportedValuesOf` 自 2022-03；纯偏移只够固定偏移换算，真实本地时间用 Intl + IANA 即可 | **推荐 Intl，无需引入时区库** |

---

## 1. 太阳位置 / 日出日落 / 黄金时刻 / 蓝调时刻

### 1.1 项目现状（实测）

- `src/shared/airportData.ts` 是 OurAirports 公开数据裁剪出的离线机场表：文件头注明 Public Domain，共 1340 条，元组为 `[IATA, ICAO, 名称, 城市, 国家代码]`（[airportData.ts](../../src/shared/airportData.ts#L1-L10)）。
- 实测该文件 93,411 字节、1340 条元组，其中 1327 条 IATA/ICAO 均非空，13 条 IATA 为空（仅 ICAO，如 ZBBB、VHSK、RCAY）；**不含 `latitude_deg` / `longitude_deg`，也不含时区字段**。
- 文件注释说明它由 `lookupAirport` 动态 import；因此若补充坐标，继续按需加载即可，不会进入首屏主包（[airportData.ts](../../src/shared/airportData.ts#L1-L7)）。

### 1.2 NOAA Solar Calculator（官方公式与精度口径）

来源：[NOAA Solar Calculation Details](https://gml.noaa.gov/grad/solcalc/calcdetails.html)、[NOAA Solar Calculator](https://gml.noaa.gov/grad/solcalc/)。

- 官方说明：页面明确标注 **NOAA/GML Solar Calculator 不再积极支持或维护**，不保证精度/功能，也不提供更新与技术支持。
- 计算依据：日出/日落与太阳位置计算基于 Jean Meeus《Astronomical Algorithms》的公式；官方给出的日出日落理论精度约为 **±72° 纬度内 1 分钟、之外 10 分钟**；受大气成分、温度、气压等影响，实际观测会与计算有偏差。
- 适用范围：官方称该计算器**仅用于研究与娱乐用途**，NOAA 不认证日出/日落/太阳位置数据；日/年 Excel 表因儒略日近似仅适用于 1901–2099，网页计算器可给 -2000 到 +3000。
- **不确定点**：NOAA 页面没有给出软件/数据许可声明。作为美国政府机构作品通常认为不受版权保护，但这是推断而非页面明示；且页面只提供公式说明和电子表格，没有可直接复制的 JS SDK。若采用，建议按公开公式自行实现（或直接用 SunCalc）并在 UI 标注「估算值，非导航/法律用途」。

### 1.3 SunCalc（开源实现，推荐优先评估）

来源：[mourner/suncalc README](https://github.com/mourner/suncalc)、[LICENSE](https://github.com/mourner/suncalc/blob/master/LICENSE)、[v2.0.0 Release Notes](https://github.com/mourner/suncalc/releases/tag/v2.0.0)、[npm registry `suncalc` latest](https://registry.npmjs.org/suncalc/latest)。

- **许可**：BSD-2-Clause（LICENSE 为两条款 BSD；GitHub API 标注 `bsd-2-clause`），可商用、可修改，保留版权与许可声明即可。
- **算法与精度**：README 称基于 Jean Meeus《Astronomical Algorithms》，与 timeanddate.com 及美国海军天文台（USNO）口径对齐；v2 Release Notes 自述典型误差：太阳位置约 **0.08°**、日出日落约 **15 秒**（相对 v1 的 0.43° / 75 秒提升约 5 倍），并用 JPL Horizons 与 USNO 验证。**这是上游自述，本轮未独立复测**。
- **v2 重要不兼容变化**（[v2.0.0 Release Notes](https://github.com/mourner/suncalc/releases/tag/v2.0.0)）：角度全部用「度」且方位角改为从北顺时针（0=N，90=E）；`getPosition` 改为返回视高度（含大气折射）；输入输出 `Date` 都是 UTC 瞬间，不做本地时区转换；极昼/极夜等缺失事件返回 `null` 并给出 `alwaysUp` / `alwaysDown`；ESM-first 并自带 TypeScript 声明。网上大量 v1 示例（弧度、南向方位角）不能照抄。
- **输出能力**：`getTimes(date, lat, lng, height = 0, utcOffset)` 返回 `nadir`、`nightEnd`、`nauticalDawn`、`dawn`、`sunrise`、`sunriseEnd`、`goldenHourEnd`、`solarNoon`、`goldenHour`、`sunsetStart`、`sunset`、`dusk`、`nauticalDusk`、`night` 等 `Date`；`getPosition` 返回高度角与方位角。源码内置阈值：`sunrise/sunset` 为 -0.833°、`goldenHourEnd/goldenHour` 为 6°、`dawn/dusk` 为 -6°（[index.js](https://github.com/mourner/suncalc/blob/master/index.js) 中的 `times` 表，实测 npm 2.1.4 tarball 第 104–109 行）。
- **蓝调时刻**：SunCalc 没有内置「blue hour」定义；README 示例用 `SunCalc.addTime(-4, 'morningBlueHourEnd', 'blueHour')` / `addTime(-8, ...)` 自定义约 -4°～-8°。蓝调时刻并无统一角度标准，产品上应把它做成可解释的约定（例如民用晨昏蒙影 -6° 到 -8° 之间），而不是宣称唯一权威值（[README「Which day / addTime」](https://github.com/mourner/suncalc#sunlight-times)）。
- **选日语义**：不传 `utcOffset` 时按当地太阳日（一个 nadir 到下一个 nadir）选取；传入分钟偏移（如 UTC+8 为 480）则按观察者当地日历日，推荐知道时区时显式传入；高纬度可能出现某事件两次，需按文档处理（[README](https://github.com/mourner/suncalc#which-day)）。
- **体积**：npm 最新 `suncalc@2.1.4`，unpacked 60,240 字节（[registry](https://registry.npmjs.org/suncalc/latest)）；实测 tarball 内 `index.js` 25,284 字节、gzip -9 后 9,058 字节、brotli 7,862 字节；无依赖、纯 JS，可在浏览器离线运行。注意 `suncalc` 包在 npm 的 manifest 未填 `license` 字段，许可以后续仓库 LICENSE 文件（BSD-2-Clause）与发行版本为准。

### 1.4 OurAirports 完整数据（经纬度、许可、体积）

来源：[OurAirports Open data downloads](https://ourairports.com/data/)、[Data Dictionary](https://ourairports.com/help/data-dictionary.html)、[davidmegginson/ourairports-data](https://github.com/davidmegginson/ourairports-data)。

- **许可**：OurAirports 数据页明确写「All data is released to the Public Domain, and comes with no guarantee of accuracy or fitness for use.」；可商用、无需署名（官方说希望致谢但非强制）。
- **更新频率**：CSV 数据每夜更新；实测 2026-12-27 拉取时 `airports.csv` Last-Modified 为 2026-12-26 02:54:07 GMT，页面标注 12,793,378 bytes。
- **经纬度字段**：数据字典确认 `latitude_deg`（十进制度，北为正）与 `longitude_deg`（东为正）存在；实测下载的 86,602 条数据行（不含表头）**全部**有非空且在合法范围内的经纬度。
- **字段全集（实测表头）**：`id, ident, type, name, latitude_deg, longitude_deg, elevation_ft, continent, iso_country, iso_region, municipality, scheduled_service, icao_code, iata_code, gps_code, local_code, home_link, wikipedia_link, keywords`。**没有 IANA 时区字段**。
- **规模实测（2026-12-27 下载）**：86,602 条数据行；type 分布：small_airport 42,787、heliport 23,395、closed 13,790、medium_airport 4,116、seaplane_base 1,281、large_airport 1,171、balloonport 62；`scheduled_service=yes` 4,342 条；带 IATA 9,056 条；large+medium 共 5,287 条（其中带 IATA 4,575 条）；中国（iso_country=CN）790 条（large/medium 334 条）。
- **体积实测**：原始 `airports.csv` 12,793,378 字节；gzip -9 后 3,794,848 字节；brotli 后 2,866,470 字节。**不建议把完整 CSV 直接塞进前端主包**。
- **裁剪估算（本项目自行序列化，非官方数字）**：取 `scheduled_service=yes` 且 IATA 非空的 4,135 条，序列化为 `[IATA, ICAO, name, municipality, iso_country, lat(4位小数), lon(4位小数)]` 的紧凑 JSON：raw 318,236 字节、gzip -9 123,911 字节；取全部 9,056 条带 IATA 的同类字段：raw 668,699 字节、gzip -9 253,977 字节。
- **与现有表的关系**：现有 1340 条中 1327 条非空 IATA/ICAO 的条目均可在完整 CSV 中命中；最省事的方案是在构建期/一次性脚本中按 IATA/ICAO join 回经纬度写回 `airportData.ts`（或生成相邻坐标表按需加载），无需换掉现有离线表。若未来要扩大机场覆盖到全部 scheduled service 机场，可参考上面 4,135 条的体积估算。

### 1.5 纯前端可行性与时区处理

- **可行性**：SunCalc 或自写 NOAA/Meeus 公式都是确定性纯数学，无网络、无 Key、无供应商限流，适合做成 Vite 代码分割后的按需小工具包；时区与格式化用浏览器内置 `Intl`（见第 6 节）。计算太阳位置不需要时区，只有「展示当地时间 / 选当地日历日」需要 IANA 时区。
- **关键注意**：OurAirports 没有时区字段，仅凭经纬度不能可靠推断面时区（例如中国全境统一 UTC+8，按经度推会得到新疆地方时，和机场时钟不一致；还存在半小时/45 分钟偏移与夏令时）。可选方案：默认用浏览器本地时区并在 UI 明示；或让用户从 IANA 时区列表选择；若要按机场自动带出时区，需要另加机场→IANA 映射（OpenFlights `airports.dat` 含 `Tz database timezone` 字段，但数据旧，见 [OpenFlights data](https://openflights.org/data.php) 第 1 节表格）。
- **产品口径**：大气折射、天气、地形与高纬效应会让实际观感与理论时刻差几分钟；应展示「理论计算，受天气/地形影响」并在极昼/极夜返回 `null` 时给出提示（[NOAA calcdetails](https://gml.noaa.gov/grad/solcalc/calcdetails.html)、[SunCalc README](https://github.com/mourner/suncalc#accuracy)）。

---

## 2. 航司 / 机型 / 注册号前缀代码数据集

> 以下体积、行数、字段统计除特别注明外均为 2026-12-27 下载/克隆后实测。

### 2.1 对比表

| 数据对象 | 数据集 | 许可 | 覆盖与规模（实测） | 更新/新鲜度 | 体积 | 是否建议收录 |
|---|---|---|---|---|---|---|
| 机场 IATA/ICAO | OurAirports `airports.csv` | **Public Domain** | 86,602 行，9,056 条带 IATA | 每夜更新（实测 2026-12-26 数据） | 12.8 MB raw / 3.79 MB gzip9 | **是**（现有表已用，补经纬度即可） |
| 航司 IATA/ICAO | OpenFlights `airlines.dat` | **ODbL 1.0 + DbCL** | 6,162 行；格式合法的 2 位 IATA 码 1,517 条、3 位 ICAO 码 5,808 条；`active=Y` 1,255 | GitHub 快照最后改动 **2017-02-02**；页面称不定期快照 | 396,896 B | 仅作参考；需 ODbL 合规且接受陈旧 |
| 航司 IATA/ICAO | `npow/airline-codes`（OpenFlights 镜像） | 代码 ISC；**数据 ODbL 1.0** | 6,165 条；格式合法的 2 位 IATA 码 1,522 条、3 位 ICAO 码 5,811 条；active 1,221 | 2026-12-15 最新提交；每周自动拉取 OpenFlights + 本地修正/补充 | `airlines.dat` 322,088 B；`airlines.json` 845,648 B（gzip9 144,735 B） | 可作 ODbL 合规候选，但新鲜度受上游拖累 |
| 航司机型代码 | OpenFlights `planes.dat` | **ODbL 1.0 + DbCL** | 246 行；带 ICAO 232、带 IATA 234 | 最后改动 2017 年；派生自 Wikipedia | 8,331 B | 覆盖太小，不够「速查」 |
| 机型 ICAO 代码 | 官方 ICAO Doc 8643 | 官方站点无开放许可声明；抓取被 Cloudflare 拦截 | 权威全集，但未能自动获取 | 由 ICAO 维护 | — | 作为核对基准，不直接批量复制 |
| 机型 ICAO 代码 | `ColtJD45/icao-aircraft-designator-list` | 仓库声明 **MIT** | 7,388 行 / **2,688 个唯一 designator** | 最后提交 **2025-08-19**；无更新脚本 | CSV 376,611 B | 可作过渡候选；来源/许可需标注风险 |
| 机型/注册号/运营人 | `tar1090-db` | **无 LICENSE**（GitHub 检测为 null） | `icao_aircraft_types.js` 8,628 B、`icao_aircraft_types2.js` 33,215 B、`regIcao.js` 1,900,361 B、`operators.js` 108,608 B | 持续更新（2026-12-21 有推送） | 数 MB | **不建议**直接随产品分发（无开放许可） |
| 注册号前缀 → 国家/地区 | `flydenity` | 代码/仓库 **MIT**；原始资料来自 Wikipedia/ITU 等 | 408 条唯一正则、217 个国家/地区；README 自报约 98% 匹配率 | 最后提交 **2020-12-28** | 两个 CSV 共约 92 KB（61,526 + 30,800 B） | 可作种子；需转正则/验证，且数据许可需谨慎 |
| 注册号前缀 → 国家/地区 | Wikipedia 列表 | CC BY-SA（copyleft） | 本轮网络无法直连 en.wikipedia.org，**未实测** | 社区维护 | — | 不推荐批量收录；适合人工核对 |

### 2.2 航司二字码（IATA）与三字码（ICAO）

- **OpenFlights**：官方数据页说明航线数据已过时（2014 年后停更），机场/航司数据库的 GitHub 副本只是「sporadically updated static snapshot」；`Active` 字段不可靠，已停运航司的旧 IATA 码通常不收录；航司数据来自 Wikipedia，页面还提示可能涉及 GFDL（[OpenFlights data](https://openflights.org/data.php#airline)、[Licensing](https://openflights.org/data.php#license)）。GitHub 提交记录显示 `data/airlines.dat` 最后更新为 2017-02-02（[commits](https://github.com/jpatokal/openflights/commits/master/data/airlines.dat)）。实测 `airlines.dat` 6,162 行、396,896 字节；代码读取时 `\N` 表示空值。
- **ODbL 的关键义务**：OpenFlights 页面概括为「须致谢来源，且以免费许可公开任何衍生数据库」；ODbL 全文要求对数据库/衍生数据库公开使用时分发许可、保留声明，并在公开使用衍生数据库/Produced Work 时提供机器可读的修改副本或获取方式（[ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 第 4.2–4.6 条）。对本项目（根 LICENSE 为 MIT）而言，若随源码/构建产物发布修改后的航司数据库，需要评估该数据部分的 ODbL 合规标注与提供方式；**这是产品/法务决策，不是纯技术问题**。
- **`npow/airline-codes`**：README 说明数据同步自 OpenFlights，每周自动 workflow 拉取上游并跑本地修正（[README](https://github.com/npow/airline-codes)）；其 [DATA_LICENSE.md](https://github.com/npow/airline-codes/blob/master/DATA_LICENSE.md) 明确：数据仍为 ODbL 1.0，ISC 只覆盖软件，不替代数据许可；并提示 Wikipedia 来源可能涉及 GFDL。由于上游 2017 年后未更新，所谓每周同步只能反映上游旧数据加本地补丁（如 ITA Airways 等补充），**不代表当前航司码实时准确**。
- **adsbdb 在线查询**：`GET https://api.adsbdb.com/v0/airline/CA` 实测返回 3 条（Air China、Air China Cargo、Dalian Airlines），`/v0/airline/CCA` 返回 Air China，字段含 `name, icao, iata, country, country_iso, callsign`（[API README](https://github.com/mrjackwills/adsbdb#get-routes)）。可作运行时补充，但同时受第 3 节的数据许可与上游稳定性约束，且 IATA 码可能对应多家航司（如 CA 返回多条），UI 必须展示候选列表。
- **OurAirports 不含航司数据**：其下载页只列机场、频率、评论、跑道、导航台、国家、地区的 CSV（[OurAirports data](https://ourairports.com/data/)），不能拿它当航司码来源。

### 2.3 机型 ICAO 代码

- **ICAO Doc 8643 是权威口径**，官方入口为 [ICAO Doc 8643 页面](https://www.icao.int/publications/DOC8643/Pages/default.aspx)；本轮直连被 Cloudflare 人机校验拦截，未能读取具体条款；官方页面未声明开放许可，**不可默认可以整表再分发**。
- **OpenFlights `planes.dat`**：官方数据页称 OpenFlights 飞机表含 173 架客运飞机、IATA/ICAO 代码；但实测当前文件 246 行、8,331 字节，带非空 ICAO 232 行、带 IATA 234 行，派生自 Wikipedia 的 ICAO 机型列表；许可与航司数据同为 ODbL/DbCL（[OpenFlights data](https://openflights.org/data.php#plane)、[github](https://github.com/jpatokal/openflights/blob/master/data/planes.dat)）。覆盖不足以支撑通用「机型代码速查」。
- **`ColtJD45/icao-aircraft-designator-list`**：仓库声明 MIT，只有 `icao_aircraft_data.csv`（376,611 B）；实测 7,388 行、2,688 个唯一 `type_designator`，列为 `manufacturer, model, type_designator, description, engine_type, engine_count, wtc`。说明它来自 ICAO Doc 8643（[README/仓库](https://github.com/ColtJD45/icao-aircraft-designator-list)），但：①同一 designator 可对应多行（B738 2 行、A320 2 行、A359 3 行、E190 3 行、J328 5 行，对应不同型号/改装/发动机变体），速查时需按 designator 分组并选出默认展示名；②快照停在 2025-08-19，没有更新机制或来源版本号；③仓库作者的 MIT 声明**不能当然覆盖 ICAO 原始数据库权利**，商用上线前应让法务确认或以 ICAO 官方许可/授权为准。
- **无许可的参考实现**：`wiedehopf/tar1090-db` 由 Mictronics/readsb 数据库维护，持续更新且有 `icao_aircraft_types.js`、`icao_aircraft_types2.js`、`operators.js`、`regIcao.js` 等现成压缩表（[GitHub](https://github.com/wiedehopf/tar1090-db/tree/master/db)），但仓库没有 LICENSE（GitHub API `license: null`）；只适合内部字段口径参考，**不建议直接打包进站点**。
- **OpenSky Aircraft Database**：官方页面明确写其「unlicensed and does not fall under our terms of use」「offered as is」，并标注现有公开数据集不再更新（[OpenSky aircraft](https://opensky-network.org/data/aircraft)）；科学数据集页也写元数据快照更新暂停（[scientific datasets](https://opensky-network.org/data/scientific)）。不能当作开放许可数据源。

### 2.4 注册号前缀 → 国家/地区

- 本轮没有找到类似 OurAirports 那样「Public Domain + 持续更新 + 完整」的注册号前缀表；OurAirports 自身也不提供该字段。
- **`flydenity`**（[GitHub](https://github.com/Collen-Roller/flydenity)，最后提交 2020-12-28）：MIT 许可的 Python 呼号/尾号识别库，封装了基于 ITU 国际呼号前缀与各国注册规则的 408 条正则、覆盖 217 个国家/地区；README 自述在 25 万个唯一尾号上约 98% 匹配率、数据整理自 Wikipedia、ITU、World Factbook 等，并明确承认部分国家/地区采用非标准规则。它给出 `regex, icao24bit_from, icao24bit_to` 等字段，比单纯前缀表更复杂，也**停在 2020 年**；若要用于 TS 前端，需要重建小型确定性前缀表并校验（例如 B-xxxx 中国、N-xxxx 美国、JA-xxxx 日本、G-xxxx 英国等），且区分军机/滑翔机/临时注册等边界。其 MIT 主要覆盖代码，汇编数据的许可没有单独声明，仍有不确定性。
- **`tar1090-db` 的 `regIcao.js`**（约 1.9 MB）可做 ICAO24 地址到国家/注册范围的参考，但无 LICENSE，不建议直接使用。
- **Wikipedia 的注册号前缀列表**是常见的人工来源，但内容协议为 CC BY-SA（需署名且相同方式共享），且本轮无法访问 en.wikipedia.org 实测内容与规模；不宜作为可再分发的开放数据集，只适合人工核对（[Wikipedia:Copyrights](https://en.wikipedia.org/wiki/Wikipedia:Copyrights) 为一般性协议入口，正文抓取失败另见文末不确定点）。
- **建议**：注册号前缀速查若近期要做，最稳妥是先做**小范围人工整理表**（每条注明来源与核对日期，例如各国民航局或 ICAO Annex 7 公开资料），并给 UI 加「仅供参考，以注册当局为准」；或不做静态「前缀→国家」工具，改为在注册号→机型/航司查询结果中直接展示数据源返回的注册国家（`registered_owner_country_name`），避开自行维护前缀表的授权与维护成本。

---

## 3. 注册号 → 机型 / 航司：现有 adsbdb 链路与公开复用判断

### 3.1 现有实现（读取自 `backend/src`）

| 维度 | 现状 | 证据 |
|---|---|---|
| 上游 | `GET https://api.adsbdb.com/v0/aircraft/{registration}`（无 Key，`Accept: application/json`） | [aircraftLookupService.ts:101-139](../../backend/src/services/aircraftLookupService.ts#L101-L139) |
| 输入归一化 | 去空白、转大写，正则 `^[A-Z0-9][A-Z0-9-]{1,19}$`（2–20 位字母/数字/连字符） | [aircraftLookupService.ts:84-88](../../backend/src/services/aircraftLookupService.ts#L84-L88) |
| 字段映射 | `manufacturer`、`icao_type`、`type` → 展示机型（内置 29 个常见 ICAO 代码中文友好名，如 B77W→777-300ER、C919→C919，未收录则回退上游 `type`/`icao_type`）；`registered_owner`→`airline`；`registered_owner_country_name`→`country`；`source='adsbdb'` | [aircraftLookupService.ts:12-45,90-99,126-137](../../backend/src/services/aircraftLookupService.ts#L12-L139) |
| 缓存 | SQLite 表 `aircraft_cache`；**TTL 90 天**（`AIRCRAFT_CACHE_TTL_MS = 90 * 24 * 60 * 60 * 1000`）；**仅缓存成功结果**，未命中/上游异常不写缓存；缓存读/写失败静默降级 | [aircraftLookupService.ts:47-48,144-187](../../backend/src/services/aircraftLookupService.ts#L144-L187) |
| 上游超时/重试 | 超时 5,000 ms；网络抛错时重试 1 次、间隔 300 ms；非 2xx 直接视为 `null`；provider 链目前仅 `adsbdb` 一个 | [aircraftLookupService.ts:49-54,105-124,141-142,201-213](../../backend/src/services/aircraftLookupService.ts#L101-L142) |
| HTTP 路由 | `GET /api/aircraft/lookup?reg=...`；先过 IP 限流（**60 次/分**），再 `requireAuth`；400 `INVALID_REGISTRATION`、401 `AUTH_REQUIRED`、404 `AIRCRAFT_NOT_FOUND`、429 `RATE_LIMITED`（带 `Retry-After`） | [aircraft.ts:15-23,23-61](../../backend/src/routes/aircraft.ts#L15-L61)、[api.md:593-627](../../backend/docs/api.md#L593-L627) |
| 限流实现 | `createRateLimiter` 默认 `windowMs = 60_000`，按客户端 IP 的内存固定窗口计数；IP 取 `X-Forwarded-For` 首段，其次 `X-Real-IP`，兜底 socket 地址；文档明确「超过 60 次/分（按 IP）」 | [rateLimit.ts:19-23,37-57](../../backend/src/middleware/rateLimit.ts#L37-L57)、[api.md:615-627](../../backend/docs/api.md#L615-L627) |
| 上传流程复用 | `photos.ts` 中有两处调用 `lookupAircraft`（第 1316、1686 行）自动补全机型/航司，因此同一 `aircraft_cache` 同时服务上传流程与查询接口 | [photos.ts:1316](../../backend/src/routes/photos.ts#L1316)、[photos.ts:1686](../../backend/src/routes/photos.ts#L1686) |
| 鉴权与对外契约 | `backend/docs/api.md` 明确「需登录」「上传流程本身已登录」「只做查询回显，不写入照片」 | [api.md:593-608](../../backend/docs/api.md#L593-L608) |

### 3.2 上游 adsbdb 的条款、许可与可靠性

- **仓库与服务**：`mrjackwills/adsbdb` 是公开的 Rust/axum + PostgreSQL + Redis 实现，代码 **MIT**（[LICENSE](https://github.com/mrjackwills/adsbdb/blob/main/LICENSE)，[README](https://github.com/mrjackwills/adsbdb/blob/main/README.md)）；克隆时 `main` @ `74443af1e5b9dea8e51d656f01b17d9a641c7e5b`（仓库 `pushed_at` 2026-12-21，约 289 stars，由个人维护者主导的免费社区项目）。
- **数据不是 MIT**：README 致谢写明飞机数据来自 **PlaneBase**（`planebase.biz`）；照片来自 airport-data；并明确航线数据（航班号→起降机场）为 David Taylor/Jim Mason 的作品，**未经明确许可不得复制、出版或并入其他数据库**。因此 MIT 只覆盖服务端软件代码；仓库与 adsbdb 前端站点源码中本轮未发现独立的「数据许可/服务条款」文件（前端仓库 [adsbdb_site](https://github.com/mrjackwills/adsbdb_site) 也是 MIT，页面源码只有限速说明组件）。故：**不能把 adsbdb 的 aircraft 数据当作开放数据批量导出/再分发**；作为在线查询上游并做服务端缓存属于较保守的用法，但公开工具页上线前仍建议向维护者确认公开/商用 API 使用口径（不确定点）。
- **上游限速（实测源码 + 站点说明）**：官方站点限速组件文案为「Rate limits are calculated over a rolling 60 second time period」，表格写 `512+` 请求 → 阻止 60 秒、`1024+` → 阻止 300 秒（[RateLimits.vue](https://github.com/mrjackwills/adsbdb_site/blob/main/src/components/RateLimits.vue)）；服务端源码 `src/db/redis/ratelimit.rs` 以 `ratelimit::{ip}` 为 Redis key、60 秒过期，`LOWER_LIMIT=512`、`UPPER_LIMIT=1024`，计数达到 512 时返回 429 并重置 60 秒 TTL，达到 1024 时改为 300 秒（[ratelimit.rs](https://github.com/mrjackwills/adsbdb/blob/main/src/db/redis/ratelimit.rs)）。这是 **按上游看到的客户端 IP** 计算；我们的后端出口 IP 对所有用户共享这 ~512 次/分额度。**该阈值来自 main 分支源码与站点文案，线上实际阈值可能不同，本轮未做压测验证。**
- **线上实测**：
  - `GET https://api.adsbdb.com/v0/aircraft/G-XLEE` → `200`，返回 `type: "A380 841"`、`icao_type: "A388"`、`manufacturer: "Airbus"`、`registered_owner: "British Airways"`、`registered_owner_country_name: "United Kingdom"` 等；响应头 `access-control-allow-origin: *`，`Server: api.adsbdb.com v1.0.0`（路径仍是 `/v0`，README 用 `/v[major]` 描述，说明线上可能保持 v0 兼容；长期稳定性未知）。
  - `GET https://api.adsbdb.com/v0/aircraft/ZZZZZZ` → `404`，正文 `{"response":"unknown aircraft"}`（与现有代码注释一致，非 2xx 视为未命中，合理）。
  - 响应头未见 `X-RateLimit-*` 或 `Retry-After` 提示，限速信息只体现在 429 时（本轮未触发）。
- **可靠性/数据质量注意**：①项目是免费、无 SLA 的社区服务，仓库 README 让用户通过 Twitter/Issues 反馈数据错误，历史上由 TypeScript 重写为 Rust，说明接口/部署会演进；②`registered_owner` 是**注册持有人**，可能是租赁公司/个人/信托而非实际运营航司（上传回显文案已写「所属航司」，公开工具页建议改为「注册持有人/运营方（数据源字段）」并允许纠错）；③机型库对冷门/通航注册号覆盖有限，未收录时现有接口返回 404，不阻断上传；④未缓存失败结果，公开后若被枚举未知注册号会放大上游请求。

### 3.3 公开工具页能否复用？建议

- **结论**：业务层 `lookupAircraft()` 可以复用（90 天缓存与降级策略已经适配免费上游）；**但现有 HTTP 路由不能直接给公开工具页用**——它要求登录，且 60 次/分/IP 对匿名公开流量偏宽、无负缓存、无全局上限，容易被脚本刷爆共享的上游 IP 额度。
- **建议方案（若产品要做匿名公开查询）**：
  1. 新增独立公开只读端点（例如 `GET /api/tools/aircraft?reg=...`），内部只调用 `lookupAircraft`，不要改上传接口的鉴权语义；
  2. 对匿名端点施加更严的独立 IP 限流（量级可按 10–20 次/分评估，结合站点实际流量），并加**负缓存**（例如未命中缓存 5–30 分钟）与更短的未知注册号重试退避；已有 `aircraft_cache` 只存成功结果，需新增负缓存表或扩展列；
  3. 评估给 `aircraft_cache` 的旧数据/上游失败返回 stale 值或友好错误；监控上游 429/超时比例；
  4. UI 保留手动填写兜底（现有接口已如此设计），并在页面写明数据来源 adsbdb/PlaneBase、仅供参考、注册持有人≠运营航司；
  5. 上线前向 adsbdb 维护者确认公开站点的限流/使用许可预期；如确认不接受第三方公开查询，则公开页只保留静态数据，adsbdb 只用于登录上传回显。
- **不推荐**：浏览器直连 `api.adsbdb.com`（虽然响应带 `access-control-allow-origin: *`），因为会绕过服务端缓存与限流、暴露调用量并放弃既有降级逻辑。

---

## 4. EXIF：exifr（已依赖 ^7.1.3）

### 4.1 版本、许可与项目用法（实测）

- `package.json` dependencies 为 `"exifr": "^7.1.3"`（[package.json:14](../../package.json#L14)）；参考仓库 `node_modules/exifr/package.json` 安装版本 **7.1.3**，npm registry `latest` 也是 **7.1.3**（2026-12-27 查询 [registry](https://registry.npmjs.org/exifr/latest)）；许可 **MIT**（[exifr GitHub](https://github.com/MikeKovarik/exifr)、本地 `LICENSE`）。
- 项目现有用法：`UploadPage.tsx`、`MobileUploadPage.tsx` 在选文件后**动态 `import('exifr')`** 并调用 `exifr.parse(selected, { tiff: true, exif: true, gps: true })`，读取 `Make/Model/FocalLength/ISO/ExposureTime` 等；管理端 `exifLocation.ts` 调用 `exifr.parse(blob, { gps: true })`（[UploadPage.tsx:222-245](../../src/features/upload/UploadPage.tsx#L222-L245)、[MobileUploadPage.tsx:301-303](../../src/features/upload/mobile/MobileUploadPage.tsx#L301-L303)、[exifLocation.ts:36](../../src/admin/audit-form/exifLocation.ts#L36)）。
- `exifr` 包 `module` 字段指向 `./dist/full.esm.mjs`、`main` 指向 `./dist/full.umd.js`，因此当前默认 `import exifr from 'exifr'` 走的是 **full** 构建（在 Vite 下由 `module`/ESM 解析）；`mobile` 端同样使用默认导入。注意这正是 README 标注「Intended for use in Node.js」的 full 构建，但 README 也明确 full 可在浏览器用。

### 4.2 支持格式与字段

来源：[exifr README（Features / Segments 表 / Bundles & formats）](https://github.com/MikeKovarik/exifr#features)。

- README 列出输入文件：**.jpg、.tif、.png、.heic、.avif、.iiq**；也可传 `Buffer`、`Uint8Array`、`Blob`、`<img>`、路径或 URL（浏览器用 Blob/File）。
- 支持段：TIFF（EXIF、GPS 等）、XMP、ICC、IPTC、JFIF、IHDR；`exifr.parse(file)` 默认解析 IFD0、EXIF、GPS 块，`exifr.parse(file, true)` 解析全部；可按字段名数组选择性解析（如 `['Make','Model','FNumber','LensModel','DateTimeOriginal']`），`exifr.gps()` / `exifr.orientation()` / `exifr.rotation()` / `exifr.thumbnail()` / `exifr.thumbnailUrl()` 为快捷 API。
- **分格式能力（README 表格）**：JPEG 支持 EXIF/GPS、XMP、IPTC、ICC、缩略图、JFIF；TIFF/IIQ 支持 EXIF/GPS、XMP、IPTC、ICC；**HEIF（HEIC、AVIF）仅支持 EXIF/GPS 与 ICC，不支持 XMP、IPTC、缩略图**；PNG 支持 EXIF/GPS、XMP、ICC（仅 Node，需 zlib）、IHDR，IPTC 仅在 IHDR 内时部分支持。
- **HEIC/HEIF 结论**：exifr **可以读取 HEIC/AVIF 容器中的 EXIF/GPS 元数据**（`lite` 构建即支持 JPEG 与 HEIC）；但它只做元数据解析，**不解码 HEIC 像素**，浏览器能否显示 HEIC 预览图取决于浏览器/系统（Safari 较完整，其他浏览器通常不能原生解码，本轮未逐一验证）。做 EXIF 查看器时应对 HEIC 提供「读取元数据成功但预览不可用」的降级态，而不是报「不支持的文件」。另注意 HEIC 的 XMP/IPTC/内嵌缩略图读不到。

### 4.3 打包体积（实测 + README 对照）

README 近似值（min+gzip）：full 约 73 KB / **22 KB gzipped**，lite 约 45 KB / **12 KB gzipped**，mini 约 29 KB / **8 KB gzipped**（[README Bundles & formats](https://github.com/MikeKovarik/exifr#bundles--formats)）。

我们在本地 `node_modules/exifr@7.1.3/dist` 对 ESM 文件实测（未再经 Vite 压缩，gzip -9）：

| 构建 | 文件 | raw 字节 | gzip -9 | brotli | 说明（README） |
|---|---|---|---|---|---|
| full | `full.esm.mjs` | 75,505 | 26,312 | 22,780 | 全部文件格式与段解析；README 建议 Node 用，浏览器也可用 |
| lite | `lite.esm.mjs` | 45,456 | 14,880 | 13,223 | 浏览器推荐；仅 JPEG + HEIC，TIFF/EXIF + XMP，只含 TIFF 键字典 |
| mini | `mini.esm.mjs` | 29,007 | 9,126 | 8,262 | 仅 JPEG，最常用 TIFF/EXIF，无 tag 字典 |

- 结论：即使 full 也只有约 75 KB 原始 / 26 KB gzip 量级（生产 Vite 压缩后通常更小，本轮未构建生产包实测）；项目已有依赖且上传端已动态 import，不会拉高首屏主包。EXIF 查看器可沿用动态 import。
- 若只看常用字段，可参考 README 的按字段解析（只传字段列表）减少解析量；如果要进一步减包，HEIC+JPEG 场景可用 `lite`（约 15 KB gzip9），JPEG-only 可用 `mini`，但 PNG/TIFF/AVIF 需要 `full`。注意切换构建可能丢失 full 的冷门标签翻译，需重新验证 `UploadPage` 依赖的字段（如 `FocalLength`、`ExposureTime` 的格式化）。

### 4.4 浏览器端解析注意点

- **输入**：浏览器端传 `File`/`Blob`；exifr 用分块 reader，只读取需要的字节段，适合大图不必整文件读入（README「Reads only first few bytes」「chunked file readers」）。大文件解析可放 Web Worker（README 提供 worker 示例）避免阻塞 UI。
- **方向与缩略图**：`orientation()`/`rotation()` 会考虑 iOS Safari 与 Chrome 81+ 的自动旋转差异；缩略图仅 JPEG 内嵌可提取（README 表格）。
- **隐私与安全**：EXIF/GPS 是用户本地文件数据，EXIF 查看器应默认纯客户端解析、不把原图或完整 EXIF 上传服务器/打点；展示 GPS 时注意可能暴露住址等敏感位置，是否提供「复制/地图链接」要谨慎。对畸形文件 exifr 会尽量 salvage，但仍应 try/catch 并给友好失败提示。
- **不确定点**：本轮未在目标浏览器（桌面 Safari/Chrome/移动端）实测 HEIC/AVIF 解析与预览，也未实测 Vite 生产 chunk 体积；上线前需用真实 iPhone HEIC/Android 文件做一轮跨浏览器冒烟。

---

## 5. 外部实时数据（METAR 机场天气 / 航班动态）

### 5.1 aviationweather.gov（美国 NWS/AWC Data API）

来源：[AviationWeather.gov Data API](https://aviationweather.gov/data/api/)（页面版本 v4.42；`/api-observation/documentation` 旧路径已 404）。

- **能力**：METAR（全球地面观测）、TAF（全球终端预报）、PIREP/AIREP、SIGMET、G-AIRMET、站点信息等；格式支持 raw text、JSON、GeoJSON、CSV/XML 等；数据库可查最近 30 天；另有 `metars.cache.csv.gz` 等缓存文件每分钟更新一次。**无需 API Key**。
- **限制（官方文档原文要点）**：所有请求 **100 次/分钟**；多数端点单次最多 **400 条**；建议设置自定义 `User-Agent`；「**Cross-origin resource sharing is not permitted at this time**」（不允许 CORS）；尽量按产品更新频率请求（METAR 多数每小时更新），超限会被封禁；未文档化参数会报错。
- **实测（2026-12-27 07:47 左右北京时间）**：
  - `GET https://aviationweather.gov/api/data/metar?ids=ZBAA&format=json` → `200`，`Content-Type: application/json; charset=utf-8`，`Cache-Control: max-age=60`；正文 1 条记录，包含 `icaoId:"ZBAA"`、`reportTime:"2026-12-26T23:30:00.000Z"`、`temp`、`dewp`、`wdir`、`wspd`、`altim`、`rawOb:"METAR ZBAA 262330Z 18003MPS 150V230 CAVOK M08/M17 Q1022 NOSIG"`、`lat/lon`、`fltCat` 等。
  - 带 `Origin: https://tlrphotos.com` 请求时响应头**没有** `Access-Control-Allow-Origin`（与文档「不允许 CORS」一致）。空 `User-Agent` 时本轮仍返回 200，但仍应遵守官方指南设置自定义 UA。
- **许可不确定点**：页面未给出明确的数据再分发许可；作为美国联邦政府机构产品，通常认为美国政府作品不受版权保护，但 METAR 包含全球各国气象机构观测，国际数据的再分发条款未在本轮核实。若要展示原始 METAR，建议保留来源与观测时间，标明「仅供参考，不用于飞行决策」。
- **初判**：技术可行、无 Key、数据权威，但**必须由 Express 后端代理**（浏览器跨域会被 CORS 拦）；后端按 ICAO 做短缓存（如 60–300 秒，官方响应本身 `max-age=60`），公开端点加限流并校验 ICAO 四字码；上游 204（无数据）/429/超时均降级为隐藏天气卡，不阻断工具主功能。属于「可选的加分实时信息」，不是首版必备。

### 5.2 OpenSky Network REST API

来源：[OpenSky REST API 文档](https://openskynetwork.github.io/opensky-api/rest.html)。

- **认证**：文档写明 OpenSky 现在「exclusively supports the OAuth2 client credentials flow」，需在账户页创建 API client 获取 `client_id`/`client_secret`，换 Bearer token（30 分钟过期）；匿名仍可访问 `states/all` 但额度与能力受限（本轮匿名实测可返回 200，说明匿名未被完全关闭）。
- **额度**：匿名 400 credits/天；Standard 用户 4,000/天；活跃 feeder 8,000/天；Licensed 14,400/小时；`/states/*`、`/tracks/*`、`/flights/*` 三个独立桶。`states/all` 按 bbox 面积扣费：≤25 平方度或按序列号查询 1 credit，25–100 为 2，100–400 为 3，>400 或全球为 4；额度耗尽返回 `429` 并带 `X-Rate-Limit-Retry-After-Seconds`（[API Credits](https://openskynetwork.github.io/opensky-api/rest.html#api-credits)）。
- **匿名限制**：只能取最新状态向量，`time` 参数被忽略，时间分辨率 10 秒；认证用户可回看 1 小时，分辨率 5 秒（[Limitations](https://openskynetwork.github.io/opensky-api/rest.html#limitations)）。
- **实测**：`GET https://opensky-network.org/api/states/all?lamin=39.8&lomin=116.2&lamax=40.1&lomax=116.6` → `200`，响应 `{"time":1798328852,"states":null}`（该时刻该小范围无状态向量返回，`states` 可以为 null 是文档允许的）；响应头 `X-Rate-Limit-Remaining: 368`（接近匿名 400/天额度）；带 `Origin: https://tlrphotos.com` 请求时响应头为 `Access-Control-Allow-Origin: https://opensky-network.org`，**不是 `*`**——浏览器从我们域名直连会被 CORS 拦，需要后端代理。
- **能做什么/不能做什么**：`states/all` 给的是实时/近实时 ADS-B 位置状态向量（icao24、callsign、经纬度、高度、速度等），**不是**面向旅客的航班动态（计划/实际起降、延误、登机口、取消）。`flights/airport` 到达/出发航班由夜间批处理生成，只能查「前一天或更早」，且文档明确「Routes, ADS-C and MLAT data are currently not available through the REST API」；`tracks` 为实验性且仅 30 天内（[Flights by Airport](https://openskynetwork.github.io/opensky-api/rest.html#arrivals-by-airport)、[Track by Aircraft](https://openskynetwork.github.io/opensky-api/rest.html#track-by-aircraft)）。
- **初判**：**不建议**作为「航班动态 / 航班状态」工具的数据源；若未来做「天空上现在有哪些飞机」的雷达地图，可在后端代理 + 严格缓存与日额度预算下另案评估（还要重新确认 OAuth 账号、额度与数据使用条款）。

### 5.3 其他与综合建议

- **adsbdb 的 `/v0/callsign/{CALLSIGN}`** 可按航班呼号返回航线（航司+起降机场，部分含 midpoint），免费且现有上游已接入（[README](https://github.com/mrjackwills/adsbdb#get-routes)）；但它不是实时航班状态（无时刻、延误、取消），且 README 明确航线数据未经许可不得复制/并入其他数据库，所以也不适合作为「航班动态」数据源落库。
- **商业航班状态 API**（如 FlightAware AeroAPI、AviationStack、AirLabs 等）通常需要付费 Key、SLA 与再分发条款，本轮未做合同/价格核实，不在首版建议内。
- **综合初判**：六个候选工具中，太阳位置、镜头视场/距离、曝光速算、代码速查、EXIF 查看、UTC↔本地时间、上传前图片自检都可以做成**离线/纯前端 + 自有后端**，不依赖实时外部 API。外部实时数据建议作为二期可选增强：METAR 走后端代理+短缓存（低风险、无 Key）；OpenSky/航班动态首版不引入。

---

## 6. 时区：Intl / IANA 可用性与纯 UTC 偏移是否足够

### 6.1 目标浏览器与标准 API 可用性

- **`Intl.DateTimeFormat`**：MDN 标注 **Baseline Widely available，自 2017 年 9 月起跨浏览器可用**；构造函数的 `timeZone` 选项可接受任何 IANA 时区名（如 `UTC`、`America/New_York`、`Etc/GMT+8`），以及较新的偏移标识（如 `+01:00`；偏移标识属较新能力，若要兼容旧浏览器建议只用 IANA 名称）；`timeZoneName` 支持 `short`/`long`/`shortOffset`/`longOffset`/`shortGeneric`/`longGeneric`（[MDN DateTimeFormat](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat)、[MDN 构造函数 timeZone](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat#timezone)）。
- **`Intl.supportedValuesOf('timeZone')`**：MDN 标注 **Baseline 自 2022 年 3 月起**；返回实现支持的 IANA 标识列表（MDN 称常见使用超过 400 个标识）；可用于生成时区下拉框，旧浏览器需 feature-test（`typeof Intl.supportedValuesOf !== 'undefined'`）或内置静态列表（[MDN supportedValuesOf](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/supportedValuesOf)）。
- **本项目配置实测**：`tsconfig.app.json` 的 `target` 为 `es2023`、`lib` 为 `["ES2023","DOM"]`，未设更低兼容目标；仓库未见 `browserslist` 配置；因此以现代浏览器为目标是合理的，`Intl.DateTimeFormat` 无兼容障碍。`Intl.supportedValuesOf` 在 2022 年前的旧浏览器上可能不存在，需降级。
- **本机验证（Node 24.18，ICU 78.3）**：`Intl.DateTimeFormat().resolvedOptions().timeZone = Asia/Shanghai`；`Intl.supportedValuesOf('timeZone')` 返回 418 项，包含 `Asia/Shanghai` 与 `America/New_York`；用 `Asia/Shanghai` 格式化 `2026-12-27T00:30:00Z` 得到 `2026年12月27日星期日 GMT+8 08:30:00`。Node 与服务端只说明本机 ICU 能力，不等于所有浏览器，但可作为 API 行为佐证。

### 6.2 换算能力与局限

- **UTC → 指定 IANA 时区的当前/历史本地时间**：`new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Shanghai', ... }).format(date)` 会按该时区在该瞬间的实际规则（含夏令时）格式化，传入的 `Date` 是绝对 UTC 瞬间；同一瞬间用 `America/New_York` 与 `Asia/Shanghai` 会得到不同本地钟面（MDN 示例）。这是纯前端 UTC↔本地换算、太阳工具显示当地时间的基础，**不需要额外时区库**。
- **浏览器本地 ↔ UTC**：`Date` 本身以 UTC 毫秒存储；`Intl.DateTimeFormat(undefined, …)` 用运行时本地时区；输入框的 `datetime-local` 解析、展示可用 `Date` + Intl 组合完成。
- **纯 UTC 偏移算术何时够用**：如果工具只是「把 UTC 时间按用户选定的固定偏移（如 UTC+8）换算」，纯加减分钟完全够用，且无浏览器兼容问题；但若偏移对应真实地区/机场，则**不够**——夏令时（北半球夏季 UTC-4、冬季 UTC-5 等）、历史规则变更、半小时/45 分钟偏移、政治时区边界（如中国全境统一 UTC+8，不能按经度推）都会出错。此时必须用 IANA 时区（`Intl` 的 timeZone 或 IANA tzdata）而不是固定偏移。
- **注意 `Intl` 的能力边界**：`Intl.DateTimeFormat` 擅长「UTC 瞬间 → 某时区钟面字符串」，但**不直接提供**「某时区的本地墙钟时间 → UTC 瞬间」的反向解析（如用户输入 `2026-07-01 12:00` 且选择 `America/New_York`）；需要用 `formatToParts` 求偏移做两遍计算，或引入 Temporal/date-fns-tz 等；若产品只做「UTC ↔ 某地当前/给定瞬间的本地时间」展示，不涉及任意墙钟时间反解，则无需引入库。输入解析还要警惕浏览器对无时区日期字符串按本地时区解释的行为，统一按 UTC 解析（如 `Date.UTC(...)` 或带 `Z` 的 ISO）。
- **与太阳工具衔接**：SunCalc 返回绝对 UTC 瞬间，展示层用 `Intl.DateTimeFormat(..., { timeZone: zone })` 即可自动处理 DST；给 SunCalc `getTimes` 传 `utcOffset` 时应按所选日期该时区的实际偏移（分钟，东为正）传入，这样按当地日历日选事件；OurAirports 没有 IANA 时区字段，需要 UI 让用户选择时区或另加机场→时区映射（见 1.5）。

---

## 7. 主要风险与不确定点

1. **adsbdb 的数据许可与服务稳定性**：代码 MIT ≠ 数据开放；飞机数据来自 PlaneBase，航线数据明确不可复制/并入其他数据库；未找到独立服务条款。上游是单人维护的免费社区 API，无 SLA；本轮未压测其线上限速，阈值仅来自仓库源码与站点文案。公开工具页上线前建议确认许可/限流口径。
2. **数据集的许可与时效**：OpenFlights（ODbL）与 npow 镜像数据陈旧（上游 2017 年停更）；`ColtJD45` 机型 CSV 虽声明 MIT，但派生自 ICAO Doc 8643，底层权利未核实且停在 2025-08；`tar1090-db` 无 LICENSE、OpenSky aircraft database 明确 unlicensed；`flydenity` 停在 2020 年、准确率是自报值且数据许可未单独声明。以上都不能无保留地直接作为商用站点数据库发布。
3. **Wikipedia 未能直接验证**：本轮 `en.wikipedia.org` 连接超时（2026-12-27），未能读取注册号前缀/机型列表的具体内容与许可页原文；相关许可结论（CC BY-SA）为通行认知，落地前应另行核对。
4. **NOAA/SunCalc 精度声明的独立复测**：SunCalc 的 0.08°/15 秒、NOAA 的 1 分钟/10 分钟均为来源自述；本轮未做数值基准对比。大气条件、地形遮挡、高纬效应可能让实际观感偏离理论值，产品必须定位为估算/参考并处理极昼极夜 `null`。
5. **HEIC 跨浏览器行为**：exifr 只读取元数据，HEIC 预览取决于浏览器/系统；本轮未在目标浏览器实测，也未实测生产 Vite chunk 大小（体积为 dist 文件直接压缩测量，非构建产物）。
6. **实时 API 的生产可用性**：aviationweather.gov 与 OpenSky 在本机可访问，但未验证生产服务器出口、正式限流与 SLA；OpenSky 匿名额度实测剩余 368（接近 400/日上限），正式接入需 OAuth 凭据；aviationweather.gov 禁止 CORS，必须后端代理；国际 METAR 再分发许可未核实。
7. **时区**：OurAirports 无 IANA 时区字段；`Intl.supportedValuesOf` 在 2022 年前浏览器可能缺失；`Intl` 的时区数据随浏览器/ICU 版本更新，未来时区规则变更可能影响远期日期。任意「墙钟时间 → UTC」反解需要额外实现。
8. **现有机场表的小差异**：`airportData.ts` 注释写 1340 条，实测确为 1340 条元组，但其中 13 条 IATA 为空（仅 ICAO）；与 OurAirports 全量 join 时需同时兼容空 IATA 与 ICAO 主键。现有 1327 条非空 IATA/ICAO 的条目均可在全量 CSV 中命中。

---

## 8. 给规划阶段的初步建议（按投入/风险排序）

1. **先做低风险纯计算工具**：太阳位置/黄金时刻（SunCalc v2 或自研公式，纯前端按需加载）+ 镜头视场/距离、曝光速算（纯公式，本票未展开外部依赖）；把 OurAirports 经纬度在构建期回填进现有机场表或邻接坐标表，并让用户选择/确认 IANA 时区。
2. **EXIF 查看器与上传前自检**：复用已安装的 exifr（动态 import），支持 JPEG/PNG/TIFF/HEIC 元数据；对 HEIC 预览做降级提示；纯客户端解析保护隐私。
3. **UTC↔本地时间换算**：用 `Intl.DateTimeFormat` + IANA 时区，内置常用时区列表/`supportedValuesOf` 降级；UI 明确标注时区与 DST。
4. **代码速查分阶段**：机场 IATA/ICAO 继续用 OurAirports（Public Domain）；航司与机型若要发布，先决定是否接受 ODbL 合规或取得更明确授权的数据集（当前找到的 MIT 机型镜像和 ODbL 航司数据都有 freshness/许可 caveat）；注册号前缀首版暂缓，或做成带来源的人工小表。
5. **注册号 → 机型/航司**：公开工具页如要做，新增后端公开只读端点复用 `lookupAircraft` 缓存，叠加严格 IP 限流、负缓存、上游监控与免责声明；否则维持仅登录上传回显。
6. **实时数据二期再议**：METAR 可作为可选后端代理卡片（无 Key、短缓存）；OpenSky 不适合航班动态；航班状态/时刻商业 API 另行调研预算与合同。
