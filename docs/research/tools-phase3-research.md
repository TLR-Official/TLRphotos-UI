# 三期全站航空数据源深度调研：注册号前缀、机型、航司、机场与时区

- **调查日期**：2026-12-27（Asia/Shanghai）
- **关联**：GitHub issue [#27](https://github.com/TLR-Official/TLRphotos-UI/issues/27)（wayfinder research，属于 map #24）
- **用户补充指示（2026-12-27）**：明确接受「多数据源融合 / 回退」策略——可以同时用多个数据源，查到哪个用哪个；某个库没有就跳过、换另一个库。本文第 7 节按此单列融合与回退方案。
- **参考仓库**：`I:\\TLRphotos-UI-main`（只读，main @ `2a20641`，V4.18.0-beta，小工具箱一期已上线）
- **落盘分支**：`research/tools-phase3`（worktree `I:\\tlr-tools-research3`）
- **方法**：优先一手来源——实际下载 CSV / XLSX / npm 包与仓库文件、读取上游 README / LICENSE / 源码、调用 Wikimedia / Wikidata / GitHub / npm 接口、用 Node `Intl` 校验 IANA 时区；行数、字段填充率、字节数、gzip -9 除注明外均为 2026-12-27 在本机的实测。紧凑 JSON 体积是本项目自行序列化的结果，**不是 Vite 构建后的 chunk 字节**。Wikipedia 正文经 Wikimedia API 读取（页面版本随文列出），本文只做摘要与少量短引用。本文是工程可用性调研，**不构成法律意见**；许可结论以落地前法务/权利人复核为准。
- **与一期、二期的关系**：一期（`tools-data-sources.md`）与二期（`tools-phase2-research.md`）已确认的结论不再重查；本文只列本轮新增、修正与实测。二期已确认：OpenTravelData（OPTD）`optd_airlines.csv` 为 CC BY 4.0；ICAO Doc 8643 许可不明；Wikidata P229/P230 为 CC0；OpenFlights 为 ODbL 且 2017 停更；OurAirports 为 Public Domain。

## 结论速览

| 调研项 | 一句话结论 | 初判 |
|---|---|---|
| 1 注册号前缀 → 国家/地区 | **有比 Wikipedia 更干净的选择**：[marcaicart/aircraft-registration-format](https://github.com/marcaicart/aircraft-registration-format)（MIT，npm `0.1.4`，2026-12-23）内置 217 个国家/地区 + 3 个国际组织、759 个唯一前缀/规则（源自 flydenity，已手工修正 B/德国/加拿大/韩国等），抽取 `prefix→iso2` 约 **9.2 KB raw / 2.3 KB gzip9**；另有 [AviationShop/aircraft-registration-prefixes](https://github.com/AviationShop/aircraft-registration-prefixes)（**CC0 1.0**，但只有 176 个前缀，缺失 69 个现行前缀且会把 `PR/PT/PS/PU` 误判成 `P`，不宜单独用）。Wikipedia 现行表为 **CC BY-SA 4.0**（248 个前缀行 / 217 个国家或地区标签 / 清洗后 241 个唯一前缀，rev 1392749933，2026-12-21），可做人工核对或单独署名隔离，不建议直接混入 MIT 代码与数据。 | **推荐 marcaicart MIT 快照做本地前缀推断；CC0 表仅作对账/种子** |
| 2 机型代码全量（Doc 8643） | **没有新的、干净的全量替代**。新增查到两类可用补充：① **FAA Aircraft Characteristics Database**（美国 FAA，美国政府作品通常属公有领域；2024-10 版 XLSX 125,570 B，**388 行 / 388 个唯一 ICAO 代码**，字段含 `ICAO_Code/Manufacturer/Model_FAA`；覆盖现有表 31 条中的 29 条，缺 C919/C909；抽取三字段约 16.4 KB raw / 4.9 KB gzip9）；② OPTD `optd_aircraft.csv`（CC BY 4.0，但 **2022-08-26 后未更新**，仅 477 行 / 380 行有 ICAO / 229 个唯一值且含 `ZZZZ`、`0000`、`*` 脏值，**不足以当主力**）。Wikidata 本轮**未检索到 ICAO 机型代码属性**（B738 在 Boeing 737-800 条目里只是别名），CC0 不能直接当码表。现有 `ICAO_TYPE_NAMES` 实测 **31 条**（任务描述约 32 条），维护成本极低，继续保留为展示名首选；若想扩本地码表，可用 FAA ACD 388 条（标明「常见/在 NAS 运行机型」非全集）。 | **维持 31 条手工表；FAA ACD 可作可选扩充；全量仍不建议** |
| 3 航司数据加深 | OPTD `optd_airlines.csv` 实际有 20 列、1,738 行，按 `validity_from/validity_to` 解释 2026-12-27 活跃 **939 行**（唯一 IATA 902、唯一 ICAO 828）；**没有 country、callsign、website 列**（网站另在 `optd_airlines_websites.csv`，1,048 行）；联盟覆盖很低（活跃行 `alliance_code` 仅 79/939=8%，且有 1 行把日期 `2018-01-02` 填进联盟列）；`type` 仅 126/939(13%)；`alt_names` 896/939、`flt_freq` 553/939、`bases` 248/939。IATA 有 22 个码在活跃集各对应 2 条记录（如 LH 客运与货运）。Wikidata 有 P229 / P230 / **P432 callsign of airline** / P17 可补，但需 join 与消歧；不值得为「国家/呼号」先做重管线，按需用 adsbdb `/v0/airline/{code}` 或 Wikidata。 | **引入活跃 3 元表（27.7 KB raw / 10.9 KB gzip9）；国家/呼号暂缓** |
| 4 机场数据加深与时区 | **时区有开放许可解**：OPTD `optd_por_public.csv`（CC BY 4.0，含 GeoNames 数据）13,261,848 B、20,951 行，`timezone` 全部非空、398 个 IANA 名全部通过 `Intl` 校验。对现有 1,340 条机场，按 ICAO→IATA + 国家一致性校验命中 **1,329 条（99.2%）**（另 2 条 EH 西撒哈拉按 MA 特判；仅 11 条无 IATA 的 CN/HK/TW 通用/军用机场未命中，可用国家默认值补齐）。把时区并入现有元组：紧凑 JSON raw 110,154→132,685 B（+22.5 KB），gzip9 45,799→49,268 B（+3.5 KB）。OpenFlights 虽含 tz 字段但 ODbL 且旧、有错（1,212/1,340 命中；与 OPTD 共有的 1,209 条中 121 条不同，其中 5 条真实 UTC 偏移不同且 OPTD 均更正确）。OurAirports 全量 86,602 行；扩到 `scheduled_service=yes` 且带 IATA 的 4,135 条，紧凑 JSON 318,236 B raw / 123,911 B gzip9，含时区后 390,872 B / 132,624 B。 | **时区强烈建议加（黄金时刻工具直接受益）；全量 86,602 不必要，可按需扩到 4,135** |
| 5 其他全站航空数据 | 机型→制造商：FAA ACD（388）或 adsbdb 单条返回；OPTD aircraft 过旧。航司→国家：OPTD 无，Wikidata P17 / adsbdb 可补。**注册号→机型的公开离线全量表：没有**；adsbdb（PlaneBase）数据许可不明且不提供开放批量，OpenSky「unlicensed」，tar1090-db 无 LICENSE；`@squawk/icao-registry-data` 是 MIT 封装的 FAA ReleasableAircraft 美国快照（约 317,000 条、9.8 MB unpacked、2026-10-13），仅 N 号且是 make/model，不能覆盖全球。继续以 adsbdb 在线 + 90 天缓存为精确实体来源。 | **精确实体查询继续依赖 adsbdb；本地只做推断与名称翻译** |
| 6 与上传注册号回填结合 | 现状：`AircraftInfoCard` 仅在 `enabled`（已登录且非上传中）时请求需登录的 `/api/aircraft/lookup`；未登录/未命中/异常时不显示或只显示通用未收录文案；命中后仅当用户未手改且机型为空才回填 `aircraft_type`。可本地补的部分：① 注册号前缀→国家/地区（免登录、离线、adsbdb 未命中/超时也显示，文案标明「按前缀推断」）；② `icao_type`→展示名：现有 31 条已能覆盖主流机型，未知时后端已回退 adsbdb `type`/`icao_type`，扩到 FAA 388 只是锦上添花；③ 航司码→航司名可用 OPTD 活跃表做站内速查/候选，但上传页没有航司码字段，注册号本身推不出精确航司，离线无法替代 adsbdb；④ 顶层弹窗/后端 provider 链预留多源回退，但全球注册号精确实体目前没有第二个可用的开放许可源。 | **前缀国家 + 时区/名称翻译值得做；不承诺离线回填机型/航司** |
| 7 多源融合 / 回退（用户新指示） | 可行，且多数类别可「本地主源 → 本地补充 → 在线精查」分层回退。**唯一键对齐 + 字段级来源标记 + 冲突不静默覆盖**是三条底线：前缀推断与 adsbdb 精确实体解释不同时同时标注；IATA 重码展示候选；时区按 ICAO 优先、IATA 需国家一致；机型展示名以手工表覆盖为准。详细分源链、对齐键、冲突取舍见第 7 节。 | **可行；静态类目高可行，精确实体类受上游许可限制** |

---

## 1. 注册号前缀 → 国家/地区

### 1.1 候选数据源对比（2026-12-27 实测 / 核对）

| 数据源 | 许可 | 规模（实测） | 新鲜度 | 体积（实测） | 评价 |
|---|---|---|---|---|---|
| [Wikipedia: List of aircraft registration prefixes](https://en.wikipedia.org/wiki/List_of_aircraft_registration_prefixes)（本轮经 [Wikimedia API](https://api.wikimedia.org/core/v1/wikipedia/en/page/List_of_aircraft_registration_prefixes) 读取） | **CC BY-SA 4.0**（API `license` 字段明示；[许可全文](https://creativecommons.org/licenses/by-sa/4.0/)） | 现行分配表 **248 个前缀行、217 个国家/地区标签、241 个唯一前缀**（清洗后）；另有 Retired allocations 142 行、Pre-1928 allocations 74 行 | rev `1392749933`，2026-12-21T22:46:05Z；页面自带「More citations needed」 | 落盘 JSON 83,434 B；wikitext 79,187 字符；渲染 HTML 710,957 B（2026-12-27 抓取）；抽出 241 条 `prefix→国家名` 紧凑 JSON 4,797 B raw / 2,075 B gzip9 | 覆盖最全、更新活跃；但 CC BY-SA 的署名 + 相同方式共享义务对 MIT 仓库不友好，且表内混有别名、历史/属地/军事标记，需清洗；**只建议人工核对，不建议直接打包** |
| [AviationShop/aircraft-registration-prefixes](https://github.com/AviationShop/aircraft-registration-prefixes) | 仓库 `LICENSE`：**CC0 1.0 Universal**（README 同述）；自述整理自公开 ICAO nationality marks | **176 个前缀**（CSV 176 数据行 + 表头）；`prefix,country` 两列；无 ISO 代码、无歧义说明 | 创建与最后推送均为 **2026-06-18**；1 star；未见后续更新/版本 | CSV 2,557 B；JSON 9,761 B；紧凑 `prefix→country` 3,248 B raw / 1,548 B gzip9 | 许可最干净、结构最简单；但覆盖缺口大：相对 Wikipedia 现行表缺 **69 个前缀**（含 `PT/PR/PS/PU` 巴西、`RF` 俄罗斯、`B-H/B-K/B-L` 香港、`B-M` 澳门、`M` 马恩岛、`2` 根西、`VP-A/C/F/G/L/M`、`EJ`、`UP`、`A8`、`4W`、`ZK` 有但 `ZL/ZM` 缺等）；直接最长前缀匹配会把 `PR/PT/PS/PU-*` 判成 `P`（朝鲜）、`ZM-*` 判成 `Z`（津巴布韦）。**只能当种子/对账，不能单独上线** |
| [marcaicart/aircraft-registration-format](https://github.com/marcaicart/aircraft-registration-format)（npm [`aircraft-registration-format@0.1.4`](https://www.npmjs.com/package/aircraft-registration-format)） | 仓库 `LICENSE`：**MIT**（Copyright 2026 Marc Aicart）；`NOTICE.md` 明示数据由 flydenity（MIT）派生并「used under the MIT License」，允许手工修正；仓库 `docs/data-notes.md` 记录 B/德国/加拿大/津巴布韦/韩国/阿尔及利亚/瑞士等修正 | 生成物 `src/data/registrations.json`：**220 条 = 217 个国家/地区 + 3 个组织（ICAO `4Y`、UN `4U`、WMO `C7`）**；国家条目共 **759 个唯一前缀/规则**（含 ITU 分配块、属地子系列、带连字符前缀如 `B-H`、`VP-B`、`F-OD`、`OY-H`）；每国带 `iso2/iso3/noHyphen` | npm `0.1.4` 修改于 **2026-12-23**，包创建 2026-08-19；上游 flydenity 最后推送 2020-12-29；作者自测含回归用例 | npm unpacked **91,786 B**；`registrations.json` 40,800 B；抽取紧凑 `prefix→iso2`（759 条）**9,212 B raw / 2,306 B gzip9**；`prefix→[iso2,英文名]` 17,656 B raw / 4,145 B gzip9 | **当前最合适的本地主源**：MIT、带 ISO2、带消歧规则、数据比 2020 上游新。注意它是 `0.1.x` 个人新包（1 star），本轮核对了仓库/LICENSE/NOTICE/data-notes/生成数据并自做前缀匹配测试，**未实际运行 npm 包的 `formatRegistration()`**；它给的是 ITU 分配块 + 规则，不是「涂在机身上的现行 mark」全集，需按包内规则（最长前缀 + `PREFERRED_ENTITY` / `resolveBPrefix` / `noHyphen`）使用，不能把 759 条当简单前缀表 |
| [Collen-Roller/flydenity](https://github.com/Collen-Roller/flydenity)（标记兼容层来源） | 仓库 `LICENSE.md`：**MIT**（Copyright 2020 Collen Roller）；README 自述数据采集自 Wikipedia、ITU 等公开来源 | **408 条正则、217 个国家/地区**；含 `iso codes`、`callsign`、`suffix`、`regex`、`icao24bit_from/to`；另有 2 条组织正则 | 最后推送 **2020-12-29**；README 自报在 25 万个 FlightRadar24 尾号上约 **98%** 匹配率（自报，本轮未复现） | `processed_itu_countries.csv` 30,800 B；`processed_itu_countries_regex.csv` 61,526 B；`processed_itu_organizations*.csv` 210 / 415 B | 上游已停更；要用于 TS 需清洗/移植正则或取前缀；对 2020 后新变化（如 Eswatini `3DC`、南苏丹 `Z8` 等）依赖 marcaicart 的手工补充。数据来源含 Wikipedia，MIT 声明来自汇编作者，底层事实性数据的许可仍有讨论空间（非法律意见） |
| [Wikidata P2986 «aircraft registration prefix»](https://www.wikidata.org/wiki/Property:P2986) | **CC0** | SPARQL 计数（2026-12-27）：**32 个 item、48 条陈述、46 个不同前缀值** | 社区维护 | 需自行抽取 | 太稀疏，无法单用；可作个别国家核对 |

### 1.2 Wikipedia 列表能不能用？

- **事实层面可用、许可层面要隔离**：页面为 CC BY-SA 4.0，直接摘录表格做衍生表通常要署名 + 以相同许可共享；本仓库根为 MIT，若把表并入 MIT 代码/数据会造成许可混杂。页面还明确有来源标注/引用维护问题（`More citations needed`），且「Current allocations」里混有非现行/军事/仅属地/历史注释（本轮清洗时遇到 `EC plus national emblem`、`RF [f]`、`INSEE code` 等 7 类非纯前缀单元格，已剔除/归一）。
- **规模并不大**：全国/地区现行标记约 **241 个唯一前缀**；单看「前缀 → 国家/地区」只是几百个事实条目。若产品/法务接受，可把该表单独放一个带 CC BY-SA 4.0 声明与来源链接的数据文件，并注明修改；但更省事的路线是直接用 MIT 的 marcaicart 快照或 CC0 的 AviationShop 起点自建。**建议**：Wikipedia 作为人工核对基准，不进构建产物。
- 访问说明：本机直连 `en.wikipedia.org` 超时、`web_fetch` 被 SSRF 拦截；经 `api.wikimedia.org` 的 page endpoint 可以读到 JSON/wikitext/HTML（HTML 一次连接重置后重试成功）。`license`、`latest` 字段取自 API 响应。

### 1.3 自建规模、体积与价值估算

- **规模**：现行民用注册标记约 240 条（Wikipedia 241 / marcaicart 覆盖 217 个国家地区）；若把属地、特别行政区、属地子系列、带连字符规则、ITU 分配块全部纳入，marcaicart 为 **759 条 / 220 实体**；若只做「常见/大区」小表，CC0 的 176 条可直接起步但需补齐 65+ 个现行前缀才不误判。
- **体积**：`prefix→iso2` 759 条紧凑 JSON **9,212 B raw / 2,306 B gzip9**；`prefix→[iso2, 英文名]` 17,656 B raw / 4,145 B gzip9；若只存 ISO2，中文展示可用浏览器内置 `Intl.DisplayNames(['zh-CN'],{type:'region'})`（实测 `CN→中国`、`HK→中国香港特别行政区`、`MO→中国澳门特别行政区`、`IM→马恩岛`、`GG→根西岛`、`XK→科索沃`、`SZ→斯威士兰`；后两者/`AN` 等老代码需注意显示差异），无需再打包国家中文名表。若需要老浏览器兜底，另加约 200 条 ISO2→中文短名（约 3–5 KB raw，未单独精确测量）。
- **歧义处理（必须做，否则会误判）**：
  - `B` 同时是中国（`B-0000` 至 `B-9999`、`B-000A` 至 `B-99ZZ` 等）与台湾（`B-` + 5 位数字，如 `B-18701`）；`B-H/B-K/B-L` 是香港、`B-M` 是澳门（最长前缀优先，但纯 `B` 需按后缀形状判断，marcaicart 的 `resolveBPrefix` 即如此）。
  - `HB` 瑞士/列支敦士登共用，marcaicart 判定为瑞士（列支敦士登无独立民航当局）；`2` 根西、`M` 马恩岛、`OY-H` 法罗/格陵兰（marcaicart 取法罗）等需固定偏好；`VQ-C`（开曼）在 Wikipedia 有、marcaicart 本轮数据中未见，属可补的小缺口。
  - 军机、临时注册、滑翔机、历史前缀（如 `CCCP`、`CF-` 旧制）不在民用现行表；`D-2345`（德国滑翔机数字）与安哥拉 `D2-345`、`Z-WPA` 与巴西 `ZW-PA` 等字符串天然冲突，只能按规则取一并提示「仅供参考」。
- **价值**：对上传回填价值**高**——免登录、离线、零上游成本，能在 `adsbdb` 未命中/超时/匿名时至少给出「注册地（按前缀推断）」；对「注册号速查」工具可先本机给国家再等 adsbdb 精查；对全站内容可做国家/地区筛选取值（但注意：**它推断的是注册国，不是拍摄地/运营人国籍**，文案要写清）。

---

## 2. 机型代码全量（ICAO Doc 8643）

### 2.1 许可现状（复核二期结论）

- **Doc 8643 官方仍无开放许可**：官方查询页数据接口 `POST https://doc8643.icao.int/external/aircrafttypes` 可达（二期 2026-12-27 实测 7,262 行 / 2,615 个唯一 Designator，响应无许可声明）；官方出版物 [ICAO Store: Doc 8643](https://store.icao.int/en/aircraft-type-designators-doc-8643) 为付费商品（二期见标价 USD 371）；[ICAO Doc 8643 页面](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators) 仍有人机校验。**api 可达 ≠ 可再分发**。
- **MIT 镜像只覆盖代码**：`tedtop/icao-aircraft-types`（7,261 行 / 2,614 个 designator，数据抓自 DOC8643 接口，README 自己提醒查 ICAO 条款）、`ColtJD45/icao-aircraft-designator-list`（7,388 行 / 2,688 个，2025-08-19 止）都是「代码 MIT + 数据来自 ICAO 无明示许可」。
- **结论不变**：没有核实到可无保留随 MIT 产品分发的 Doc 8643 全量开放数据。

### 2.2 本轮新核实的开放/半开放补充

| 数据源 | 许可 | 规模与字段（实测） | 新鲜度 | 体积 | 能否当码表 |
|---|---|---|---|---|---|
| [OPTD `optd_aircraft.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_aircraft.csv) | **CC BY 4.0**（OPTD 根 README Licensing；文件在 `opentraveldata/` 受 OPTD 维护） | **477 行 / 477 个唯一 IATA 机型码**；列：`iata_code, manufacturer, model, iata_group, iata_category, icao_code, nb_engines, aircraft_type`；`icao_code` 非空 **380 行 / 229 个唯一值**，其中含 `*`(29 行)、`ZZZZ`(12 行)、`0000`(7 行)、`DC10/A310` 等多行共享；`A359` 的 icao_code 还是 `ZZZZ`，无 `C919`、`C909`、`A35K`、`AT76` 等；`manufacturer` 473 行、`nb_engines` 355 行、`aircraft_type` 374 行 | 文件最后提交 **2022-08-26**（GitHub API commits），明显滞后 | 文件 **19,312 B** | **不能**当全量/现行码表；只可当历史或补充对照（IATA 机型码 → 名称/制造商/ICAO 旧映射） |
| [FAA Aircraft Characteristics Database (ACD)](https://www.faa.gov/airports/engineering/aircraft_char_database) / [Aircraft Characteristics (October 2024) 数据](https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data) | 美国联邦政府作品，通常不受版权保护（17 U.S.C. §105，**非法律意见**；落地前核对 FAA 网站条款与是否含第三方素材）；页面称数据「aligns with ICAO-aircraft type designators … per FAA Order 7360.1」 | 下载 XLSX **125,570 B**；`ACD_Data` **389 行 × 56 列**（表头 1 + 数据 **388 行**，`ICAO_Code` 388 个非空且 388 个唯一、均形如 2–5 位大写字母数字）；字段含 `ICAO_Code, FAA_Designator, Manufacturer, Model_FAA, Model_BADA, Physical_Class_Engine, Num_Engines, AAC, ADG, TDG, Approach_Speed_*` 等；`Manufacturer` 90 个唯一值；`Physical_Class_Engine`：Jet 185 / Piston 129 / Turboprop 73 / Turboshaft 1；现有 31 条中覆盖 **29 条**（缺 `C919`、`C909`）；含 `C172`、`B38M`、`B77W`、`A20N`、`A359`、`A35K`、`E190`、`CRJ9`、`AT76`、`DH8D` 等；与 OPTD 合法 designator 交集 145 | 数据标题 October 2024；页面 Last updated 2025-01-07；非全量、偏美国 NAS 运行机型（大量通用航空/公务机如 `A10`、`AA5`、`ASTR`） | 抽取 `[ICAO, Manufacturer, Model_FAA]` 紧凑 JSON **16,396 B raw / 4,879 B gzip9** | **可作「常见/在 NAS 运行机型」子集**，不可称 Doc 8643 全集；`Model_FAA` 字符串需清洗（如 `Airbus 350-900`、`canadair CRJ-900`、`DeHavilland Canada 8/DHC8-400`、全大写厂商名），且已含厂商前缀，不能直接套现有 `manufacturer + model` 拼接否则重复 |
| [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing) 机型条目 | **CC0** | **本轮未检索到 ICAO aircraft type designator 属性**：用 SPARQL 枚举 `wikibase:Property` 英文 label/description 含 `aircraft` / `ICAO` / `type designator` 的结果只有 P426 注册号、P2986 注册号前缀、P230 航司 ICAO、P239 机场 ICAO、P14165 ICAO 24-bit 地址等，**未发现机型 designator 属性**；实测 `Boeing 737-800`（[Q12476717](https://www.wikidata.org/wiki/Q12476717)）19 条 claims 内没有任何 ICAO 码字符串，`B738`/`738` 只是英文 alias；`Airbus A320neo`（Q58022928）搜索可由 `A20N` 命中但同样只是搜索/别名层面 | 实时 | 不适用 | **不能当机型码表**。别名匹配无法保证覆盖（同义名、变体、多值、重名道路/地名也会命中，如 `B738 road`），且需全量 dump/人工对齐；最多人工核对个别机型名称/制造商（P176） |
| OpenFlights `planes.dat`（复核） | **ODbL 1.0 + DbCL 1.0** | 一期：246 行、带 ICAO 232 行；最后改动 2017 年；派生自 Wikipedia | 停更 | 8,331 B | 覆盖太小，不建议 |

> 说明：本轮未再爬取全部 npm/PyPI 的机型包；`aircraft-registration-format` 只做注册号国家识别，不含机型；`@squawk` 是美国注册号→make/model，不含 ICAO designator（见第 5 节）。因此「无新增干净全量替代」的结论覆盖了官方渠道、OPTD、FAA、Wikidata 与已有镜像。

### 2.3 现有 31 条手工表的代价与建议

- **精确现状**：`backend/src/services/aircraftLookupService.ts` 的 `ICAO_TYPE_NAMES` 实测 **31 个键**（B738、B739、B38M、B39M、B744、B748、B752、B763、B772、B773、B77W、B788、B789、B78X、A319、A320、A321、A20N、A21N、A332、A333、A343、A359、A35K、A388、E190、CRJ9、AT76、DH8D、C919、C909）。任务描述中的「约 32 条」与代码实测差 1 条，以代码为准。
- **命中与兜底逻辑**：`buildAircraftTypeLabel(manufacturer, icaoType, rawType)` 为 `model = ICAO_TYPE_NAMES[icaoType] || rawType || icaoType`，有厂商时拼 `${manufacturer} ${model}`。所以未收录的 ICAO 码**不会空白**，仍显示 adsbdb 的 `type`（如 "A380 841"）或代码；手工表真正的作用是把常见码翻成更友好的型号（B77W→777-300ER）。
- **维护代价**：极低。机型码高度稳定；31 条纯静态、零许可风险、零依赖；新增机型（如 C919/C909、新 A350/777X 变体）偶尔手补即可，一个季度检查一次足够。若扩展为本地「机型码速查」工具，可加 FAA ACD 388 条（清洗后 16.4 KB raw / 4.9 KB gzip9），手动保留 C919/C909 等不在 FAA 表的条目，并在 UI/文档标明「常见机型子集，非 ICAO Doc 8643 全集，以官方为准」；**不要**把 MIT 镜像整表当作已许可数据打包。全量官方数据仍建议走 ICAO 授权/采购评估。

---

## 3. 航司数据加深

### 3.1 OPTD `optd_airlines.csv` 实际字段与质量

来源：[`optd_airlines.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airlines.csv)、[`optd_airlines_websites.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airlines_websites.csv)、[`optd_airline_alliance_membership.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airline_alliance_membership.csv)、[`optd_airline_best_known_so_far.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airline_best_known_so_far.csv)、[OPTD data README](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/README.md)。文件 282,282 B（与二期一致），**列名是 `2char_code` / `3char_code` 等，不是 `iata_code`/`icao_code`**；按 `validity_from ≤ 2026-12-27 ≤ validity_to`（空值视为无界）实测 **1,738 行，活跃 939 行**（二期口径一致：活跃 IATA 924 行 / 902 唯一，ICAO 828 行 / 828 唯一，两者都有 815 行；空 3 字码 111 行、空 2 字码 15 行）。

| 字段 | 全部 1,738 行填充 | 活跃 939 行填充 | 说明/质量 |
|---|---|---|---|
| `pk` / `name` / `key` / `version` | 100% | 100% / 939 | `key` 1,737/1,738（全部） |
| `validity_from` / `validity_to` | 71% / 46% | 613 / 0（活跃行都无 `validity_to`） | 以日期窗口定义「活跃」；不是实时运营状态 |
| `2char_code` / `3char_code` | 1,704 / 1,515 | 924 / 828（唯一 902 / 828） | **活跃集 22 个 IATA 码各 2 行**（`1I,2A,6L,8V,9G,BZ,CB,CS,DH,EJ,EO,K4,LH,Q9,U5,UJ,W1,WV,X6,XL,XU,ZP`）；如 `LH` 同时是 Lufthansa Cargo(`GEC`) 与 Lufthansa(`DLH`)，`CA` 仅 Air China(`CCA`)。3 字码活跃集无重复 |
| `num_code` | 1,612 | 855 | 数字代码，航司/航班号相关，非重点 |
| `name2` | 256 | 153 | 旧名/别称（如 Wingo←AeroRepública） |
| `alliance_code` / `alliance_status` | 88 / 92 | **79 / 80（约 8–9%）** | 值：Star Alliance 28、OneWorld 28、Skyteam 22；status：Member 60、Affiliate 19、Connecting Partner 1；**有 1 行脏值：Buzz 的 `alliance_code='2018-01-02'`** |
| `type` | 185 | **126（13%）** | 活跃值：C 40、G 30、P 29、R 11、T 9、PT/PC/F 各 2、CT 1；多数为空，不宜作严格航司分类 |
| `wiki_link` | 1,206 | 603 | 可用于补名称/核对 |
| `flt_freq` | 675 | 553（全部为数字） | 航班频次，不是核心码表字段 |
| `alt_names` | 1,678 | 896 | 多语言/历史别名串（如 `Air ACT` 多条）；可做站内搜索补充 |
| `bases` | 554 | 248 | 枢纽机场代码串（`FRA=LEJ` 等），覆盖低 |
| `parent_pk_list` / `successor_pk_list` | 13 / 17 | 9 / 0 | 极少 |
| `env_id` | 398 | 0 | 活跃行为空；全部行中仅历史/环境标识 |

- **没有的字段**：`country`/国家代码、`callsign`/呼号、`website` 都不在 `optd_airlines.csv`，也不在 `optd_airline_best_known_so_far.csv`（1,338 行，列为前者去掉 `flt_freq` 的子集）。网站另见 `optd_airlines_websites.csv`（1,048 行，列 `pk, 2char_code, name, website`；非活跃过滤未做，部分可能历史）。联盟成员另见 `optd_airline_alliance_membership.csv`（124 行，列 `alliance_name, alliance_type, airline_iata_code_2c, airline_name, from_date, to_date, env_id`；含 2017 年已退出的 Niki 等历史记录，按日期过滤后 2026-12-27 有效 83 行）。所以**国家与呼号必须另找来源**；`optd_airlines.csv` 自带的联盟字段覆盖又太低且有脏值，不建议作为联盟筛选依据。
- **体积（本项目紧凑 JSON）**：活跃 `[2char,3char,name]` **27,701 B raw / 10,877 B gzip9**（二期 27,654 B 的微差来自序列化/版本瞬间，量级一致）；加联盟两列 34,636 B / 11,393 B；加 `alt_names` 59,457 B / 20,304 B。文件 `optd_airlines.csv` 仍为 282,282 B，仓库 `pushed_at` 2026-12-19（最近提交 2026-12-19 合并 GeoNames 更新）。

### 3.2 Wikidata、adsbdb 能否补全国家/呼号？

- **Wikidata 有对应属性**：[P229 IATA airline designator](https://www.wikidata.org/wiki/Property:P229)、[P230 ICAO airline designator](https://www.wikidata.org/wiki/Property:P230)（二期计数：2,908 / 3,633 个条目，两者都有 2,634）；本轮确认还有 [**P432 callsign of airline**](https://www.wikidata.org/wiki/Property:P432)（radio callsign）与 [P17 country](https://www.wikidata.org/wiki/Property:P17)。**注意**：本轮尝试用复杂 SPARQL 一次统计 P229/P230 条目中同时有 P432/P17 的覆盖比例时查询超时/HTTP 500，**该覆盖数字未测得**；仅确认属性存在，需后续用简单查询或 dump 统计。P17 是航司所属国家/总部所在国（可能与注册国/主要运营国不同），P432 是无线电呼号，都是事实字段，CC0 可随取随用。
- **adsbdb 在线**：一期实测 `GET https://api.adsbdb.com/v0/airline/CA` 返回 3 条（Air China、Air China Cargo、Dalian Airlines），`/v0/airline/CCA` 返回 Air China；字段含 `name, icao, iata, country, country_iso, callsign`。它能补国家、呼号，但**IATA 可能一对多**（CA 三候选、LH 客货两行），UI 必须展示候选；数据许可与服务条款不确定（一期/二期已记录：软件 MIT，飞机数据来自 PlaneBase，不能当开放数据批量导出）。
- **值不值得引入国家/呼号？**
  - 航司**国家**：做国旗/按国家浏览航司时有价值，但 OPTD 不提供，需从 Wikidata/adsbdb 另拉，且 902 条活跃记录的量对这个功能收益一般；建议只做**按需在线**（点开航司详情调 adsbdb）或后续用 Wikidata 批量补一次并标来源，不列入首版。
  - **呼号**：航空摄影/铁路/汽车社区用户主要认航司名与 IATA/ICAO 码，呼号查询需求低；Wikidata P432 覆盖未知，adsbdb 单查即可。**暂缓**。
  - **联盟**：字段稀疏且脏，不做筛选；若展示可用 `optd_airline_alliance_membership.csv` 按日期过滤（83 条有效）对照，并标注来源/日期——优先级低。
  - **建议首版**：只用 OPTD 活跃三/四元组（活跃 939 行，唯一 IATA 902、唯一 ICAO 828；保留重复 IATA 的候选展示），体积约 28 KB raw / 11 KB gzip9；`alt_names` 可选加（+31.8 KB raw / +9.4 KB gzip9）用于搜索别名。

---

## 4. 机场数据加深与时区

### 4.1 OurAirports 全量 vs 现有 1,340 条

- 来源：[OurAirports data](https://ourairports.com/data/)、[davidmegginson/ourairports-data](https://github.com/davidmegginson/ourairports-data)、[Data Dictionary](https://ourairports.com/help/data-dictionary.html)。许可 Public Domain、每夜更新；无 IANA 时区列。本轮重新下载 `airports.csv`：**12,793,378 B**，表头 19 列（`id, ident, type, name, latitude_deg, longitude_deg, elevation_ft, continent, iso_country, iso_region, municipality, scheduled_service, icao_code, iata_code, gps_code, local_code, home_link, wikipedia_link, keywords`），8 位字段等与一期一致。按一期/本轮统计：**86,602 行**；`type`：small_airport 42,787、heliport 23,395、closed 13,790、medium_airport 4,116、seaplane_base 1,281、large_airport 1,171、balloonport 62；`scheduled_service=yes` **4,342**；带 IATA **9,056**；large+medium **5,287**；scheduled+IATA **4,135**；中国 790 条（large/medium 334）。
- 现有 `src/shared/airportData.ts`：V4.18.0 已含经纬度，1,340 条元组 `[IATA, ICAO, 名称, 城市, 国家代码, 纬度, 经度]`，文件头注明 OurAirports Public Domain 裁剪；覆盖中国大/中型机场与全球开通定期航班的大型机场。**上传页机场识别（`AirportLookupCard`/`airportLookup.ts`）与黄金时刻工具都直接读它，无需换源。**
- **是否扩表**：现有 1,340 条已覆盖主要枢纽；全量 86,602 包含大量 heliport、closed、小机场、军用/通用机场，全量直接进前端不划算（一期：完整 CSV gzip9 约 3.79 MB）。若考虑更全的定期航班机场，候选是 scheduled+IATA 的 **4,135 条**：本项目紧凑 JSON 7 元组（IATA, ICAO, name, city, ISO2, lat 4 位, lon 4 位）**318,236 B raw / 123,911 B gzip9**；加时区 8 元组 **390,872 B raw / 132,624 B gzip9**（二期/一期估算与语义一致）。相对现有 1,340 条紧凑 JSON 110,154 B / 45,799 B，扩到 4,135 会多约 208 KB raw / 78 KB gzip9；是否值得取决于产品是否要做更小的区域性机场 / 冷门机场。建议：**上传机场识别继续用现有表；若要做更全的机场检索/黄金时刻，可按需懒加载 4,135 条版本（保持动态 import，不进首屏主包）**。本次未计算 Vite 构建后 chunk 大小，落地前应以实际构建测量复核。

### 4.2 机场 → IANA 时区：候选数据源

| 数据源 | 许可 | 规模/字段（实测） | 覆盖与质量 | 体积 | 结论 |
|---|---|---|---|---|---|
| [OPTD `optd_por_public.csv`](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_por_public.csv)（[OPTD 根 README Licensing](https://github.com/opentraveldata/opentraveldata#licensing)） | **CC BY 4.0**（OPTD curated/generated；文件由 OPTD 整合 GeoNames 更新，含 GeoNames 数据，GeoNames 亦 CC BY 4.0、需署名；建议同时署名 OPTD 与 GeoNames 并注明裁剪/修改） | 下载文件 **13,261,848 B**、**20,951 行 × 51 列**；`timezone` 全部非空、**398 个唯一 IANA 名**（Node `Intl.DateTimeFormat` 全部可解析）；`fcode=AIRP` **8,869 行**（唯一 IATA 8,733、唯一 ICAO 7,670；全部带时区）；字段含 `iata_code, icao_code, name, latitude, longitude, country_code, adm1_name_utf, city_code_list, timezone, ...`；最近提交 2026-12-19；`optd_por_tz.csv` 仅 11.7 KB 是给无 GeoNames ID 的 POR 的补充，不适合当主表；`optd_tz_light.csv` 只是国家→单一 tz（4.6 KB，2016 更新），多时区国家不可靠 | **最佳**。对现有 1,340 条：ICAO 命中 1,298 + IATA(国家一致)命中 29 = **1,327**；另 `EUN`/`VIL` 两条 OurAirports 国家 `EH` 而 OPTD 为 `MA`（西撒哈拉 vs 摩洛哥），时区 `Africa/Casablanca` 正确，特判后 **1,329/1,340 = 99.2%**；未命中 11 条全是无 IATA 的 CN/HK/TW 小机场/军用机场（`ZBBB,ZBLX,ZBNJ,ZSTZ,ZWML,ZYSY,ZYYY,VHSK,RCAY,RCQS,RCSQ`），CN/HK/TW 国家默认规则可补齐 | 只需抽取 `ICAO→tz` 映射：现有 1,329 对紧凑 JSON **34,460 B raw / 6,842 B gzip9**；或并入现有元组 +22,531 B raw / +3,469 B gzip9 | **推荐主源**（注意 CN 特例，见 4.3） |
| [OpenFlights `airports.dat`](https://github.com/jpatokal/openflights/blob/master/data/airports.dat)（[数据说明](https://openflights.org/data.php)） | **ODbL 1.0 + DbCL 1.0**（需署名 + 衍生库同许可；代码/数据混用风险） | 1,127,225 B；7,698 行；带 ICAO 7,697；`tzdb` 列非空 6,676；列含 IANA 时区（第 12 列） | 现有 1,340 条命中 **1,212**；与 OPTD 共有的 1,209 条中一致 1,088、不同 121；按 2026-01/07 两个日期比 UTC 偏移：**116 条是旧别名或同偏移规则**（如 `America/Buenos_Aires` vs `America/Argentina/Buenos_Aires`、`Asia/Calcutta` vs `Asia/Kolkata`），**5 条为真实偏移不同且 OPTD 更符合现行 IANA**（PUQ 蓬塔阿雷纳斯、URC 乌鲁木齐、SUI 苏呼米、CJS 华雷斯城、CUU 奇瓦瓦）；另发现 OpenFlights 把墨尔本/霍巴特时区标签互换（同为 UTC+10/+11 所以偏移比对未列为差异，但 IANA 标签错）；仅补上 OPTD 未命中的 4 条（VHSK、RCAY、RCQS、RCSQ） | 完整文件约 1.1 MB；未单独抽 tz 映射 | **不建议**：旧、有错、ODbL 义务；11 条缺口用国家默认/人工即可补，无需引入 ODbL |
| [GeoNames](https://www.geonames.org/export/) 机场包 | CC BY（需署名，可商用；[Terms](https://www.geonames.org/export/)） | 过去常用的 `https://download.geonames.org/export/airports/airports.zip` 与 `/export/dump/airports.zip` 本轮实测均 **HTTP 404**；官网导出页现只列 `allCountries.zip`/各国 zip 与 `dump/readme.txt`，dump 目录列表也无 airports 文件 | 未下载/未测；OPTD POR 已整合 GeoNames 的时区/坐标，可视为间接使用 | — | 无独立机场包可拉，不另评估；如用需从完整 dump 抽取（体积大、不划算） |
| [timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder)（最新 release `2026f`，2026-11-01） | 仓库代码 **MIT**；数据由 OSM 衍生、受 **ODbL** 约束（[仓库](https://github.com/evansiroky/timezone-boundary-builder)） | 全球多边形；release 资产：`timezones-now.geojson.zip` **23.9 MiB**、`timezones.geojson.zip` **49.6 MiB**、`timezones.shapefile.zip` 79.2 MiB、`input-data.zip` 66.4 MiB | 做「任意经纬度 → IANA」最通用，但需要空间索引/点在多边形；对机场场景杀鸡用牛刀，且 ODbL | 数十 MiB 起 | **仅当未来要做 EXIF GPS 坐标→时区时再评估**；机场时区用 OPTD 足够 |
| OPTD `optd_por_tz.csv` / `optd_tz_light.csv` | CC BY 4.0 | 11,721 B / 4,633 B | 前者是缺少 GeoNames ID 的 POR 的补充清单（数据 README 说不再扩展、会逐步清零）；后者 2016 更新、一国一 tz | 小 | 不作主源 |

### 4.3 覆盖、冲突与落地规则（实测）

- **匹配策略必须是「ICAO 优先 + IATA 回退 + 国家一致性校验」**：对现有 1,340 条，ICAO 命中 1,298、IATA 命中 29；若不做国家校验，全量 OurAirports 的中国小机场里有 6 条因 IATA 与他国机场重码（如 `DWS`、`PFA`、`YEH`、`OTO`、`YGA`）被配成 America/New_York、America/Anchorage、Asia/Tehran、America/Denver、America/Montreal 等；加校验后这些错误全部消失（或回退到正确国家行）。全量 86,602 行上不加校验命中 9,192 条（10.6%）；加校验后 `scheduled_service=yes` 4,342 条中命中 4,129（ICAO 3,844 + IATA 285，6 条国家码冲突/未命中），`scheduled+IATA` 4,135 条：不加校验 4,135/4,135，校验后 4,129（3,844 ICAO + 285 IATA，6 条冲突）；带 IATA 全量 9,050/9,056 可不加校验命中 99.9%；large+medium 不加校验 4,619/5,287（87.4%）；scheduled 4,142/4,342（95.4%）。总体：**机场越大越全；小机场/直升机场不要期望 GeoNames/OPTD 覆盖**。
- **中国时区特例**：OPTD 对现有 245 个 CN 机场给出 Asia/Shanghai 234、Asia/Urumqi 3（URC、HQL、SXJ 新疆机场）、Asia/Chongqing 1（ZGCS，与上海同偏移的旧别名）、空 7。`Asia/Urumqi` 在 IANA 是 UTC+6，而中国民用航空/官方时间统一用北京时间 UTC+8；**产品应把 CN 全部归一为 `Asia/Shanghai`**（否则 URC 的黄金时刻会差 1 小时）；HK→`Asia/Hong_Kong`、MO→`Asia/Macau`、TW→`Asia/Taipei` 可按国家/地区默认补 11 条缺失。注意 `Intl` 对旧别名（Asia/Chongqing 等）可能仍能解析，但统计/展示前建议归一为现行 canonical 名称（OPTD 中绝大多数已是现行名，现有 299 个使用中的 tz 全部通过 `Intl` 校验）。
- **西撒哈拉 EH**：OPTD 把 `EUN`/`VIL` 标 `MA`、`Africa/Casablanca`；OurAirports `iso_country=EH`。匹配时把 `EH≈MA` 特判或直接用 `Africa/Casablanca` 结果即可，不必当冲突。
- **时区数据的体积/来源标注**：建议直接迭代现有元组追加第 8 项 tz（+3.5 KB gzip9），或在 `airportData` 旁单独生成 `ICAO→IANA` 表（6.8 KB gzip9），两者都远小于一个图标；在关于/数据来源页注明「机场时区来自 OpenTravelData（CC BY 4.0，含 GeoNames 数据），已裁剪与修改」。若未来扩表到 4,135 条并带 tz，体积 8 元组 390,872 B raw / 132,624 B gzip9，仍可接受但应动态加载。

### 4.4 时区对产品的价值

- **黄金时刻工具（小工具 A）价值高、近乎必需品**：`GoldenHourTool.tsx` 当前 `tz` 初始为浏览器时区，`<select>` 可手选 IANA 时区；选择机场时只更新经纬度/日期等，**没有按机场自动设置 tz**（`setTz` 仅由下拉框 onChange 调用）。用户查外国机场时若忘记改时区，日出/黄金时刻的当地墙钟与「今天」判断会按浏览器时区显示，造成实际错位。加入机场→IANA 后，选中机场自动切到该机场时区（用户仍可手动改），对 1,329/1,340 机场立即生效；这是本轮认为**最值得落地的单项**。时区只影响墙钟展示/当地日历日，不影响太阳高度计算本身（一期已确认）。
- **上传地点识别（`AirportLookupCard`）价值低–中**：该卡片目前只匹配 IATA/ICAO 并回填「拍摄地点」文本，时区不是它当前的功能；若以后想在识别卡片上显示「当地时间」或做拍摄时间校验，可顺带用同一映射。上传页的 `shootTime` 是用户填写的时间文本，本轮未检查是否带时区/如何标准化，不据此扩展需求。EXIF 拍摄时间与地点跨时区校准是潜在功能，但不是本次调研清单要求，且依赖拍摄设备时钟，风险另评。
- **一期已知「OurAirports 无时区」的结论更新**：OurAirports 本身仍无时区；但现在确认 **OpenTravelData `optd_por_public.csv` 可补**（有明确开放许可且 2026-12 仍更新），不必再依赖 ODbL 的 OpenFlights 或手选。 

---

## 5. 其他对全站有用的航空数据

| 类别 | 可用来源与实测 | 是否适合本地化离线 | 建议 |
|---|---|---|---|
| 机型 → 制造商 | **FAA ACD**：388 行每行有 `Manufacturer` + `Model_FAA` + `Model_BADA`，90 个制造商，紧凑 `[ICAO, Manufacturer, Model_FAA]` 16,396 B raw / 4,879 B gzip9；**OPTD `optd_aircraft.csv`**：477 个 IATA 机型码带 manufacturer/model，但只有 380 行有 ICAO、229 唯一且含脏值、2022-08 停更；**adsbdb** 每次注册号查询直接返回 `manufacturer`；**Wikidata** 靠机型条目的 P176 等，无 code 属性、需逐条目对齐 | FAA 子集适合（若接受 PD 判断）；OPTD 只适合作为旧 IATA 机型码对照；Wikidata 不建议自动抽取 | 展示层优先用 adsbdb 返回的制造商；若做本地常见机型工具，用 FAA ACD 并清洗厂商前缀重复问题（`Boeing Boeing 737-800`） |
| 航司 → 国家 | **OPTD `optd_airlines.csv` 无国家字段**；Wikidata 有 P17（覆盖比例本轮未测出）；adsbdb `/v0/airline/{code}` 返回 `country` / `country_iso`；OpenFlights `airlines.dat` 有国家但 ODbL、2017 停更（一期） | 若做需自行从 Wikidata 预生成，带来源与日期；adsbdb 按需在线 | 非首版必需；需要时用 Wikidata（CC0）批量补一次或点开时调 adsbdb；不要把 OPTD 的 `bases` 当国家 |
| 航司 → 呼号 | OPTD 无；Wikidata P432 有属性（覆盖未测）；adsbdb `/v0/airline/{code}` 返回 `callsign`；OpenFlights 停更 | 同上 | 需求低，按需在线 |
| **常见注册号 → 机型（离线表）** | **没有找到全球开放许可的离线表**：adsbdb 的上游飞机数据来自 PlaneBase，仓库/站点未给数据许可，也不提供开放批量（一期）；OpenSky Aircraft Database 自述「unlicensed and does not fall under our terms of use」且不更新（二期）；`tar1090-db` 的 `regIcao.js` 1.9 MB 无 LICENSE（一期）；`@squawk/icao-registry-data`（npm `0.9.1`，MIT，unpacked 9,834,895 B，2026-10 发布）是 **FAA ReleasableAircraft 2026-10-13 美国快照**，约 317,000 条，只有美国 N 号、make/model/registrant/机种/引擎/年份，不是全球也不是 ICAO designator；另有美国 FAA ReleasableAircraft 原始库、英国 CAA G-INFO（OGL，仅 G 号，本轮未深入）等国家级注册表 | 全球离线：**不适合**；美国 FAA 快照 9.8 MB 对前端过重，且只覆盖美国，不建议首版。若未来有服务端重查询需求可评估，但收益有限 | 继续用 adsbdb 在线 + SQLite 90 天成功缓存；本地只做「前缀→国家 + 机型码→展示名 + 航司码→航司名」的推断/翻译，不冒充精确注册号库 |
| 注册号 → 航司/注册持有人 | 只有 adsbdb 在线精确返回 `registered_owner`（可能是租赁公司/个人/信托，不一定是运营航司）；本地前缀不能推航司；OPTD 航司表不能由注册号反查 | 不适合 | 保留 adsbdb 回显 + 手动纠错；文案区分「注册持有人」与「运营航司」 |
| 机型 → 航司/其他 | 无开放数据集；不在清单内 | — | — |

**判断**：全站可离线化的高性价比资产是「国家/地区前缀表 + 机场时区 + 航司活跃码表 + 常见机型展示名表」；精确实体（注册号→机型/持有人）继续依赖在线并有缓存降级，避免引入许可不明或过重的数据。

---

## 6. 与上传注册号回填的结合

### 6.1 现状（读取自分支代码，V4.18.0-beta）

- 入口：`src/features/upload/UploadPage.tsx:664-668` 与 `src/features/upload/mobile/MobileUploadPage.tsx:888-892` 在注册号合法且非「无注册号」时渲染 `<AircraftInfoCard registration={registrationNumber} enabled={isAuthenticated && step !== 'uploading'} onHit={handleAircraftHit} />`。
- `src/shared/AircraftInfoCard.tsx`：`REGISTRATION_PATTERN=/^[A-Z0-9][A-Z0-9-]{1,19}$/`，500 ms 防抖；`if (!enabled || !isValid) { setState(idle); return; }`；`idle` 直接 `return null`。请求 `lookupAircraft`（`src/api/aircraft.ts` → `GET /api/aircraft/lookup?reg=...`）；命中展示机型 / 航司 / 注册地三行 + 「信息来自第三方航空器数据库（adsbdb），仅供参考」；未命中只显示「未收录该注册号，可继续手动填写；不影响提交。」；`onHit` 只在命中时触发。
- 回填：桌面与移动的 `handleAircraftHit` 均为 `if (aircraftModelTouchedRef.current || !info.aircraft_type) return; setCategoryFields(prev => prev.aircraftModel.trim() ? prev : { ...prev, aircraftModel: info.aircraft_type || '' });`——只自动填「机型」，且用户手改过或已有值时不覆盖；航司展示在卡片里，不直接写表单输入（服务端上传时按注册号重新查并写 `aircraft_type` / `airline`）。
- 后端：`backend/src/routes/aircraft.ts` `GET /api/aircraft/lookup`：IP 限流 60 次/分 → `requireAuth` → 校验 → `lookupAircraft`；`backend/src/services/aircraftLookupService.ts`：`ICAO_TYPE_NAMES` 31 条，`buildAircraftTypeLabel` 回退 rawType/icaoType，`adsbdbProvider` 5 s 超时、网络错误重试 1 次、非 2xx 视为 null，`PROVIDERS=[adsbdbProvider]` 已是 provider 链结构（注释「便于日后接入付费源」），`aircraft_cache` TTL 90 天，只缓存成功结果；上传 `photos.ts` 两处也调 `lookupAircraft`。`backend/docs/api.md` 明确未收录/超时/异常降级为空串，不阻断上传。
- 另外小工具 D `src/features/tools/RegLookupTool.tsx` 复用同一登录接口；未登录只显示登录提示，不展示本地信息。

### 6.2 本地新数据能补什么、不能补什么

| 场景 | 现状 | 可用的本地补充（无需 adsbdb） | 边界/文案 |
|---|---|---|---|
| 未登录用户输入注册号 | `enabled=false` → 卡片不渲染，什么都不显示 | **注册号前缀 → 国家/地区**（marcaicart MIT 规则；`B-2447`→中国、`B-18701`→台湾、`B-HQA`→中国香港、`JA801A`→日本、`G-XLEE`→英国、`D-ABVY`→德国、`HL8276`→韩国、`2-REG`→根西、`M-ABEU`→马恩岛等）；可同时显示「机型/航司：登录后联网查询或手动填写」 | 必须写「注册国家/地区（按注册号前缀推断，仅供参考）」；称呼用「国家/地区」而非「所属航司」；不要为显示前缀国家而绕过登录去调后端接口（接口仍按现状需登录） |
| 已登录，adsbdb 命中 | 显示 adsbdb 的机型/航司/注册地；`icao_type` 经 31 条表翻译，未知用 rawType/icao_type | 前缀推断国家可与 adsbdb `registered_owner_country_name` 交叉核对；展示名可扩 FAA 388 条（清洗后）作补充；航司名保持 adsbdb（本地航司码表不能由注册号映射到精确航司） | 若前缀推断与 adsbdb 注册地冲突：adsbdb 为精确实体注册信息优先；可并列显示「前缀推断：X（可能为历史/特殊注册）」或仅在 adsbdb 为空时用前缀国家；来源分标 |
| 已登录，adsbdb 未命中（404 `unknown aircraft`） | 卡片显示未收录，机型/航司字段空，用户手填 | 仍显示前缀推断国家/地区；机型码翻译对未知注册号无用（没有 `icao_type`）；航司码表无用；提示用户手动填写机型/航司，并保留已填内容 | 不要让用户以为「未收录 = 无此飞机/无国籍」；说明「该注册号暂未在 adsbdb 收录」 |
| 已登录，网络异常/超时/429/离线 | 现有 `lookupAircraft` 返回失败 → 卡片「未收录」文案（对网络错误略误导）或不显示；上传仍可提交 | 显示前缀推断国家/地区；可区分「网络/服务暂不可用，以下为本地前缀推断」；手动填写继续可用 | 可顺便改进 miss/网络错误文案（属产品后续实现，不在本调研改代码） |
| `icao_type` 存在（命中） | 31 条表覆盖常见机型；未知回退 adsbdb `type`/`icao_type` | 扩到 FAA ACD 388 条可多翻约 350+ 个 designator（以美国 NAS 为主），但需解决 Model 字符串含厂商前缀/大小写不统一的问题；或保留手工表 + 少量补充 | 展示名来源可标「本地机型表」vs「adsbdb 原始型号」；不要显示「官方机型全称」 |
| 航司码 → 航司名（工具/其他页面） | 上传页没有航司码输入；速查工具当前只有注册号 | OPTD 活跃 `[IATA, ICAO, name]` 可用于全站「航司代码速查」或自动补全；对上传页只能作为独立的小功能/未来字段，不是注册号回填的一部分 | IATA 重码（22 个）展示候选，不静默选第一条；CC BY 4.0 署名 |
| 离线/未登录时回填「机型」 | 做不到精确 | **不建议**用注册号前缀猜机型（如把 B- 一律当波音）；没有开放全球注册号→机型表 | 保持手动填写兜底 |

**建议的最小落地形态（供规划参考，未改产品代码）**：
1. 在 `AircraftInfoCard` 现有卡片内增加不依赖 `enabled` 的本地「注册地（前缀推断）」区块：合法注册号一输入即可显示，随输入更新；登录/命中后与 adsbdb 的 `注册地` 并列或取其精确值；「未登录/未命中/出错」都仍有这一条信息。
2. 后端 `buildAircraftTypeLabel` 的 31 条表保持不变；若产品确认 FAA 数据可用，再加一层「FAA 常见机型表」只用于 `icaoType` 查不到时补充展示名（优先级：手工表 > FAA 清洗后 model > adsbdb rawType > icaoType），并附「机型名称为本地常见机型表，非官方全集」。
3. `PROVIDERS` 链保持可插拔；在没有第二个许可清晰、稳定可用的在线源之前，不为了「多源」硬塞未授权数据。多源融合优先在静态/推断层做（见第 7 节）。

---

## 7. 多源融合 / 回退策略（用户 2026-12-27 新指示）

用户明确接受「多数据源融合 / 回退」：可以同时用多个不同数据源，查到哪个用哪个；当前数据在某个库里没有，就跳过它、换另一个数据库去查。**可行性判断：可行**，且对静态/推断类数据成本很低；对「注册号→精确实体机型/持有人」受限于可用的合法上游，目前仍只有 adsbdb 一家可用，但本地推断层可以在其缺失时给出部分信息。

### 7.1 三条通用原则

1. **统一归一化键**：注册号去空白/连字符差异并大写（保留现有 2–20 位模式）；ICAO 机型码大写、trim（3–4 位字母数字）；航司 IATA 2 位 / ICAO 3 位大写；机场 IATA 3 位 / ICAO 4 位大写；国家统一用 ISO 3166-1 alpha-2（中文显示用 `Intl.DisplayNames` 或小映射）；时区用现行 IANA 名。
2. **字段级来源标记**：每个返回值带 `source`（如 `local-prefix-rules`、`adsbdb`、`opentraveldata`、`faa-acd`、`wikidata`）与快照/查询时间；推断值（前缀国家、机型展示名翻译）与精确实体值（adsbdb 注册号记录）分开标注，绝不把推断写成「官方/精确」。现有 `AircraftLookupResult.source` 只有一个字符串，融合后建议在响应/前端类型里增加可选的字段级来源（例如 `country_source`、`type_source`）或前端本地推断单独存，不破坏既有接口字段。
3. **回退顺序与冲突取舍**：`精确实体查询 > 本地人工策展/规则 > 更大但更旧的开放数据 > 在线兜底 > 原始码/手动输入`；任何一级未命中或异常都继续下一级，不让整次请求失败；**歧义/冲突不静默覆盖**（多候选展示、或主值 + 备选值 + 来源并列）；不缓存失败结果，但可缓存「本地推断」这种确定性结果；在线值缓存带 TTL 与来源。

### 7.2 分数据类别的融合/回退链

| 数据类别 | 主源（本地/离线优先） | 回退源（依次） | 对齐键与冲突取舍 | 来源标记（对用户） |
|---|---|---|---|---|
| **注册号前缀 → 国家/地区** | **marcaicart MIT 快照**（759 规则 / 217 国家地区 + 3 组织；按包内 longest-prefix + `resolveBPrefix` + `PREFERRED_ENTITY` + `noHyphen` 规则） | ① **adsbdb 精确记录**的 `registered_owner_country_name`（仅当已登录且在线命中；命中时作为精确值优先展示，本地前缀结果作后备/核对）→ ② AviationShop CC0（176 条）只用于**对账/人工核验后的补充**（相对 marcaicart 多出的只有 `A40`、`P`、`ST` 三个码：`P`（朝鲜）、`ST`（苏丹）与 Wikipedia 一致可核验后收；`A40=Oman` 与 Wikipedia/marcaicart 的 `A4O` 不符，疑似笔误，不能直接收——这也说明它只能当种子；不直接做回退，因缺 69 个现行前缀且会把巴西 `PR/PT/PS/PU` 判成朝鲜 `P`、`ZM` 判成津巴布韦 `Z`）→ ③ Wikipedia 现行表仅人工核对，不入产物 | 键：注册号（大写去分隔符后取最长前缀；纯 `B` 按后缀形状区分中国/台湾；`HB` 固定瑞士等）。冲突：adsbdb 精确值 vs 前缀推断不一致时，以 adsbdb 为「注册信息」主值，前缀推断单独标「前缀推断 X（可能历史/特殊注册）」或仅当 adsbdb 无值时展示；两者都不覆盖用户填写 | 「注册地（adsbdb 注册信息）」/「注册国家或地区（按注册号前缀推断，仅供参考）」；页脚注明前缀规则来源（MIT）与快照日期 |
| **注册号 → 机型/航司（精确实体）** | **adsbdb** 在线（服务端 `adsbdbProvider`；`aircraft_cache` 90 天成功缓存；上传流程与查询接口共用） | ① 后端 `PROVIDERS` 链加第二在线源（**目前未找到可推荐的开放许可全球源**；如未来采购/自建可插拔）→ ② 本地只提供部分字段：前缀→国家推断、`icao_type`→展示名翻译、航司码→航司名（若用户另输码）→ ③ 未命中/异常：保留已填手动机型/航司 + 提示 | 键：归一化注册号。冲突：精确实体记录优先；多个在线源字段不一致时保留来源并可由运营配置优先级；本地不能生成精确机型/航司，不做假回退。adsbdb `registered_owner` 是注册持有人≠运营航司，文案保持谨慎 | 「信息来自 adsbdb，仅供参考」+ 本地推断部分单独一行；未命中时改文案「adsbdb 未收录/暂不可用；本地仅能按前缀推断注册地」 |
| **机型码（ICAO designator）→ 展示名/制造商** | 手工 `ICAO_TYPE_NAMES` **31 条**（精确覆盖常见展示名） | ① **FAA ACD 388 条**（若确认美国政府作品 PD；仅「在 NAS 运行的常见机型」子集，清洗 `Model_FAA`，手补 C919/C909；`manufacturer` 若已有 adsbdb 值不重复拼）→ ② adsbdb 返回值 `type`（rawType）→ ③ adsbdb `icao_type` 原码 → ④ 手工兜底空 | 键：大写 ICAO designator。冲突：手工表 > FAA 清洗后的 model > adsbdb rawType > code；FAA 模型名已含厂商前缀（如 `Boeing 737-800`），现有代码会再拼 `manufacturer`，需先剥前缀或用 model-only 映射；OPTD aircraft（2022 旧、含 `ZZZZ`）不作自动回退，仅人工查 IATA 旧码时用；Wikidata 本轮未检索到 code 属性，不进自动链；Doc 8643 官方/MIT 镜像不纳入，除非获得授权 | 正常展示可不逐条标来源，但「机型名称」在关于/提示标「常见机型中文/展示名表，非官方全集」；若做独立机型速查，明确标「FAA ACD 子集（2024-10）」或「人工小表」 |
| **航司 IATA/ICAO 码 → 航司名** | **OPTD `optd_airlines.csv` 活跃集**（2026-12-27：939 行；唯一 IATA 902、唯一 ICAO 828；仅保留活跃行 `[2char,3char,name]`） | ① **Wikidata P229/P230**（CC0）补 OPTD 未覆盖/历史/别名 → ② **adsbdb `/v0/airline/{code}`** 在线（单码精确 + country/callsign，注意免费限速与数据条款） | 键：2 位 IATA 或 3 位 ICAO 大写。冲突：OPTD 同一 IATA 有 22 个码各 2 行（LH 客/货等），IATA 查询返回多候选，按 `icao3`/`name`/国家消歧，不静默取第一条；ICAO 3 字码在活跃集唯一；adsbdb 对 CA 返回 3 家也按候选展示；Wikidata 多值同样不合并成单一值 | 页脚署名 OPTD（CC BY 4.0，已裁剪/筛选）、Wikidata（CC0）、adsbdb（在线时）；每条结果可带「OPTD 活跃表」或「在线查询」 |
| **航司码 → 国家/呼号** | 无本地干净主源（OPTD 无此两列） | ① adsbdb `/v0/airline/{code}`（`country` / `country_iso` / `callsign`，在线）→ ② Wikidata P17（国家）/ P432（呼号），CC0，批量预生成或按需查 → ③ 留空不显示 | 键：先用 3 位 ICAO 消歧（IATA 可能一对多）；P17 是国家/总部关联，不等同于注册国；不把 OPTD `bases` 或名称推断当国家；覆盖未知（Wikidata 覆盖未测）时只显示已知 | 「国家/呼号：adsbdb」或「Wikidata」，不展示时留空 |
| **机场 IATA/ICAO → 名称/城市/国家/坐标** | **OurAirports（PD）现有 1,340 条离线表**（上传识别、黄金时刻共用；动态 import） | ① 可选扩到 OurAirports `scheduled+IATA` 4,135 条（同一 PD 源，非回退而是扩容）→ ② 若代码未命中：不猜，显示无匹配；用户可手输地点 | 键：IATA/ICAO 双键；同名/多机场（如城市多机场）按代码精确命中；新旧/关闭机场使用 `type`/`scheduled_service` 过滤 | 「机场数据来自 OurAirports（Public Domain）」 |
| **机场 / 坐标 → IANA 时区** | **OPTD `optd_por_public.csv`**（CC BY 4.0，含 GeoNames 数据）按 ICAO 精确 + 国家码一致校验 | ① IATA 回退 + 国家码一致校验 → ② CN/HK/TW 国家默认规则（补 11 条无 IATA 机场；CN 一律 `Asia/Shanghai`，HK `Asia/Hong_Kong`，TW `Asia/Taipei`）→ ③ 用户手动选择（黄金时刻工具现有的 IANA 下拉）→ ④（可选，需法务接受 ODbL）OpenFlights 仅补个别缺口/坐标级用 timezone-boundary-builder | 键：ICAO 优先、IATA 仅在国家一致时采信（否则会撞码误配美国/加拿大/伊朗时区）；EH≈MA 特判；CN 的 `Asia/Urumqi`/`Asia/Chongqing` 归一 `Asia/Shanghai`；OPTD vs OpenFlights 121 差异中 116 为同偏移别名/同规则、5 为真实偏移且 OPTD 更正确；OpenFlights 有墨尔本/霍巴特标签错。冲突时不引入 ODbL 旧源 | 黄金时刻工具/关于页：「机场时区来自 OpenTravelData（CC BY 4.0）及 GeoNames（CC BY 4.0），已裁剪修改」；选中机场后显示当前使用的 IANA 名，允许手改 |

### 7.3 对「多源融合」可行性的判断

- **高可行（立刻可做，纯静态、体积小、许可清晰）**：
  - 注册号前缀 → 国家：marcaicart MIT（9.2 KB raw / 2.3 KB gzip9 的 `prefix→iso2`，加歧义规则与中文显示）即可作为主源；CC0 AviationShop 只留作核对；adsbdb 命中时作精确实体覆盖。免登录可用，是「多源回退」最立竿见影的落点。
  - 机场时区：OPTD 覆盖现有 1,329/1,340，直接嵌表（+3.5 KB gzip9），缺失 11 条用国家默认；手动下拉是天然最终回退。
  - 机型展示名：31 条手工表 + rawType/code 回退已是多源；再加 FAA ACD 388 条是可选增强，不依赖它也能正常工作。
- **中可行（需要一条离线生成脚本 + 署名/版本治理）**：
  - 航司活跃码表：OPTD 生成 `[iata,icao,name]`（27.7 KB raw / 10.9 KB gzip9），每季度刷新；Wikidata 作补充需去重/多候选；adsbdb 在线只适合单码按需，不适合批量。国家/呼号字段需要另接 Wikidata 或 adsbdb，首版可不做。
  - 机场扩表到 4,135 条：同一 OurAirports PD 源，体积约 318 KB raw / 124 KB gzip9（含 tz 约 391 KB / 133 KB gzip9），按需动态加载；不是许可问题，是产品是否需要的取舍。
- **受限（多源不能解决「全世界精确注册号」的根本缺口）**：
  - 注册号 → 精确机型/运营人/注册持有人：可用的免费在线仅 adsbdb（数据来自 PlaneBase，数据许可/条款不明，无 SLA）；OpenSky 自述 unlicensed，tar1090-db 无 LICENSE，Planespotters 等未开放；美国 FAA 快照只覆盖 N 号且 9.8 MB。用户接受多源回退后，正确的做法是：**在线精确源（adsbdb）→ 本地推断（前缀国家 + 机型展示名）→ 手动填写**，并把「本地推断」和「在线精确」明确区分；如果未来接入第二个有许可的在线源（商业 API/自建镜像），现有的 `AircraftProvider` 链/`PROVIDERS` 可直接插入，不需要改调用方。**不要把许可不明的数据作为「回退源」打包**，否则多源融合会把法律风险从一处扩散到多处。
- **工程注意**：融合结果缓存要带 `source` 与快照日期，避免旧源覆盖新源；前端本地推断不应触发后端请求，也就无需为前缀国家新增匿名接口（若未来公开工具页要在线精查，一期报告已建议独立限流/负缓存，不在本次范围）；生成数据文件单独存放（例如 `src/shared/aviation/` + `NOTICE`/来源说明），与产品代码分离，便于合规审计与季度 diff。

---

## 8. 建议优先级（供规划阶段）

| 优先级 | 建议 | 依据（实测） | 预估成本/风险 |
|---|---|---|---|
| **P0** | 黄金时刻工具接入机场→IANA 时区：从 OPTD 生成 `ICAO→tz` 映射（含 CN→Asia/Shanghai、HK/TW 默认、EH 特判），选中机场自动设置时区，手动下拉保留 | 现有 1,340 条覆盖 1,329（99.2%）；+3.5 KB gzip9；修复外国机场墙钟/日期按浏览器时区的真实错位 | 低；需在数据来源页署名 OPTD/GeoNames（CC BY 4.0）并记录生成日期；建议先用脚本生成并人工抽查若干机场（PEK/PVG/CAN/URC/HNL/ANC/LHR/DXB/SYD/HBA 等） |
| **P0** | 上传 `AircraftInfoCard` 增加免登录/离线「注册地（按注册号前缀推断）」提示；未命中/错误也显示；与 adsbdb 精确注册地分源标注 | marcaicart MIT 759 规则 / 217 国家；抽取 `prefix→iso2` 9.2 KB raw / 2.3 KB gzip9；解决未登录「什么也做不了」的体验缺口 | 低–中；需处理 `B`、`HB`、`2`、`M`、`B-H/B-K/B-L/B-M` 等歧义并写测试；不改变现有 `onHit` 回填语义与接口鉴权 |
| **P1** | 机型展示名表扩充：优先保留 31 条手工表；若接受 FAA ACD 公有领域判断，加入清洗后的 388 条（标「常见机型子集」），手补 C919/C909；不在产品中打包 Doc 8643 镜像/官方抓取数据 | FAA ACD 388 行覆盖现有 29/31；紧凑三字段 16.4 KB raw / 4.9 KB gzip9；Doc 8643 全量仍无干净许可 | 低–中；需清洗 Model 字符串/厂商重复、确认 FAA 条款；收益只是展示名更友好，未知码已有 rawType 回退，故 P1 而非 P0 |
| **P1** | 用 OPTD 生成活跃航司码表（`[iata,icao,name]`，保留重复 IATA 候选），用于站内航司/代码速查或自动补全；如做航司详情再按需接 adsbdb/Wikidata 补国家/呼号 | 活跃 939 行 / 唯一 IATA 902 / 唯一 ICAO 828；27.7 KB raw / 10.9 KB gzip9；国家/呼号 OPTD 无 | 低–中；CC BY 4.0 署名；重复 IATA 需候选 UI；不要在未验证前用联盟/type 字段做筛选 |
| **P2** | 机场表按需扩到 `scheduled+IATA` 4,135（含 tz 8 元组 391 KB raw / 133 KB gzip9），仅用于机场检索/黄金时刻扩展，不替换上传识别现有 1,340 表 | 全量 86,602 无必要；4,135 覆盖更多定期航班中小机场；增量约 +208 KB raw / +78 KB gzip9（相对现有紧凑 JSON） | 中；构建脚本、版本治理、懒加载；先确认产品是否真的需要小机场 |
| **P2** | 航司国家/呼号、机型/航司→国家等元数据补全；评估 Wikidata 批量抽取与 adsbdb 单查 | OPTD 无；Wikidata 有 P17/P432 但覆盖未测出；adsbdb 可用但条款/限速 | 中；需数据清洗与来源标注，首版收益有限 |
| **暂缓/不做** | 全量 Doc 8643 机型速查；打包 tar1090-db/OpenSky/Planespotters 等许可不明数据；把 Wikipedia 表直接并入 MIT 代码；全球离线注册号→机型表 | 第二、五节证据 | 法务/许可风险高或收益/体积不划算；若业务必须，走 ICAO 授权/采购或法务书面确认后另议 |

---

## 9. 主要风险与不确定点

1. **许可解释风险（非法律意见）**：
   - Wikipedia 现行表 **CC BY-SA 4.0**（署名 + 相同方式共享），直接改编/并入 MIT 项目需评估；marcaicart 声明 MIT 且 NOTICE 称数据按 MIT 使用，但其上游 flydenity 自述数据摘自 Wikipedia/ITU 等，汇编数据的 MIT 声明能否覆盖全部事实/编排权利，建议法务确认或仅采用其中的事实性前缀字段并保留声明。AviationShop CC0 声明最干净但覆盖不足。FAA ACD 通常属美国政府公有领域，仍需核对 FAA 网站条款/第三方素材；OPTD 为 CC BY 4.0（需署名、附许可链接、注明修改），`optd_por_public.csv` 整合了 GeoNames（亦 CC BY 4.0，建议同时署名）；adsbdb 数据来自 PlaneBase、许可/条款不明（软件 MIT ≠ 数据 MIT）。
   - 本轮未联系任何权利人/未获取书面授权；所有许可结论以落地前法务/权利人复核为准。
2. **数据准确性与新鲜度**：
   - marcaicart `0.1.4` 是 2026 年新包（1 star），依赖 flydenity（2020 停更）+ 作者手工修正；其 data-notes 自列多项已知歧义/局限（B、HB、2、M、OY-H、巴西 `Z-WPA`、军机、超长后缀如 `LX-N90442` 被拒、`noHyphen` 只手工维护 US/JP/KR 等）；本轮的测试是对其数据做简单最长前缀匹配，未运行 npm 包本体；`VQ-C`（开曼）、`3A-M` 等小缺口存在。**上线前应对主要国家/地区样本做回归测试，并保留手动兜底。**
   - AviationShop 176 条与 Wikipedia 现行表差 69 个前缀，直接把 `P`/`Z` 当单字母前缀会误判巴西/新西兰等真实注册号；只能作为核对或补齐后使用。
   - OPTD `optd_airlines.csv`：活跃按有效期解释不等于实时运营；IATA 有 22 个重码；`alliance_code` 低覆盖且有 1 行日期脏值；`type` 低覆盖；无 country/callsign。`optd_aircraft.csv` 停在 2022-08，含 `ZZZZ/0000/*` 脏值，`A359` 仍映射 `ZZZZ`，不能当现行码表。OPTD POR 时区虽全量可解析，但小机场覆盖低；CN 的 `Asia/Urumqi` 与官方北京时间差 1 小时，必须归一；IATA 回退会跨国撞码，必须做国家一致性校验。
   - FAA ACD 为 2024-10 版、偏美国 NAS 机型，388 个代码远少于 Doc 8643 的 2,615 个；Model 字符串格式不统一；缺 C919/C909；FAA 是否已更新到更新版本本轮未后续追踪（页面 2025-01-07 更新）。
   - OpenFlights 旧且时区有错（5 条真实偏移 + MEL/HBA 标签互换）；ODbL 义务与 MIT 项目混用需法务确认，故不推荐。
3. **覆盖未测项**：Wikidata P229/P230 航司条目中 P432/P17 的覆盖比例因 SPARQL 复杂查询超时/HTTP 500 未测得；`@squawk` 未解包逐条验证（仅读 npm README/元数据）；marcaicart npm 包 `formatRegistration()` 未实际执行；未评估商业航司/机型 API（付费源）的条款与价格；未评估所有可能的 GitHub/npm 新包（搜索覆盖有限，可能仍有其他小数据集）；英国 CAA G-INFO 等国家级注册表未展开。
4. **网络与可重复性**：本机直连 `en.wikipedia.org` 超时、`web_fetch` 返回 SSRF 拦截，Wikipedia 数据经 `api.wikimedia.org` 读取（HTML 请求有一次连接重置，重试成功）；GitHub API 偶发连接重置/422；Wikimedia/Wikidata 页面持续编辑，文中版本号/时间戳为 2026-12-27 快照；`download.geonames.org` 的 airports 包 404 为当时观测。所有体积为 2026-12-27 的实测；gzip -9 为文本压缩估算，不等于最终 Vite 构建 chunk 或网络传输字节。
5. **产品语义风险**：注册号前缀推断的是**注册国家/地区**（state of registry），不等于运营航司国籍、拍摄地或持有人所在国；adsbdb `registered_owner` 可能是租赁公司/个人/信托而非运营航司（一期已指出）；UI 必须写「推断」「仅供参考」「以注册当局/官方为准」，不要用前缀断言运营方。免登录展示本地推断不绕过登录接口，但未来若要让匿名用户在线查 adsbdb，仍需按一期建议独立限流/负缓存/与维护者确认。

---

## 10. 主要来源索引（均为 2026-12-27 核对的原始入口）

- Wikipedia 注册号前缀表：[条目](https://en.wikipedia.org/wiki/List_of_aircraft_registration_prefixes)（本轮经 [Wikimedia API page endpoint](https://api.wikimedia.org/core/v1/wikipedia/en/page/List_of_aircraft_registration_prefixes) 读取；rev `1392749933`，2026-12-21T22:46:05Z；CC BY-SA 4.0）
- 注册号前缀数据集：[AviationShop/aircraft-registration-prefixes](https://github.com/AviationShop/aircraft-registration-prefixes)（CC0，176 条）、[marcaicart/aircraft-registration-format](https://github.com/marcaicart/aircraft-registration-format)（MIT，npm `0.1.4`，2026-12-23）、[docs/data-notes.md](https://github.com/marcaicart/aircraft-registration-format/blob/main/docs/data-notes.md)、[NOTICE.md](https://github.com/marcaicart/aircraft-registration-format/blob/main/NOTICE.md)、[Collen-Roller/flydenity](https://github.com/Collen-Roller/flydenity)（MIT，2020-12-29）、[Wikidata P2986](https://www.wikidata.org/wiki/Property:P2986)
- 机型：[ICAO Doc 8643 页面](https://www.icao.int/operational-safety/doc-8643-aircraft-type-designators)、[ICAO Store Doc 8643/54](https://store.icao.int/en/aircraft-type-designators-doc-8643)、[FAA Aircraft Characteristics Database](https://www.faa.gov/airports/engineering/aircraft_char_database) 与 [Aircraft Characteristics (October 2024) 数据下载](https://www.faa.gov/airports/engineering/aircraft_char_database/aircraft_data)（XLSX，388 行）、[OPTD optd_aircraft.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_aircraft.csv)、[Wikidata Q12476717 Boeing 737-800](https://www.wikidata.org/wiki/Q12476717)、[tedtop/icao-aircraft-types](https://github.com/tedtop/icao-aircraft-types)、[ColtJD45/icao-aircraft-designator-list](https://github.com/ColtJD45/icao-aircraft-designator-list)、[OpenSky Aircraft Database](https://opensky-network.org/data/aircraft)、[wiedehopf/tar1090-db](https://github.com/wiedehopf/tar1090-db)
- 航司：[OPTD optd_airlines.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airlines.csv)、[optd_airlines_websites.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airlines_websites.csv)、[optd_airline_alliance_membership.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_airline_alliance_membership.csv)、[OPTD README / Licensing](https://github.com/opentraveldata/opentraveldata#licensing)、[OPTD data README](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/README.md)、[Wikidata P229](https://www.wikidata.org/wiki/Property:P229) / [P230](https://www.wikidata.org/wiki/Property:P230) / [P432](https://www.wikidata.org/wiki/Property:P432) / [P17](https://www.wikidata.org/wiki/Property:P17)、[adsbdb](https://github.com/mrjackwills/adsbdb)（`https://api.adsbdb.com/v0/airline/{code}`）
- 机场/时区：[OurAirports data](https://ourairports.com/data/)、[davidmegginson/ourairports-data](https://github.com/davidmegginson/ourairports-data)、[OurAirports Data Dictionary](https://ourairports.com/help/data-dictionary.html)、[OpenFlights data](https://openflights.org/data.php) / [airports.dat](https://github.com/jpatokal/openflights/blob/master/data/airports.dat) / [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)、[OPTD optd_por_public.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_por_public.csv)、[OPTD optd_por_tz.csv](https://github.com/opentraveldata/opentraveldata/blob/master/opentraveldata/optd_por_tz.csv)、[GeoNames export/terms](https://www.geonames.org/export/)、[GeoNames dump 目录](https://download.geonames.org/export/dump/)、[timezone-boundary-builder](https://github.com/evansiroky/timezone-boundary-builder) / [release 2026f](https://github.com/evansiroky/timezone-boundary-builder/releases/tag/2026f)
- 注册号离线快照：[`@squawk/icao-registry-data`](https://www.npmjs.com/package/@squawk/icao-registry-data)（MIT，FAA ReleasableAircraft 2026-10-13 快照，约 317,000 条，unpacked 9.83 MB）、[neilcochran/squawk](https://github.com/neilcochran/squawk)
- 本项目代码（只读参考，未改动）：`backend/src/services/aircraftLookupService.ts`、`backend/src/routes/aircraft.ts`、`backend/src/routes/photos.ts`、`backend/docs/api.md`、`src/shared/AircraftInfoCard.tsx`、`src/api/aircraft.ts`、`src/features/upload/UploadPage.tsx`、`src/features/upload/mobile/MobileUploadPage.tsx`、`src/features/tools/RegLookupTool.tsx`、`src/features/tools/GoldenHourTool.tsx`、`src/features/upload/AirportLookupCard.tsx`、`src/shared/airportLookup.ts`、`src/shared/airportData.ts`、`src/shared/registration.ts`
