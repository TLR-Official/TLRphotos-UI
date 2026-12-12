# TLRphotos API 契约文档

## 基础信息

- **基础路径**: `/api`
- **后端地址**: `http://localhost:3001`
- **数据格式**: JSON
- **文档版本**: V4.6.2-beta（2026-10-30，注册号识别结果自动写入「机型」「航司」标签：服务端将 `aircraft_type` / `airline` 合并进 `structured_tags`，前端识别命中后同步回填标签输入框）
- **统一响应格式**:
  ```json
  {
    "success": true,
    "data": {},
    "message": ""
  }
  ```

> **V4.4.0-beta 移动端适配备注**：移动端（视口 ≤768px）纯前端适配，零新增接口。列表类接口的 `page_size`/`pageSize` 默认值由前端按设备选择（移动端倾向更小分页），均走既有参数，不构成契约变更；`/m/*` 独立移动页复用本文档全部契约。
>
> **V4.6.0-beta 航空器识别说明**：航空分区上传时，服务端按注册号查询第三方航空器库，命中则把机型（`aircraft_type`，如 `Boeing 777-300ER`）与所属航司（`airline`，如 `Air China`）写入照片记录；未收录/上游超时/异常一律降级为空字符串，**绝不阻断上传**。存量照片通过回填脚本补齐，缺失时字段为 `""`，前端应按「未识别」展示。

---

## 安全约束 (V1.10.1)

- **CORS 白名单**：仅允许本站来源（默认 `https://tlrphotos.com` / `www.tlrphotos.com` / `admin.tlrphotos.com`，经环境变量 `CORS_ALLOWED_ORIGINS` 逗号分隔配置）；非白名单来源返回 403 `CORS_BLOCKED`；允许方法仅 `GET/POST/PUT/DELETE`，不携带凭证。同源前端与无 Origin 的服务端请求不受影响。
- **对象级访问控制**：照片列表/搜索/详情对匿名访客仅返回 `approved` 照片；未审核（pending/rejected）照片仅属主与管理员可访问，匿名直取返回 404。
- **上传认证顺序**：`POST /api/photos/upload` 先 JWT 认证 + `can_upload` 权限校验，通过后才进入 multipart 解析；未认证返回 401 `AUTH_REQUIRED`。
- **入口类型校验**：认证接口的 email/password 必须为字符串（长度上限 email 254 / password 200），非法类型返回 400；数据库引擎与 ORM 错误细节不回显。
- **速率限制**：登录/注册 10 次/分、照片公开读取 120 次/分（按 IP），超限返回 429 `RATE_LIMITED` + `Retry-After`。
- **指纹隐藏**：不返回 `X-Powered-By`；边缘（nginx）拒绝重复/非标准 `Transfer-Encoding` 及 CL+TE 共存请求（HTTP 请求走私防护）。
- 完整修复说明见 [security-fix-2026-09-24.md](./security-fix-2026-09-24.md)。

---

## 安全约束 (V2.0.0)

> ⚠️ **V2.0.0 破坏性变更**：全面移除手机验证码/短信通道（Spug），email 成为唯一账号标识与验证码通道；数据库 `users`/`admin_users` 的 `phone`/`phone_verified` 列物理删除（表重建迁移），旧 JWT 在部署后一律失效需重新登录。

纯邮箱验证码体系（每次登录强制邮箱验证码；阿里云 DirectMail SMTP 为唯一发送通道）：

- **验证码规格**：6 位纯数字；有效期 10 分钟；同一验证码最多 5 次错误尝试，超限锁定需重新获取
- **存储安全**：入库仅存 HMAC-SHA256 哈希，明文码仅在内存中传递给 SMTP 发送通道，绝不落库、不落日志；发送失败时作废旧记录，避免残留死码
- **发送限速**（三层独立叠加，任一超限返回 `429 RATE_LIMITED` + `Retry-After`）：
  - 同一邮箱 60 秒冷却（提示"发送过于频繁，请 60 秒后再试"）
  - 同一邮箱每小时最多 5 次
  - 同一 IP 每小时最多 20 次
- **隐私脱敏**：接口响应与日志中的邮箱脱敏返回（如 `a***@example.com`）
- **login_ticket**：两步登录中间票据，HMAC-SHA256 签名（恒时比较），绑定 userId + 客户端 IP（XFF 首段），10 分钟有效，IP 变更立即失效
- **bind_ticket**：无邮箱老用户在 `/login` 密码校验通过后获得的绑定票据，HMAC 签名 + IP 绑定，10 分钟有效；仅可用于 `/email/code/send`（bind_email）与 `/email/bind`
- **校验目标防伪造**：`/login/verify` 的验证目标由服务端从用户记录取 `user.email`，客户端不可传入 target
- **邮箱确权门**：上传/点赞/评论/资料修改等账户类操作要求 `email_verified=1`，否则返回 403 `EMAIL_VERIFICATION_REQUIRED`；新注册用户验码通过即确权，老用户首次登录验码后自动确权
- **配置依赖**：验证码邮件统一走阿里云 DirectMail SMTP（`ALIYUN_SMTP_HOST/PORT/USER/PASSWORD/FROM_NAME`）；未配置时发送返回 503（fail-closed）。已删除配置：`SPUG_SMS_TEMPLATE`、`SUPER_ADMIN_PHONES`、`ADMIN_SMS_REQUIRED`。V3.2.0 新增 `EMAIL_VERIFY_INTERVAL_DAYS`（登录邮箱验码周期天数，默认 30；0/负数恢复每次登录均验码）。

---

## 照片接口 (Photos)

### 获取照片列表

**GET** `/api/photos`

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "000001",
      "title": "城市天际线",
      "thumbnail_path": "https://picsum.photos/seed/aero1/1200/800",
      "tags": ["城市", "航拍", "日落"],
      "width": 1200,
      "height": 800,
      "created_at": "2024-05-15T18:30:00Z"
    }
  ]
}
```

### 搜索照片

**GET** `/api/photos/search`

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| keyword | string | 关键词（匹配标题、描述、**飞机注册号（V3.2.0，归一化大写模糊匹配）**） |
| tag | string | 标签筛选；**V4.1.2-beta.3 起支持逗号分隔多标签（AND 关系）**，如 `tag=飞行器,宽体机` 表示同时含两者；**V4.13.0 起同时匹配 `structured_tags` 的字符串值**（如 `{"机型类型":"宽体机"}` 可被 `tag=宽体机` 命中） |
| tag_key | string | 第三层细分标签属性键（V4.1.2-beta.3）：配合 `tag_value` 使用，匹配 `structured_tags` 中的属性键值对 |
| tag_value | string | 第三层细分标签属性值（V4.1.2-beta.3）：与 `tag_key` 成对出现，缺一不生效 |
| registration | string | 飞机注册号检索（V3.2.0）：大小写不敏感，按归一化大写值 LIKE 模糊匹配（如 `b-1234` 命中 `B-1234`） |
| is_hot | string | 热门意愿过滤（V3.2.0）：传 `1`/`true` 时仅返回上传者勾选「愿意推荐为热门」的照片 |
| sortBy | string | 排序字段（created_at/likes/views/title），默认created_at |
| sortOrder | string | 排序顺序（asc/desc），默认desc |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "000001",
      "title": "城市天际线",
      "thumbnail_path": "https://picsum.photos/seed/aero1/1200/800",
      "tags": ["城市", "航拍", "日落"],
      "width": 1200,
      "height": 800,
      "likes": 1256,
      "views": 8932,
      "registration_number": "B-1234",
      "is_hot": 0,
      "category": "aviation",
      "created_at": "2024-05-15T18:30:00Z"
    }
  ]
}
```

> V3.2.0 起列表项新增 `registration_number`（飞机注册号，存量数据可能为 `null`）与 `is_hot`（0/1）字段。
> V4.13.0-beta 起 `GET /api/photos` 与 `GET /api/photos/search` 的列表项新增 `category`（`aviation` / `railway` / `automobile`），供首页按「分区 + 标签」分组展示（同一标签在不同分区各成一组，避免风格图等重复归属）。
> V4.6.0-beta 起列表项新增 `aircraft_type`（机型，如 `Boeing 777-300ER`）与 `airline`（所属航司，如 `Air China`），未识别时为 `""`；`keyword` 关键词同时匹配 `title` / `description` / `registration_number` / `aircraft_type` / `airline`。
> V4.1.2-beta.3 起 `GET /api/photos` 与 `GET /api/photos/search` 共用标签筛选能力：`tag`（逗号分隔多标签 AND）、`tag_key` + `tag_value`（第三层属性）均生效。
> V4.13.0 起 `tag` 同时匹配 `structured_tags` 的字符串值，保证首页定稿标签分组（兼容存量结构化标签）与筛选页结果一致。
> V4.11 起列表与搜索的排序均以 `id` 作为同秒并列的兜底键（如 `created_at DESC, id DESC`），刷新与翻页顺序稳定；`/api/auth/me/photos` 与公开用户作品列表同步。

### 获取所有标签

**GET** `/api/photos/tags`

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| with_counts | string | 传 `1`/`true` 时返回带计数的大标签聚合（V3.2.0），按计数降序；缺省保持向后兼容返回字符串数组 |

**响应**（缺省，向后兼容）:
```json
{
  "success": true,
  "data": ["城市", "航拍", "日落", "自然", "全景"]
}
```

**响应**（`?with_counts=1`，仅统计已审核照片）:
```json
{
  "success": true,
  "data": [
    { "name": "航拍", "count": 42 },
    { "name": "城市", "count": 17 }
  ]
}
```

### 获取照片详情

**GET** `/api/photos/:id`

**V1.7.0 权限检查**：
- 匿名访客（无 token）放行公开已审核照片
- 被封禁/禁用用户的 token 不降级为匿名，返回 `401 { code: "USER_BANNED" / "USER_DISABLED" }`
- 登录用户 `can_view=0` 返回 `403 { code: "PERMISSION_DENIED", message: "您已被禁止查看图片" }`

**路径参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| id | string | 照片ID |

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "000001",
    "title": "城市天际线",
    "thumbnail_path": "https://picsum.photos/seed/aero1/1200/800",
    "original_url": "https://picsum.photos/seed/aero1/2048/1365",
    "tags": ["城市", "航拍", "日落"],
    "width": 1200,
    "height": 800,
    "description": "傍晚时分，城市的天际线...",
    "camera_model": "Sony A7R IV",
    "vehicle": "DJI Mavic 3 Pro",
    "location": "上海市浦东新区",
    "focal_length": "24mm",
    "iso": 100,
    "shutter_speed": "1/500s",
    "aperture": "f/8",
    "likes": 1256,
    "views": 8932,
    "is_liked": false,
    "registration_number": "B-1234",
    "aircraft_type": "Boeing 777-300ER",
    "airline": "Air China",
    "processing_status": "done",
    "detail_url": "/api/photos/image/photos%2Fdetail%2F1234567890_abc123_detail.webp?photoId=000001",
    "created_at": "2024-05-15T18:30:00Z"
  }
}
```

**字段说明**:
- `is_liked`: 当前登录用户是否已点赞；未登录或未点赞时返回 `false`，前端用于切换点赞按钮视觉状态
- `registration_number` / `aircraft_type` / `airline`（V4.6.0-beta）：注册号及服务端自动识别的机型与所属航司；非航空分区或未识别时为 `null` / `""`，前端应做空态处理，不可视为错误
- `detail_url` / `processing_status`（V4.13.0）：异步水印/压缩生成详情派生图的代理地址与处理状态（`pending` / `processing` / `done` / `failed`）；非 `done` 时前端应回退展示原图并提示「处理中 / 处理失败」，不得视为错误
- `views`: 经过 24h 去重后的有效浏览数（同一 viewer_key 在窗口内重复计数只计 1 次）
- `reviewer`（V4.1.2-beta.3）：仅 `status=rejected` 时非空，形如 `{ "name": "审核员用户名", "reviewed_at": "2026-10-23T12:00:00Z" }`；不暴露管理员内部 ID
- `uploader.title`（V4.7.0）：上传者称号（邀请码授予），未获称号为 `null`；前端在用户名后渲染统一小标签

### 获取已确认热门照片（V4.1.2-beta.3）

**GET** `/api/photos/hot`

公开接口，返回管理端已确认（`is_hot_confirmed=1`）且已通过的按综合热度排序照片，用于热门推荐页；首页轮播请使用下方精品图接口。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| limit | number | 返回数量，默认 12，上限 30 |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "000001",
      "title": "城市天际线",
      "thumbnail_path": "/api/photos/image/000001/thumbnail",
      "tags": ["飞行器", "宽体机"],
      "views": 8932,
      "likes": 1256,
      "is_hot_confirmed": 1,
      "created_at": "2024-05-15T18:30:00Z"
    }
  ]
}
```

> 排序规则：`views + likes * 3` 降序；标签为解析后的 JSON 数组，图片地址为后端代理 URL。

### 获取首页精品图（V4.16.0）

**GET** `/api/photos/featured`

公开接口，用于首页轮播。优先返回审核端显式设置的精品图（`is_featured=1`，按 `featured_at` 倒序）；若图库暂无精品图，则自动回退为综合热度（`views + likes * 3`）最高的已通过照片，并在 `meta.fallback` 中标识。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| limit | number | 返回数量，默认 6，上限 30 |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "000001",
      "title": "城市天际线",
      "thumbnail_path": "/api/photos/image/000001/thumbnail",
      "tags": ["宽体机", "夜拍"],
      "views": 8932,
      "likes": 1256,
      "is_featured": 1,
      "featured_at": "2026-12-04T12:00:00.000Z",
      "created_at": "2024-05-15T18:30:00Z"
    }
  ],
  "meta": { "fallback": false }
}
```

> `meta.fallback=true` 表示当前图库没有精品图，`data` 为热度最高的作品；前端仍按普通轮播展示，`is_featured=1` 的幻灯片可标注「精品图」。

### 点赞照片

**POST** `/api/photos/:id/like`

**需登录**：请求头必须包含 `Authorization: Bearer <token>`，未登录或令牌无效返回 `401 { success: false, message: "请先登录后点赞", code: "AUTH_REQUIRED" }`。用户身份从 JWT 解析，不再从请求体取 `userId`（杜绝前端硬编码 anonymous 导致一个匿名点赞后所有人无法再赞的 bug）。

**V1.7.0 权限检查**：被封禁用户返回 `401 { code: "USER_BANNED" }`；`can_like=0` 返回 `403 { code: "PERMISSION_DENIED", message: "您已被禁止点赞" }`。

**请求体**: 无需（用户身份来自 JWT）

**响应**:
```json
{
  "success": true,
  "data": {
    "likes": 1257,
    "is_liked": true
  }
}
```

重复点赞幂等返回当前计数 + `is_liked: true`（不重复增加）。

### 取消点赞照片

**DELETE** `/api/photos/:id/like`

**需登录**：与点赞接口对称。

**请求体**: 无需

**响应**:
```json
{
  "success": true,
  "data": {
    "likes": 1256,
    "is_liked": false
  }
}
```

未点赞时幂等返回当前计数 + `is_liked: false`。

### 增加浏览量（24h 去重）

**POST** `/api/photos/:id/view`

**响应**:
```json
{
  "success": true,
  "data": {
    "views": 8933,
    "counted": true
  }
}
```

**字段说明**:
- `counted`: 本次浏览是否被计入；`false` 表示在 24h 去重窗口内被跳过未自增

**浏览去重机制**（适用于 GET `/api/photos/:id` 与 POST `/api/photos/:id/view`）：
- **viewer_key 计算**：登录用户取 `user:<userId>`，未登录用户取 `ip:<clientIp>`（从 X-Forwarded-For 首段提取，Nginx 反代后真实客户端 IP）
- **去重窗口**：24 小时。同一 (photo_id, viewer_key) 在窗口内重复访问只计 1 次有效浏览
- **去重存储**：`photo_views` 表，`(photo_id, viewer_key)` 联合主键 + `last_viewed_at` 时间戳；每小时定时清理 7 天前的旧记录
- **事务一致性**：sqlite3 单连接默认串行化执行，SELECT→UPDATE→INSERT 序列调用之间不会被其他请求插入，等价于原子事务

### 图片代理（原图/缩略图/预览/水印图）

**GET** `/api/photos/image/:key`

所有图片地址（`original_url`/`thumbnail_path`/`preview_url`/`watermarked_url`）均经此通配符路由代理，避免暴露 OSS 直链。后端按 OSS Key 生成预签名 URL 后流式回传（pipeline 自动背压），不全部载入内存。

**路径参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| key | string（URL 编码） | OSS 对象 Key，如 `photos/watermarked/xxx_watermarked.webp` |

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| photoId | string | 照片 ID，用于代理路由快速鉴权（按照片状态+所有者判定访问权限） |
| download | string | 传 `1` 时后端设置 `Content-Disposition: attachment`，触发浏览器保存到磁盘（V1.6.0 新增） |

**V1.7.0 权限检查**：
- 匿名访客普通访问放行；`download=1` 需登录，返回 `401 { code: "AUTH_REQUIRED" }`
- 被封禁/禁用用户返回 `401 { code: "USER_BANNED" / "USER_DISABLED" }`
- 登录用户 `can_view=0` 普通访问返回 `403`；`can_download=0` 且 `download=1` 返回 `403`
- **V4.1.0 下载处罚封禁**：登录用户 `download=1` 时校验活跃二级处罚 capabilities 是否含 `download`，命中返回 `403 { code: "DOWNLOAD_BANNED", message: "您的账号下载功能已被限制，如有疑问请联系管理员" }`。下载禁令仅对登录用户生效（匿名下载本就 401 需登录，匿名访客无此处罚拦截点）

**响应**: 二进制图片流（`Content-Type` 透传 OSS，如 `image/webp`/`image/jpeg`）。

**下载模式**（`download=1`）：
- 后端按 `photoId` 查询照片标题，设置 `Content-Disposition: attachment; filename="<id>.jpg"; filename*=UTF-8''<编码标题>.jpg`（RFC 5987 支持中文文件名）
- 浏览器原生流式下载到磁盘，无需前端 fetch blob 全量加载到内存，速度最快
- 未审核照片仅所有者（带 `Authorization` 头）可下载；已审核照片为公开资源，任何人可下载

> **V4.1.0 处罚分级上传禁令**：三个上传端点（`/upload`、`/upload/presigned`、`/upload/complete`）在认证后统一校验活跃二级处罚（L2 功能封禁）的 capabilities 快照是否封禁 `upload` 能力（已撤销/已过期记录自动失效），命中返回 `403 { success: false, code: "UPLOAD_BANNED", message: "您的账号已被限制上传至 YYYY-MM-DD HH:mm，在此期间无法上传新作品" }`（解禁时间取自 `penalties.expires_at`，服务器本地时区；直传路径在文件解析前拦截，被处罚请求不进入 multer 缓冲）。处罚来源见 [三级处罚体系说明](#三级处罚体系说明v410)。

### 获取预签名上传地址

**POST** `/api/photos/upload/presigned`

**需登录**（V1.5.0）：请求头必须包含 `Authorization: Bearer <token>`，未登录返回 `401 { code: "AUTH_REQUIRED" }`。杜绝匿名用户生成上传地址，与 V1.4.0 点赞强制登录策略一致。

**V1.7.0 权限检查**：被封禁/禁用用户返回 `401 { code: "USER_BANNED" / "USER_DISABLED" }`；`can_upload=0` 返回 `403 { code: "PERMISSION_DENIED", message: "您已被禁止上传图片" }`。

**请求体**:
```json
{
  "fileName": "photo.jpg"
}
```

**响应**:
```json
{
  "success": true,
  "data": {
    "uploadUrl": "https://bucket.oss-cn-hangzhou.aliyuncs.com/photos/1234567890_abc123.jpg?X-Amz-Signature=...",
    "key": "photos/1234567890_abc123.jpg"
  }
}
```

> **V4.13.0 上传凭证**：每次调用都会登记一条一次性上传凭证（`photo_upload_intents`，绑定当前用户，1 小时有效）。
> 客户端拿到 `uploadUrl` 后必须直接 `PUT` 原图至 OSS（浏览器直传，不经本站服务器），再调用完成回调；
> 完成回调会校验 Key 归属、是否已消费与是否过期，防止冒用他人 OSS 对象。
> OSS Bucket 需为站点域名与本地开发域名配置 `PUT` 的 CORS 规则（已在生产 Bucket 配置）。
> 超过 1 小时未完成回调的凭证，其已上传的孤儿原图会由每日清理作业删除，避免占用存储。

### 完成上传并保存照片

**POST** `/api/photos/upload/complete`

**需登录**（V1.5.0）：请求头必须包含 `Authorization: Bearer <token>`。从 JWT 解析 userId 写入 `photos.user_id`，防止落库为 NULL（历史曾因此导致 50 张匿名照片污染统计）。

**V1.7.0 权限检查**：被封禁/禁用用户返回 `401 { code: "USER_BANNED" / "USER_DISABLED" }`；`can_upload=0` 返回 `403 { code: "PERMISSION_DENIED" }`。

> **V4.13.0 异步处理（PRD 4.5 方案 A）**：完成回调只确认 OSS 对象、写入照片记录并登记异步任务后立即返回，
> 原图的水印与压缩由服务端 Worker 在后台完成。响应中的 `processing: true` 表示处理尚未完成；
> 处理完成前详情页与列表回退展示原图（`thumbnail_path` 暂时指向原图），处理完成后自动切换为派生图。
> 详见下文「异步水印与压缩（V4.13.0）」。

**请求体**:
```json
{
  "key": "photos/1234567890_abc123.jpg",
  "title": "城市天际线",
  "category": "aviation",
  "tags": ["宽体机"],
  "structured_tags": "{\"拍摄时间\":\"2026-11-14T20:00\",\"机型\":\"Airbus A350\"}",
  "description": "傍晚时分的城市天际线",
  "registration_number": "B-1234",
  "is_hot": 1,
  "camera_model": "Sony A7R IV",
  "vehicle": "DJI Mavic 3 Pro",
  "location": "上海市浦东新区",
  "focal_length": "24mm",
  "iso": 100,
  "shutter_speed": "1/500s",
  "aperture": "f/8",
  "width": 1200,
  "height": 800,
  "watermarkText": "TLRphotos",
  "watermarkX": 50,
  "watermarkY": 80,
  "watermarkOpacity": 0.6,
  "watermarkSize": 32
}
```

> **V4.13.0 字段补全**：完成回调现已与直传接口同构，支持 `category`、`structured_tags`、`location`、
> 全部水印字段（`watermarkText/X/Y/Opacity/Size`）；服务端把水印配置写入 `photos.watermark_config`，
> Worker 生成详情派生图时按此叠加文字水印与底部信息条。
>
> **V4.13.0 错误码**（均发生在 OSS 对象确认与落库之前）：
> - `403 UPLOAD_KEY_NOT_OWNED`：Key 未由当前用户申请预签名，或凭证已被伪造；
> - `409 UPLOAD_KEY_CONSUMED`：该凭证已用于完成过上传，不可重复消费；
> - `410 UPLOAD_SESSION_EXPIRED`：凭证超过 1 小时有效期，需重新申请预签名；
> - `400 UPLOAD_OBJECT_NOT_FOUND`：OSS 中不存在该 Key 对应的原图（直传失败或 Key 错误）；
> - `400 UPLOAD_OBJECT_EMPTY`：原图体积为 0；
> - `413 UPLOAD_TOO_LARGE`：原图超过 50MB 上限，超限对象会被服务端清理。

> **V3.2.0 新增字段**：
> - `registration_number`（string）：飞机注册号，2-20 位大写字母/数字/连字符且须以字母或数字开头（如 `B-1234`、`N123AB`）；服务端 trim + 转大写校验。**V4.11 起额外接受 `N/A`（确认无注册号）**，此时跳过机型/航司识别。
>   **V4.1.2-beta.2 起分区条件必填**：仅当 `category = "aviation"` 时必填，缺失或非法返回 `400 { code: "REGISTRATION_REQUIRED" }`（校验先于 OSS 完成调用）；其他分区为选填，空值或非法格式均不阻断，落库为 `null`。未传 `category`（旧客户端）按非航空分区处理。
> - `is_hot`（number/boolean/string，可选）：上传者「愿意推荐为热门图片」意愿标记，接受 `true`/`"true"`/`"1"`/`1`，其余视为未勾选（0）。仅作审核参考，不公开展示。
> - **V4.1.2-beta.3 起 `tags` 强制必填（至少一个第二层标签）**：缺失、空数组或解析后为空时返回 `400 { code: "TAG_OBJECT_REQUIRED", message: "请至少选择一个第二层标签" }`；`tags` 数组元素为第二层标签对象名，落库为 JSON 数组字符串。
> - `structured_tags`（object，可选）：第三层细分标签属性键值扁平对象（如 `{ "机型类型": "宽体机" }`），用于属性维度筛选。
> - **V4.6.1-beta 起「飞行器」对象不再包含「注册号」属性**：注册号统一由独立字段 `registration_number` 采集（上传时自动识别机型/航司），`structured_tags` 不应再提交「注册号」键；服务端启动时幂等清理存量该键，客户端无需处理。
> - **V4.6.2-beta 起「机型」「航司」可由服务端自动写入**：航空分区上传时，服务端按 `registration_number` 识别出的机型/航司会自动合并进 `structured_tags` 的「机型」「航司」键，**仅当客户端未提交对应值时**生效（不覆盖人工填写）。客户端无需显式提交即可在第三层标签筛选中命中。

**响应**:
```json
{
  "success": true,
  "data": {
    "photoId": "000013",
    "key": "photos/1234567890_abc123.jpg",
    "processing": true,
    "url": "/api/photos/image/photos%2F1234567890_abc123.jpg?photoId=000013",
    "thumbnailUrl": "/api/photos/image/photos%2F1234567890_abc123.jpg?photoId=000013"
  }
}
```

> `processing`（V4.13.0）：`true` 表示异步水印/压缩任务已登记；`false` 表示服务端已内联处理完成
> （仅当 `PHOTO_ASYNC_PROCESSING=off` 的排障降级模式）。
> 处理完成前 `url` / `thumbnailUrl` 均指向原图代理地址；Worker 完成后照片的
> `thumbnail_path` / `preview_url` / `detail_key` 会更新为派生图。
> **V4.15.0（Q16）**：水印直接叠加到原图对象并覆盖写回，不再生成独立水印派生图，
> 新照片的 `watermarked_url` 为空，下载回退原图；派生图仅为压缩预览。

### 异步水印与压缩（V4.13.0；V4.15.0 调整）

原图经预签名直传 OSS 后，服务端在完成回调中写入 `photo_tasks` 任务记录，进程内 Worker
（每 3 秒轮询，单次最多处理 3 条）从 OSS 拉取原图，先按 `photos.watermark_config`
将文字水印与底部信息条**直接叠加到原图并覆盖写回原对象**，再在内存中生成三类 WebP 压缩派生图：

| 派生图 | 规格 | 落库字段 |
|--------|------|----------|
| 缩略图 | 最长边 800px，质量 80 | `thumbnail_path` |
| 预览图 | 最长边 1200px，质量 90 | `preview_url` |
| 详情图 | 按原图体积五档缩放（源图已带水印），质量 85 | `detail_key` |

> V4.15.0：不再生成 `watermarked_*` 独立对象（原实现会额外占用一份大图空间）；
> `photo_tasks.original_watermarked` 记录原图是否已叠加水印，任务重试时不会重复叠加。

**详情图缩放比例（PRD 4.3）**：

| 原图体积 | 缩放比例 |
|----------|----------|
| 0 – 500 KB | 100% |
| 500 KB – 1 MB | 80% |
| 1 MB – 5 MB | 60% |
| 5 MB – 10 MB | 50% |
| 10 MB 以上 | 40% |

**任务状态**：`pending` → `processing` → `done`；失败按 30s / 2min / 10min 指数退避重试 3 次，
仍失败标记 `failed`，照片 `processing_status` 同步为 `failed`，详情页回退展示原图，不影响审核与浏览。
服务重启时会把中断的 `processing` 任务重置为 `pending` 重新执行。
处理过程不写入服务器磁盘、不引入 Redis / 独立消息队列；`PHOTO_ASYNC_PROCESSING=off` 时完成回调内联处理（排障用）。
`failed` 任务可由运维重跑：`node -r ts-node/register/transpile-only scripts/requeue-photo-tasks.ts [--photo-id 000123] [--dry-run]`，
脚本会把任务重置为 `pending` 并清空错误与尝试次数，Worker 下一轮自动重新处理。

### 直接上传图片

**POST** `/api/photos/upload`

**请求头**:
```
Authorization: Bearer <token>（V1.5.0 起强制登录，未登录返回 401）
Content-Type: multipart/form-data
```

**V1.7.0 权限检查**：被封禁/禁用用户返回 `401 { code: "USER_BANNED" / "USER_DISABLED" }`；`can_upload=0` 返回 `403 { code: "PERMISSION_DENIED" }`。

**请求体**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| image | file | 是 | 图片文件（JPG/PNG/WebP/HEIC，最大50MB） |
| category | string | 是 | 照片分区（aviation/railway/automobile），未提供时返回 400 `请选择照片分区` |
| registration_number | string | 条件必填 | 飞机注册号（V3.2.0）：2-20 位大写字母/数字/连字符且须以字母或数字开头（如 `B-1234`），**V4.11 起额外接受 `N/A`（确认无注册号）**。**V4.1.2-beta.2 起仅 `category=aviation` 时必填**，缺失或非法返回 400 `{ code: "REGISTRATION_REQUIRED" }`；其他分区选填，空值或非法格式不阻断，落库为 `null` |
| aircraft_type / airline | — | 只读 | V4.6.0-beta：服务端按 `registration_number` 自动识别后写入，客户端**无需也不应提交**；识别失败时落库为 `""`，不影响上传。V4.11 起 `registration_number=N/A` 时跳过识别 |
| is_hot | string | 否 | 「愿意推荐为热门图片」意愿标记（V3.2.0）：`true`/`1` 视为勾选，其余为未勾选（0）；仅作审核参考，不公开展示 |
| title | string | 否 | 照片标题，默认"未命名照片" |
| tags | string/array | 是 | 标签名数组（V4.1.2-beta.3 起强制必填）：至少一个；为空返回 400 `{ code: "TAG_OBJECT_REQUIRED" }`。V4.11 起使用 PRD 定稿的三大板块标签清单（航空 19 / 铁路 20 / 汽车 11），前端按分区提供多选 |
| structured_tags | string/object | 否 | 第三层细分标签属性键值扁平对象（V4.1.2-beta.3），如 `{"机型类型":"宽体机"}`，用于属性维度筛选。V4.11 起上传页按分区写入：航空 `拍摄时间/机型`、铁路 `拍摄时间/车号/车型/拍摄线路/所属局段`、汽车 `拍摄时间/车辆编号/车型`；详情页按分区读取展示 |
| description | string | 否 | 照片描述 |
| camera_model | string | 否 | 相机型号 |
| vehicle | string | 否 | 拍摄设备 |
| location | string | 否 | 拍摄地点 |
| focal_length | string | 否 | 焦距 |
| iso | number | 否 | ISO |
| shutter_speed | string | 否 | 快门速度 |
| aperture | string | 否 | 光圈 |
| width | number | 否 | 图片宽度 |
| height | number | 否 | 图片高度 |
| watermarkText | string | 否 | 水印文本（未提供或空字符串则跳过水印合成） |
| watermarkX | number | 否 | 水印锚点（文本中心）X 坐标，**单位：最终预览图宽度的百分比 0-100**；0=左边缘、50=水平居中、100=右边缘 |
| watermarkY | number | 否 | 水印锚点（文本中心）Y 坐标，**单位：最终预览图高度的百分比 0-100**；0=上边缘、50=垂直居中、100=下边缘 |
| watermarkOpacity | number | 否 | 水印不透明度，**单位：0-1 浮点数**（例如 0.6 = 60% 不透明）；后端兜底默认 0.6 |
| watermarkSize | number | 否 | 水印字号，**语义：长边 1200px 的预览图上的字号（CSS px）**；后端按最终预览图长边/1200 线性缩放，保证不同分辨率下水印视觉比例一致。默认 32 |
| structured_tags | string | 否 | 结构化标签 JSON |

**响应**:
```json
{
  "success": true,
  "data": {
    "photoId": "000014",
    "thumbnailUrl": "/api/photos/image/photos%2Fthumbnails%2F000014_thumb.webp",
    "previewUrl": "/api/photos/image/photos%2Fpreview%2F000014_preview.webp",
    "watermarkedUrl": "/api/photos/image/photos%2Fwatermarked%2F000014_watermarked.webp"
  }
}
```

**说明**:
- 新照片状态固定为 `pending`，需管理员审核后才会在前台展示
- 标题、描述、标签、结构化标签会进行敏感词校验，包含敏感词时返回 400
- 缺少 `category` 字段时返回 400 `{ success: false, message: "请选择照片分区" }`
- **V4.9.0 峰值保护**：
  - 限流：IP 10 次/分 + 登录用户 5 次/分（同一口径也作用于 `/upload/presigned` 与 `/upload/complete` 的 IP 限流）。
  - 并发闸门：同时在途直传最多 2 个（`UPLOAD_MAX_CONCURRENCY` 可调），超限返回 `503 { code: "UPLOAD_BUSY" }`，响应带 `Retry-After`，客户端应退避重试；请求在 multer 解析大文件前即被拒绝。
  - 动态超时：按 `Content-Length` 计算 `60s + 3s/MB`（下限 60s、上限 300s），超时返回 `408 { code: "UPLOAD_TIMEOUT" }`；nginx 对应 location 代理超时为 300s。
  - 成功率/延迟指标：`register` 与 `upload` 两个通道的 5 分钟窗口数据见「核心链路指标（管理端）」。
- **水印底部信息条（V4.5.0 起）**：提供 `watermarkText` 时，水印图在完成文字水印合成后，会在画面下方**额外扩展**一块等宽纯黑（RGB 0,0,0 / alpha 1）信息条，不覆盖、不裁切画面本体；条内居中两行白字，第一行为固定站名 `TLRphotos`，第二行为 `© {年份} {上传者用户名}`（用户名取自当前登录用户，缺失时回落 `TLRphotos 用户`）。信息条为水印图的一部分，下载水印图时随图一并获得。布局比例：条高 = 短边 × 11%（下限 48px，上限图高 40%），文字可用宽度 = 图宽 × 92%，两行字号 = 条高 × 30% / 26%（下限 10px，仍超宽则截断补 `…`），行中心位于条内 36% / 74%。接口入参无新增字段，无需客户端额外分步操作。

---

## 航空器信息查询 (Aircraft, V4.6.0)

### 按注册号查询机型与所属航司

**GET** `/api/aircraft/lookup`

**需登录**：请求头必须包含 `Authorization: Bearer <token>`（上传流程本身已登录）。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| reg | string | 飞机注册号，必填；服务端去空格并转大写，2-20 位字母/数字/连字符 |

**响应（命中）**:
```json
{
  "success": true,
  "data": {
    "registration": "B-2088",
    "aircraft_type": "Boeing 777-300ER",
    "icao_type": "B77W",
    "manufacturer": "Boeing",
    "airline": "Air China",
    "country": "China",
    "source": "adsbdb"
  }
}
```

**错误响应**:
| 状态码 | code | 说明 |
|--------|------|------|
| 400 | `INVALID_REGISTRATION` | 注册号缺失或格式非法 |
| 401 | `AUTH_REQUIRED` | 未登录 / token 失效 |
| 404 | `AIRCRAFT_NOT_FOUND` | 第三方库未收录该注册号，前端应允许用户继续手动填写 |
| 429 | `RATE_LIMITED` | 超过 60 次/分（按 IP），带 `Retry-After` |

**说明**:
- 数据源为免费公开库 `adsbdb`（无需 Key）；服务层已抽象 provider 链，后续可接入付费源而不改接口契约。
- 查询结果写入服务端缓存表 `aircraft_cache`（TTL 90 天），重复查询不再回源；缓存仅保留成功结果，失败下次可重试。
- 上游超时（5 秒）或异常时按「未收录」处理，接口不返回 5xx（除本服务自身异常）。
- 本接口只做查询回显，**不写入照片**；落库发生在上传接口（`POST /api/photos/upload` 与 `/upload/complete`），由服务端按 `registration_number` 自动写入 `aircraft_type` / `airline`。

---

## 文章接口 (Articles)

### 获取文章列表

**GET** `/api/articles`

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "article_001",
      "title": "Markdown 和 LaTeX 测试文章",
      "excerpt": "本文包含了 Markdown 的所有主要语法...",
      "cover_image": "https://picsum.photos/seed/article1/400/300",
      "author": "TLR工作室",
      "published_at": "2024-07-01T10:00:00Z",
      "read_count": 1234,
      "like_count": 89,
      "comment_count": 23,
      "tags": ["技术", "Markdown", "LaTeX"]
    }
  ]
}
```

### 获取文章详情

**GET** `/api/articles/:id`

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "article_001",
    "title": "Markdown 和 LaTeX 测试文章",
    "excerpt": "本文包含了 Markdown 的所有主要语法...",
    "content_path": "/articles/test-markdown-latex.md",
    "cover_image": "https://picsum.photos/seed/article1/400/300",
    "author": "TLR工作室",
    "published_at": "2024-07-01T10:00:00Z",
    "read_count": 1234,
    "like_count": 89,
    "comment_count": 23,
    "tags": ["技术", "Markdown", "LaTeX"]
  }
}
```

### 获取文章内容

**GET** `/api/articles/:id/content`

**响应**:
```json
{
  "success": true,
  "data": "# Markdown 标题\n\n正文内容..."
}
```

### 点赞文章

**POST** `/api/articles/:id/like`

**请求体**:
```json
{
  "userId": "anonymous"
}
```

**响应**:
```json
{
  "success": true,
  "data": {
    "like_count": 90
  }
}
```

### 取消点赞文章

**DELETE** `/api/articles/:id/like`

**请求体**:
```json
{
  "userId": "anonymous"
}
```

**响应**:
```json
{
  "success": true,
  "data": {
    "like_count": 89
  }
}
```

### 增加阅读量

**POST** `/api/articles/:id/view`

**响应**:
```json
{
  "success": true,
  "data": {
    "read_count": 1235
  }
}
```

---

## 评论接口 (Comments, V3.0.0)

> ⚠️ V3.0.0 破坏性变更：旧端点 `GET/POST /api/articles/:id/comments` 已移除（调用返回 404）；评论表重建为通用主题模型。旧单层评论已迁移为 `subject_type=article` 的 L1 主评论（作者/内容/时间戳不变，`user_id` 为空，仅管理员可删）。

### 层级模型（严格三级）

评论以通用主题 `(subject_type, subject_id)` 挂载，一期 `subject_type ∈ {photo, article}`：

| 层级 | 含义 | parent_id 指向 | depth |
|------|------|----------------|-------|
| L1 | 针对照片/文章的主评论 | null | 1 |
| L2 | 主评论下的直接回复 | L1 id | 2 |
| L3 | 回复之间的互相引用回复 | 被回复的 L2/L3 id | 3 |

- 对 L3 再回复时，新节点 `depth` 仍为 **3**，`parent_id` 指向被回复节点，正文以"回复 @用户"前缀**平铺**展示；系统永不产生 depth=4。
- 线程内每条评论都冗余 `root_id`（L1 id）。

> **V4.0.0 回复通知**：`subject_type` 自 V3.1.0 论坛上线起已含 `thread`（论坛帖子）。回复类评论（提供 `parent_id`）在被回复人存在且非本人（自回复不打扰）、主题未删除时，向被回复人发送 `forum_reply` 站内信（`title="回复 @回复人"`，`content="{回复人} 回复了你在《{主题标题}》下的评论"`，`related_type`/`related_id` 指向评论主题，供前端跳转）；被回复人为历史迁移评论（user_id 为空）时静默跳过，通知失败仅告警、不影响评论发布。

**评论行字段**：`id, subject_type, subject_id, root_id, parent_id, depth, user_id, author, reply_to_user_id, reply_to_user_name, content, like_count, created_at`；登录态读取时附加 `is_liked`。

### 生命周期（归档 / 回迁）

- **基础留存**：L1 发布后本地保留 `COMMENT_RETAIN_DAYS`（默认 10）天。
- **每日归档作业**：服务启动 30s 后执行一次，此后每 24h 一次（进程内加锁，单实例执行）。对超期且非 pinned 的线程：将整楼序列化为 JSON 上传 OSS（`comments-archive/{rootId}.json`）→ 校验对象存在与大小 → 写归档索引 → 删除本地 comments/likes/heat 行并扣减主题 `comment_count`。
- **热度续期**（启发式算法，非 ML）：依据回复数、全楼点赞数、时间衰减计算热度分，并以近 `COMMENT_VELOCITY_WINDOW_DAYS`（默认 2）天增量计算增速、线性外推 `COMMENT_PREDICTION_DAYS`（默认 7）天：
  - `hot`：`retain_until` 滚动续期为 `now + COMMENT_HOT_EXTRA_DAYS`（默认 7）天；
  - `viral`：长期本地留存至 `root_created_at + COMMENT_VIRAL_DAYS`（默认 365）天；
  - pinned（管理员置顶）线程永不归档。
- **回迁语义**：回复已归档线程时，后端先从 OSS 拉取 JSON，经版本/主题/层级校验后**原样写回**（保留 id 与全部时间戳），再写入新回复；归档索引保留并标记 `rehydrated_at`。
- **读取归档**：客户端先查 IndexedDB 缓存（TTL 7 天）；未命中则调用下方签名 URL 端点取得 24h 预签名 URL，直读 JSON 后回写缓存。签名失效（云端 403）时淘汰缓存并重取。

### 获取 L1 主评论列表

**GET** `/api/comments?subject_type=photo&subject_id=:id&page=1&page_size=20&sort=latest`

**查询参数**：

| 参数 | 必填 | 说明 |
|------|------|------|
| subject_type | 是 | `photo` / `article` |
| subject_id | 是 | 主题 id（≤128 字符） |
| page | 否 | 默认 1 |
| page_size | 否 | 默认 20，上限 50 |
| sort | 否 | `latest`（默认，按创建时间倒序）/ `hottest`（按热度分倒序） |

**响应**（公开读取；携带登录 token 时返回 `is_liked`）：
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "c1",
        "subject_type": "photo",
        "subject_id": "p1",
        "root_id": "c1",
        "parent_id": null,
        "depth": 1,
        "user_id": "u1",
        "author": "alice",
        "author_title": "航空摄影师",
        "reply_to_user_id": null,
        "reply_to_user_name": null,
        "reply_to_user_title": null,
        "content": "拍得真好",
        "like_count": 5,
        "created_at": "2026-10-01T10:00:00Z",
        "is_liked": false,
        "replies": [
          {
            "id": "c2",
            "root_id": "c1",
            "parent_id": "c1",
            "depth": 2,
            "user_id": "u2",
            "author": "bob",
            "reply_to_user_id": null,
            "reply_to_user_name": null,
            "content": "同意",
            "like_count": 0,
            "created_at": "2026-10-02T10:00:00Z",
            "is_liked": false
          }
        ],
        "total_reply_count": 1,
        "has_more_replies": false
      }
    ],
    "archiveThreads": [
      {
        "root_id": "c9",
        "subject_type": "photo",
        "subject_id": "p1",
        "oss_key": "comments-archive/c9.json",
        "archived_at": "2026-10-09T03:00:00Z",
        "root_created_at": "2026-09-20T10:00:00Z",
        "reply_count": 3,
        "heat_tier": "normal",
        "last_reply_at": "2026-09-29T10:00:00Z",
        "rehydrated_at": null
      }
    ],
    "page": 1,
    "pageSize": 20,
    "total": 2,
    "totalPages": 1
  }
}
```

说明：每个 L1 仅内联首批回复（按楼总回复数取至上限），超出时 `has_more_replies=true`，前端用单楼回复端点续载。已回迁（`rehydrated_at != null`）的索引对应线程已在 `items` 活跃列表，客户端不再展示归档提示。

> V4.7.0：评论行的 `author_title` / `reply_to_user_title` 为写入时固化的称号快照（无称号为 `null`），归档评论（OSS JSON）同样保留，前端在作者名/被回复者名后渲染统一小标签。

### 发表主评论 / 回复

**POST** `/api/comments`（须登录且邮箱已确权）

> **V4.1.0 执法门**（认证后、业务逻辑前依次检查）：`can_comment=0` → `403 { code: "PERMISSION_DENIED", message: "您已被禁止发表评论" }`；活跃二级处罚 capabilities 含 `comment` → `403 { code: "COMMENT_BANNED", message: "您的账号评论功能已被限制，如有疑问请联系管理员" }`。照片评论与帖子回复共用本入口。

**请求体**：
```json
{
  "subject_type": "photo",
  "subject_id": "p1",
  "parent_id": "c1",
  "root_id": "c1",
  "content": "回复内容，≤1000 字"
}
```

- 发表 L1：省略 `parent_id` / `root_id`。
- 回复活跃线程：提供 `parent_id`（`root_id` 可省略，服务端解析）。
- 回复归档线程：提供归档线程的 `parent_id` 与 `root_id`；若 parent 本地不存在，服务端自动回迁该线程后再写入。
- 不能跨主题回复（`PARENT_SUBJECT_MISMATCH` 400）。

**响应**：`201`，`data` 为新建评论行。

### 单楼回复二次加载

**GET** `/api/comments/:rootId/replies?limit=100&offset=2`

**响应**：
```json
{
  "success": true,
  "data": {
    "items": [],
    "total": 3,
    "limit": 100,
    "offset": 2
  }
}
```

### 点赞 / 取消点赞（幂等）

**POST** `/api/comments/:id/like`（须登录 + 邮箱确权）
**DELETE** `/api/comments/:id/like`（同上）

**响应**：
```json
{
  "success": true,
  "data": { "like_count": 6, "is_liked": true }
}
```

重复点赞 / 未点赞时取消均幂等返回当前状态。

### 删除评论

**DELETE** `/api/comments/:id`（须登录 + 邮箱确权 + 168h 内人机验证状态）

- L1：整楼删除；若线程已归档，同时删除 OSS 对象与归档索引。
- L2/L3：仅删除单条（其下子评论保留，孤儿由前端树算法提升展示）。
- 仅本人可删；V3 迁移产生的历史评论（`user_id` 为空）只能由管理员删除。

**响应**：
```json
{
  "success": true,
  "data": { "deletedThread": true, "removedCount": 4 }
}
```

### 获取归档线程直读 URL

**GET** `/api/comments/archives/:rootId/url`

**响应**（索引存在 → 200）：
```json
{
  "success": true,
  "data": {
    "url": "https://tlr-main.oss-cn-hongkong.aliyuncs.com/comments-archive/c9.json?Expires=...&Signature=...",
    "archived_at": "2026-10-09T03:00:00Z",
    "root_created_at": "2026-09-20T10:00:00Z",
    "reply_count": 3
  }
}
```

索引不存在 → 404 `ARCHIVE_NOT_FOUND`。URL 有效期 24h。

### 评论错误码

| code | HTTP | 说明 |
|------|------|------|
| INVALID_PARAMS | 400 | subject_type / subject_id 等参数不合法 |
| COMMENT_CONTENT_EMPTY | 400 | 内容 trim 后为空 |
| COMMENT_CONTENT_TOO_LONG | 400 | 内容超过 1000 字 |
| PARENT_SUBJECT_MISMATCH | 400 | 不能跨主题回复 |
| AUTH_REQUIRED | 401 | 未登录 |
| EMAIL_VERIFICATION_REQUIRED | 403 | 邮箱未确权 |
| PERMISSION_DENIED | 403 | 管理员已关闭该用户评论能力（`can_comment=0`，V4.1.0） |
| COMMENT_BANNED | 403 | 活跃二级处罚封禁评论能力（V4.1.0） |
| HUMAN_VERIFICATION_REQUIRED | 403 | 删除缺少人机验证状态 |
| COMMENT_DELETE_FORBIDDEN | 403 | 无权删除 |
| SUBJECT_NOT_FOUND | 404 | 评论主题不存在 |
| PARENT_NOT_FOUND | 404 | 被回复评论不存在 |
| COMMENT_NOT_FOUND | 404 | 评论不存在 |
| ARCHIVE_NOT_FOUND | 404 | 归档索引/云对象不存在 |
| ARCHIVE_JOB_LOCKED | 409 | 归档作业正在执行 |

### 管理端点（Admin）

均须管理员 JWT，操作写入 `admin_logs` 审计。

| 方法与路径 | 说明 |
|------------|------|
| `DELETE /api/admin/comments/:id` | 删除任意评论（L1 整楼含归档云对象）；审计动作 `comment_delete` |
| `PUT /api/admin/comments/:rootId/pin` | 置顶 / 取消置顶；请求体 `{ "pinned": true }`（缺省 true）；审计动作 `comment_pin` / `comment_unpin` |

---

## 认证接口 (Auth)

> **V2.0.0 账号体系**：**仅支持邮箱**注册与登录（手机/短信通道全面移除）；登录保持「密码校验 → 邮箱验证码确认」两段式；老用户首次登录验码通过即自动完成邮箱确权（`email_verified=1`）；账号无邮箱时进入强制邮箱绑定流程。
>
> **V3.2.0 邮件验证周期化**：邮箱验证码按周期触发，不再每次登录强制验码。用户最近确权时间锚点为 `users.last_email_verified_at`（注册/验码成功/换绑邮箱时刷新）。环境变量 `EMAIL_VERIFY_INTERVAL_DAYS`（逐请求读取，正整数天数）控制触发周期：上次确权距今未超过该周期时登录直接签发 JWT；超过周期或锚点为 NULL 时仍走两段式验码。默认 `30`（每月一次），设 `90` 为每三月一次，设 `0` 或负数恢复 V2.0.0「每次登录均须验码」旧行为。

### 发送邮箱验证码（V2.0.0）

**POST** `/api/auth/email/code/send`

向邮箱发送 6 位数字验证码，用于登录、注册、绑定/更换邮箱三个场景。

**限速**：三层叠加（同一邮箱 60s 冷却 / 同一邮箱 5 次每小时 / 同一 IP 20 次每小时），任一超限返回 `429 RATE_LIMITED` + `Retry-After`。

**请求体**:
```json
{
  "email": "user@example.com",
  "scene": "login",
  "turnstile_token": "0.zzAAA...",
  "bind_ticket": "可选：bind_email 场景的绑定票据"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| email | string | 是 | 邮箱地址（trim + 小写，≤254 字符），非法邮箱格式返回 400 |
| scene | string | 是 | 业务场景：`login` / `register` / `bind_email` |
| turnstile_token | string | 是 | Turnstile 挑战令牌（register 场景 action=register，其余 action=login） |
| bind_ticket | string | 否 | bind_email 场景：无邮箱老用户登录第一段获得的绑定票据（与 JWT 二选一） |

**场景规则**:
- `login`：邮箱必须已注册，否则 404 `EMAIL_NOT_REGISTERED`
- `register`：邮箱必须未注册，否则 409 `ALREADY_REGISTERED`
- `bind_email`：须持有效 bind_ticket（IP 绑定）或有效 JWT；邮箱被**其他账号**占用时 409 `ALREADY_REGISTERED`；两者均无返回 401 `UNAUTHORIZED`

**响应**:
```json
{
  "success": true,
  "data": {
    "channel": "mail",
    "cooldown": 60,
    "expires_minutes": 10,
    "target": "u***@example.com"
  }
}
```

**错误码**:
| HTTP | code | 说明 |
|------|------|------|
| 400 | INVALID_PARAMS | 参数格式错误 / 邮箱格式不正确 / 不支持的场景 |
| 401 | UNAUTHORIZED | bind_email 场景无有效绑定凭证 |
| 403/503 | HUMAN_VERIFICATION_REQUIRED | Turnstile 校验未通过或服务不可用（fail-closed） |
| 404 | EMAIL_NOT_REGISTERED | login 场景邮箱未注册 |
| 409 | ALREADY_REGISTERED | register 场景邮箱已注册 / bind_email 被他人绑定 |
| 429 | RATE_LIMITED | 触发三层限速之一 |
| 500 | OTP_SEND_FAILED | 验证码发送失败（通道侧错误） |
| 502/503 | 邮件通道透传码 | SMTP 发送失败（502）或邮件服务未配置（503） |

### 用户注册（V2.0.0：仅邮箱）

**POST** `/api/auth/register`

**请求体**:
```json
{
  "email": "user@example.com",
  "password": "password123",
  "username": "用户名",
  "code": "123456",
  "turnstile_token": "0.zzAAA...",
  "invite_code": "AIRCRAFT2026"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| email | string | 是 | 邮箱地址（trim + 小写，≤254 字符）；传入手机号形态字符串返回 400 |
| password | string | 是 | 密码（≤200 字符） |
| username | string | 否 | 用户名（≤50 字符） |
| code | string | 是 | 6 位数字验证码（scene=register），须先调用 `/api/auth/email/code/send` 获取 |
| turnstile_token | string | 是 | Turnstile 挑战令牌（action=register），fail-closed |
| invite_code | string | 否 | 邀请码（V4.7.0，选填，4-64 位字母/数字/下划线/连字符，大小写不敏感）。填写时须存在、启用、未过期且次数未用尽，否则返回 400 `INVALID_INVITE_CODE`；校验通过后在用户核心数据写入 `invite_code_id` / `user_title` / `title_granted_at` 并消耗一次可用次数 |

**账号写入规则**：验码通过后建号，`email=邮箱`、`email_verified=1`（注册即确权）。邀请码的校验与消费与建号在同一 `BEGIN IMMEDIATE` 事务内完成，失败整体回滚，不产生半成品用户。

**响应**（201，注册成功视同完成登录，直接签发双令牌）:
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "user_1234567890123",
      "email": "user@example.com",
      "username": "用户名",
      "avatar_url": null,
      "email_verified": 1,
      "title": "航空摄影师",
      "invite_code_id": "inv_1760000000000_1234"
    },
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "session_token": "abc123def456..."
  }
}
```

> `title` 为邀请码授予的专属称号，未使用邀请码或邀请码无效（此时注册被拒绝）时为 `null`；`invite_code_id` 同理。

**错误码**:
| HTTP | code | 说明 |
|------|------|------|
| 400 | INVALID_PARAMS | 参数格式错误 / 邮箱格式不正确 |
| 400 | INVALID_INVITE_CODE | 邀请码不存在 / 已停用 / 已过期 / 次数用尽 / 注册事务内被并发抢用（V4.7.0） |
| 400 | OTP_REQUIRED | 验证码缺失或非 6 位数字 |
| 400 | OTP_EXPIRED | 验证码不存在 / 已使用 / 已过期（提示重新获取） |
| 400 | OTP_MISMATCH | 验证码错误 |
| 400 | OTP_LOCKED | 错误次数超过 5 次被锁定，需重新获取 |
| 403/503 | HUMAN_VERIFICATION_REQUIRED | Turnstile 校验未通过或服务不可用 |
| 409 | ALREADY_REGISTERED | 邮箱已被注册 |
| 429 | RATE_LIMITED | 触发限速（10 次/分/IP） |
| 503 | REGISTER_BUSY | V4.9.0：注册并发闸门已满（默认 4，`REGISTER_MAX_CONCURRENCY` 可调），响应带 `Retry-After`，客户端应退避重试 |
| 500 | REGISTER_FAILED | 注册失败 |

### 用户登录 · 第一步：密码校验（V2.0.0 两段式 / V3.2.0 周期化）

**POST** `/api/auth/login`

> 第一步仅校验密码。默认返回 `otp_required + login_ticket`（**不签发 JWT**），客户端须先调 [`POST /api/auth/email/code/send`](#发送邮箱验证码v200)（scene=login）再调 [`POST /api/auth/login/verify`](#用户登录--第二步邮箱验证码确认v200) 完成确认。
>
> **V3.2.0 周期跳过**：`EMAIL_VERIFY_INTERVAL_DAYS > 0` 且该用户 `last_email_verified_at` 距今未超期时，跳过验证码段，直接签发 JWT（响应结构与第二步成功一致，含 `user/token/session_token`，**不含** `otp_required` 字段）。客户端须同时兼容两种响应：检测到 `otp_required === true` 进入验码段，否则按已登录处理。

**请求体**:
```json
{
  "email": "user@example.com",
  "password": "password123",
  "turnstile_token": "0.zzAAA..."
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| email | string | 是 | 邮箱地址（trim + 小写，≤254 字符）；传入手机号形态字符串返回 400 |
| password | string | 是 | 密码（≤200 字符） |
| turnstile_token | string | 条件 | 人机验证令牌（action=login）：该用户 168h 内已有有效验证状态（同 IP）时可省略，否则必传 |

**响应**（密码校验通过，进入第二步）:
```json
{
  "success": true,
  "data": {
    "otp_required": true,
    "login_ticket": "eyJ1c2VySWQiOi...xxx.c2ln...",
    "expires_minutes": 10
  }
}
```

**响应**（V3.2.0 周期内跳过验码，直接签发）:
```json
{
  "success": true,
  "data": {
    "user": { "id": "u_001", "email": "user@example.com", "username": "飞友" },
    "token": "eyJhbGciOi...",
    "session_token": "sess_xxx"
  }
}
```

**账号无邮箱时的强制绑定响应**（过渡态兜底）`403`:
```json
{
  "success": false,
  "code": "EMAIL_BIND_REQUIRED",
  "message": "该账号尚未绑定邮箱，请先完成邮箱绑定",
  "data": { "bind_ticket": "eyJ1c2VySWQiOi...xxx.c2ln...", "expires_minutes": 10 }
}
```
客户端随后用 bind_ticket 调 `/email/code/send`（bind_email）与 `/email/bind` 完成绑定，绑定成功即完成登录签发。

**错误码**:
| HTTP | code | 说明 |
|------|------|------|
| 400 | INVALID_PARAMS | 参数格式错误 / 邮箱格式不正确 |
| 401 | AUTH_FAILED | 邮箱不存在或密码错误（不细分回显） |
| 401 | AUTH_REJECTED | 账号已被封禁 / 禁用 |
| 403/503 | HUMAN_VERIFICATION_REQUIRED | Turnstile 校验未通过或服务不可用 |
| 403 | EMAIL_BIND_REQUIRED | 账号无邮箱，须先绑定（data.bind_ticket） |
| 429 | RATE_LIMITED | 触发限速（10 次/分/IP） |

### 用户登录 · 第二步：邮箱验证码确认（V2.0.0）

**POST** `/api/auth/login/verify`

校验 `login_ticket`（签名 + 过期 + IP 匹配）后验证邮箱一次性验证码（**验证目标固定为服务端取出的该用户邮箱**，客户端不可传入）；通过后自动 `markEmailVerified` 完成确权（老用户首次登录即确权），再签发 JWT + 会话并建立 168h 人机验证状态。

**限速**：10 次/分/IP，抑制验证码爆破。

**请求体**:
```json
{
  "login_ticket": "eyJ1c2VySWQiOi...xxx.c2ln...",
  "code": "123456"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| login_ticket | string | 是 | 第一步返回的登录票据（≤2048 字符） |
| code | string | 是 | 6 位数字验证码（scene=login） |

**响应**（与注册成功结构一致）:
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "user_1234567890123",
      "email": "user@example.com",
      "username": "用户名",
      "avatar_url": null,
      "email_verified": 1
    },
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    "session_token": "abc123def456..."
  }
}
```

**错误码**:
| HTTP | code | 说明 |
|------|------|------|
| 400 | INVALID_TICKET | 票据格式非法 |
| 400 | OTP_REQUIRED | 验证码缺失或非 6 位数字 |
| 400 | OTP_EXPIRED / OTP_MISMATCH / OTP_LOCKED | 验证码过期 / 错误 / 锁定（语义同注册） |
| 401 | INVALID_TICKET | 票据签名无效 / 已过期 / IP 变更（需重新走第一步） |
| 401 | USER_BANNED / USER_DISABLED | 出票后账号被封禁 / 禁用（签发前复核） |
| 403 | EMAIL_BIND_REQUIRED | 该账号无邮箱（须先走绑定流程） |
| 404 | USER_NOT_FOUND | 用户不存在 |
| 429 | RATE_LIMITED | 触发限速（10 次/分/IP） |
| 500 | LOGIN_FAILED | 登录失败 |

**说明**:
- `session_token` 有效期为 30 天，或连续 7 天无活动自动过期
- **封禁检查**：被封禁用户的现有 JWT 在所有需鉴权接口被 `loadAuthUser` 拦截，返回 `401 { code: "USER_BANNED" }`
- **人机验证**：登录成功（第二步通过）即建立/刷新 168h 验证状态

### 绑定 / 更换邮箱（V2.0.0）

**POST** `/api/auth/email/bind`

支持两种身份凭证：
- **bind_ticket**（无邮箱老用户登录第一段签发）：绑定成功后直接完成登录，签发 JWT + 会话
- **JWT**（已登录用户更换邮箱）：绑定成功返回更新后的用户资料

**请求体**:
```json
{
  "email": "new@example.com",
  "code": "123456",
  "bind_ticket": "可选：绑定票据（与 Authorization 头二选一）",
  "turnstile_token": "0.zzAAA..."
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| email | string | 是 | 新邮箱（trim + 小写，≤254 字符） |
| code | string | 是 | 6 位数字验证码（scene=bind_email，调 `/api/auth/email/code/send` 获取） |
| bind_ticket | string | 否 | 绑定票据；不传时必须携带 `Authorization: Bearer <token>` |
| turnstile_token | string | 是 | Turnstile 挑战令牌（action=login） |

**响应（bind_ticket 路径）**：结构同登录成功（user + token + session_token，`email_verified=1`）。

**响应（JWT 路径，更新后的用户资料）**:
```json
{
  "success": true,
  "data": {
    "id": "user_1234567890123",
    "email": "new@example.com",
    "username": "用户名",
    "avatar_url": null,
    "email_verified": 1
  }
}
```

**错误码**:
| HTTP | code | 说明 |
|------|------|------|
| 400 | INVALID_PARAMS | 邮箱格式不正确 / code 非 6 位数字 |
| 400 | OTP_REQUIRED / OTP_EXPIRED / OTP_MISMATCH / OTP_LOCKED | 验证码相关错误（语义同注册） |
| 401 | INVALID_TICKET | bind_ticket 签名无效 / 过期 / IP 变更 |
| 401 | UNAUTHORIZED | 既无有效票据也未登录 |
| 403/503 | HUMAN_VERIFICATION_REQUIRED | Turnstile 校验未通过或服务不可用 |
| 404 | USER_NOT_FOUND | 用户不存在 |
| 409 | ALREADY_REGISTERED | 邮箱已被其他账号绑定 |
| 500 | BIND_FAILED | 绑定失败 |

### 自动登录（刷新令牌）

**POST** `/api/auth/refresh`

**请求体**:
```json
{
  "session_token": "abc123def456..."
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| session_token | string | 是 | 登录时获取的会话令牌 |

**响应**:
```json
{
  "success": true,
  "data": {
    "user": {
      "id": "user_1234567890123",
      "email": "user@example.com",
      "username": "用户名",
      "avatar_url": null
    },
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
  }
}
```

**说明**:
- 使用 `session_token` 换取新的 JWT token
- 自动更新会话的最后活动时间
- 会话过期或无效时返回 401 错误

### 获取当前用户信息

**GET** `/api/auth/me`

**请求头**:
```
Authorization: Bearer <token>
```

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "user_1234567890123",
    "email": "user@example.com",
    "username": "用户名",
    "avatar_url": null,
    "bio": "个人简介",
    "email_verified": 1,
    "website": "https://example.com",
    "location": "北京市",
    "custom_fields": {},
    "title": "航空摄影师",
    "created_at": "2024-07-01T10:00:00Z"
  }
}
```

> `title`（V4.7.0）：邀请码授予的专属称号，未获称号为 `null`。同一字段也随登录、注册、令牌刷新、更新资料等响应的用户对象返回。

### 更新用户资料

**PUT** `/api/auth/me`

**请求头**:
```
Authorization: Bearer <token>
```

**请求体**:
```json
{
  "username": "新用户名",
  "bio": "个人简介",
  "website": "https://example.com",
  "location": "北京市",
  "custom_fields": {
    "字段名": {
      "value": "字段值",
      "isPrivate": false
    }
  }
}
```

> **V4.12.0 昵称修改限制（PRD 4.4）**：`username` 与实际值不同即计为一次修改，滚动 365 天内最多 3 次；超限返回 `403 { code: "NICKNAME_CHANGE_LIMIT" }`。高权限强制修改走管理端 `PUT /api/admin/users/:id/username`，不受此限制。

> **V4.16.1 增量更新**：本接口只更新请求体中显式提供的字段，未传字段保持原值。头像只能通过 `POST /api/auth/me/avatar` 修改；保存其他资料不会清空 `avatar_url`。

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "user_1234567890123",
    "email": "user@example.com",
    "username": "新用户名",
    "avatar_url": null,
    "bio": "个人简介",
    "email_verified": 1,
    "website": "https://example.com",
    "location": "北京市",
    "custom_fields": {}
  }
}
```

> 邮箱未确权（`email_verified≠1`）时返回 403 `EMAIL_VERIFICATION_REQUIRED`；本接口不接受邮箱/手机号字段，更换邮箱须走 [`POST /api/auth/email/bind`](#绑定--更换邮箱v200)。

### 修改密码

**PUT** `/api/auth/me/password`

**请求头**:
```
Authorization: Bearer <token>
```

**请求体**:
```json
{
  "oldPassword": "旧密码",
  "newPassword": "新密码"
}
```

**响应**:
```json
{
  "success": true,
  "message": "密码修改成功"
}
```

### 上传头像

**POST** `/api/auth/me/avatar`

**请求头**:
```
Authorization: Bearer <token>
Content-Type: multipart/form-data
```

**请求体**:
```
avatar: <file> (JPG/PNG/WebP, 最大5MB)
```

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "user_1234567890123",
    "avatar_url": "/uploads/avatar-1765000000000-<uuid>.png"
  }
}
```

> **V4.16.1 头像链路修复**：上传成功后立即写入 `users.avatar_url`，文件名含时间戳与 UUID（唯一，避免浏览器缓存旧头像）；静态资源由后端 `/uploads/` 提供，前端必须按站点根路径加载，**禁止拼接 `/api` 前缀**（nginx 已将 `/uploads/` 反代至后端）。被替换的旧头像文件会在新头像落库后异步删除。

**错误码**:
| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `AVATAR_UNSUPPORTED_TYPE` | MIME 不是 JPG/PNG/WebP |
| 400 | `AVATAR_INVALID_IMAGE` | 文件内容无法被识别为有效图片（伪造 MIME） |
| 400 | — | 未携带 avatar 文件 |
| 401 | — | 未登录或令牌无效 |
| 403 | `EMAIL_VERIFICATION_REQUIRED` | 邮箱未确权 |
| 403 | `HUMAN_VERIFICATION_REQUIRED` | 未通过人机验证 |
| 413 | `AVATAR_TOO_LARGE` | 文件超过 5MB |

### 我的作品列表（含审核状态，V4.1.2-beta.3 增补）

**GET** `/api/auth/me/photos?status=rejected&page=1&pageSize=20`

**需登录**。返回当前用户的全部作品（含 pending/rejected），`rejection_reason` 为驳回理由；
V4.1.2-beta.3 起联表返回 `reviewer_name`（原审核员用户名，仅 `status=rejected` 时非空），用于「我的作品」与详情页展示审核员编号，不暴露管理员内部 ID。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| status | string | 可选筛选：`pending` / `approved` / `rejected` |
| page | number | 页码，默认 1 |
| pageSize | number | 每页数量，默认 20 |

### 退出登录

**POST** `/api/auth/logout`

**响应**:
```json
{
  "success": true,
  "message": "退出成功"
}
```

---

## 公开用户主页 (Public Users, V4.1.0)

公开用户主页三端点，挂载于 `/api/users`，均无强制鉴权（携带用户 JWT 时用于 `is_self` 判定，无效令牌按匿名处理），限速 **120 次/分/IP**（超限 429 `RATE_LIMITED`）。

**隐私红线**：三端点响应绝不包含 email/IP/`banned_until`/`can_ban_manage` 等隐私或管理字段；`region` 仅存登录时离线解析的省份（不落明文 IP）；待审核/未通过作品不对他人公开（仅本人访问返回计数）。

**错误**：目标用户不存在（或 id 为空）返回 `404 { success: false, code: "USER_NOT_FOUND", message: "用户不存在" }`。

### 获取公开用户档案

**GET** `/api/users/:id/profile`

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "user_1234567890123",
    "username": "飞友甲",
    "avatar_url": null,
    "title": "航空摄影师",
    "region": "广东",
    "joined_days": 64,
    "is_self": false,
    "approved_count": 12,
    "total_views": 3456,
    "public_penalties": [
      { "level": 2, "reason": "恶意刷评", "expires_at": "2026-11-17T08:00:00.000Z", "created_at": "2026-10-18T08:00:00.000Z" }
    ]
  }
}
```

**字段说明**：
- `title`（V4.7.0）：邀请码授予的专属称号，未获称号为 `null`
- `region`：归属省份（登录/注册成功时经 ip2region 离线解析写入 `users.region`，只存省份、不存明文 IP；解析失败静默跳过不影响登录），无数据时兜底「未知」
- `joined_days`：加入天数（注册至今取整，最小 0）
- `public_penalties`：当前活跃处罚公开信息（已撤销/已过期自动过滤），仅映射 `level`/`reason`/`expires_at`/`created_at` 四字段，不含 capabilities 与撤销留痕等内部字段
- `is_self`：请求 JWT 解析出的用户与目标一致时为 `true`；本人访问额外返回 `pending_count`/`rejected_count`（待审核/未通过作品计数，他人不可见）

### 获取用户公开作品列表

**GET** `/api/users/:id/photos?page=1&page_size=12&category=aviation`

仅返回 `status=approved` 的作品；`page` 默认 1，`page_size` 默认 12、上限 50；`category` 可选分区筛选（aviation/railway/automobile，参数化精确匹配）。

**响应**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "000001",
        "title": "城市天际线",
        "thumbnail_path": "/api/photos/image/photos%2Fthumbnails%2F000001_thumb.webp?photoId=000001",
        "preview_url": "/api/photos/image/photos%2Fpreview%2F000001_preview.webp?photoId=000001",
        "tags": ["城市", "航拍"],
        "width": 1200,
        "height": 800,
        "category": "aviation",
        "likes": 1256,
        "views": 8932,
        "created_at": "2024-05-15T18:30:00Z"
      }
    ],
    "total": 12,
    "page": 1,
    "page_size": 12
  }
}
```

缩略图/预览图均转换为代理 URL（`preview_url` 缺失时为 `null`）；`tags` 解析为字符串数组。

### 获取用户公开论坛发帖记录

**GET** `/api/users/:id/threads?page=1&page_size=10`

仅返回 `status=published` 的帖子；`page` 默认 1，`page_size` 默认 10、上限 50。

**响应**:
```json
{
  "success": true,
  "data": {
    "items": [
      { "id": "uuid", "title": "帖子标题", "board_id": "aviation", "reply_count": 3, "like_count": 5, "created_at": "2026-10-17T08:00:00.000Z" }
    ],
    "total": 1,
    "page": 1,
    "page_size": 10
  }
}
```

---

## 人机验证 (Human Verification, V1.8.0)

基于 Cloudflare Turnstile 的人机认证机制，保护所有高危操作。

### 机制说明

- **验证门（fail-closed）**：下方清单中的高危端点在执行前强制校验人机验证状态；Turnstile 服务未配置或暂不可用时一律拒绝（503），不存在任何绕过通道
- **168 小时有效期**：通过一次验证后 168 小时（7 天）内免重复验证，超时自动过期（定时任务每日清理过期记录）
- **IP 绑定**：验证状态与客户端 IP（X-Forwarded-For 首段）绑定，IP 变更立即失效
- **登出失效**：`POST /api/auth/logout` 成功后立即清除该用户的验证状态
- **登录/注册内联验证**：登录与注册在请求体内直接携带 `turnstile_token`，服务端 canonical siteverify 校验（success === true + action 匹配 + hostname 白名单）通过后方可继续；登录成功即建立 168h 验证状态
- **其余高危操作**：请求被 403 拦截后，前端弹出 Turnstile 验证组件，完成挑战后调用 `POST /api/verification/verify`（管理端调 `/api/admin/verification/verify`）建立验证状态，再重试原操作
- **测试绕过**：仅 `NODE_ENV=test` 且请求携带与 `TEST_BYPASS_TOKEN` 完全匹配的 `tokens` 参数时放行；生产环境该通道物理关闭
- **临时撤销开关（V4.16.2）**：`HUMAN_VERIFICATION_ENABLED=off`（亦接受 `false` / `0` / `disabled`，逐请求读取）时，上述全部校验与 168h 验证门直接放行，请求无需携带 `turnstile_token`；恢复时改回 `on` 或删除该变量并重启后端。前端构建期开关 `VITE_HUMAN_VERIFICATION_ENABLED=false` 同步隐藏 Turnstile 组件，两者需配套切换

### 高危端点清单

| 端点 | 方法 | action | 拦截方式 |
|------|------|--------|----------|
| /api/auth/register | POST | register | 请求体携带 turnstile_token |
| /api/auth/login | POST | login | 请求体携带 turnstile_token（已有有效验证状态时免） |
| /api/auth/me | PUT | update_profile | 403 验证门 |
| /api/auth/me/password | PUT | change_password | 403 验证门 |
| /api/auth/me/avatar | POST | avatar_upload | 403 验证门 |
| /api/photos/upload/presigned | POST | photo_upload | 403 验证门 |
| /api/photos/upload/complete | POST | photo_upload | 403 验证门 |
| /api/photos/upload | POST | photo_upload | 403 验证门 |
| /api/photos/:id | DELETE | photo_delete | 403 验证门 |
| /api/comments/:id | DELETE | photo_delete | 403 验证门（V3.0.0 新增；验证状态与 action 无关） |
| /api/admin/users/:id/ban | POST | admin_user_admin | 403 验证门 |
| /api/admin/users/:id/unban | POST | admin_user_admin | 403 验证门 |
| /api/admin/users/:id/permissions | PUT | admin_user_admin | 403 验证门 |
| /api/admin/users/:id/email | PUT | admin_user_admin | 403 验证门（V2.0.0 新增） |
| /api/admin/users/:id/penalty | POST | admin_user_admin | 403 验证门（V4.1.0 新增） |
| /api/admin/penalties/:id/revoke | POST | admin_user_admin | 403 验证门（V4.1.0 新增） |

### 验证门拦截响应（403）

```json
{
  "success": false,
  "code": "HUMAN_VERIFICATION_REQUIRED",
  "message": "该操作需先完成人机验证，请按页面提示完成验证后重试"
}
```

### 查询验证状态（用户端）

**GET** `/api/verification/status`

**鉴权**: Bearer Token（用户）

**响应**:
```json
{
  "success": true,
  "data": {
    "verified": true,
    "verified_at": "2026-09-05T12:00:00.000Z",
    "expires_at": "2026-09-12T12:00:00.000Z"
  }
}
```

### 提交人机验证（用户端）

**POST** `/api/verification/verify`

**鉴权**: Bearer Token（用户）

**请求体**:
```json
{
  "action": "photo_delete",
  "turnstile_token": "0.zzAAA..."
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| action | string | 是 | 高危操作类型，白名单：login / register / change_password / update_profile / avatar_upload / photo_upload / photo_delete / admin_user_admin |
| turnstile_token | string | 是 | Turnstile widget 返回的令牌（一次性，≤2048 字符） |
| tokens | string | 否 | 测试绕过参数，仅 NODE_ENV=test 且匹配 TEST_BYPASS_TOKEN 时生效 |

**响应**: 同"查询验证状态"

**错误**:
- `403 HUMAN_VERIFICATION_FAILED`：siteverify 校验未通过（token 无效 / action 不匹配 / hostname 不在 TURNSTILE_HOSTNAMES 白名单）
- `503`：Turnstile 服务未配置或暂不可用（fail-closed，一律拒绝）

### 提交人机验证（管理端）

**POST** `/api/admin/verification/verify`

**鉴权**: Bearer Token（管理员）

**请求体**:
```json
{
  "action": "admin_user_admin",
  "turnstile_token": "0.zzAAA..."
}
```

**说明**: `action` 固定为 `admin_user_admin`；校验通过后建立管理员 168h 验证状态（subject_type=admin），与用户态相互独立。

**响应**: 同"查询验证状态"

### 查询验证状态（管理端）

**GET** `/api/admin/verification/status`

**鉴权**: Bearer Token（管理员）

**响应**: 同"查询验证状态"（verified 为管理员当前验证状态）

## 专栏接口 (Column)

### 获取专栏信息

**GET** `/api/column`

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "column_001",
    "name": "航拍技术专栏",
    "description": "探索航拍世界，分享专业技巧，记录精彩瞬间",
    "cover_image": "https://picsum.photos/seed/column/600/400"
  }
}
```

---

## 管理后台接口 (Admin)

**统一请求头**: `Authorization: Bearer <admin_token>`（除登录接口外均需管理员鉴权）

### 管理员登录（V2.0.0：全角色单阶段）

**POST** `/api/admin/login`

**说明**: 登录入口全链路防护：IP 限速（10 次/分钟）→ 严格输入校验 → Turnstile 人机验证 → 失败锁定检查 → bcrypt 常量时间校验。失败提示统一为「用户名或密码错误」，不可枚举用户。**V2.0.0 起超管与审核员统一单阶段登录**：校验通过即直接签发 JWT，不再存在短信第二因素；`/login/sms/send`、`/login/sms/verify` 端点与 `ADMIN_SMS_REQUIRED`、`SUPER_ADMIN_PHONES` 配置均已删除。

**请求体**:
```json
{
  "username": "admin",
  "password": "明文密码",
  "turnstile_token": "Turnstile 令牌（action=admin_login）"
}
```

**参数约束**: `username` 为字符串、trim 后 1–64 字符；`password` 为字符串、1–128 字符；`turnstile_token` 必填（测试环境可用 `tokens=TEST_BYPASS_TOKEN` 绕过）。

**成功响应（全角色统一）** `200`:
```json
{
  "success": true,
  "token": "管理员 JWT（8h，含 iss/aud/tv 声明）",
  "admin": {
    "id": "admin-id",
    "username": "admin",
    "name": "系统管理员",
    "role": "super",
    "zone": null,
    "must_change_password": 0
  }
}
```

**失败响应**:

| 状态码 | code | 触发条件 |
|--------|------|----------|
| 400 | — | 缺失/类型错误/超长入参 |
| 429 | RATE_LIMITED | 同 IP 超过 10 次/分钟（含 Retry-After） |
| 403 | HUMAN_VERIFICATION_FAILED | Turnstile 缺失/无效/action 不符 |
| 403 | ADMIN_LOGIN_LOCKED | 同用户名+同 IP 连续 5 次失败，锁定 15 分钟（`data.retry_after_seconds`） |
| 401 | — | 用户名或密码错误 |


### 修改当前管理员密码

**POST** `/api/admin/me/password`

**鉴权**: Bearer Token（管理员）

**说明**: 凭当前密码与 Turnstile 设置新密码。成功后 `password_hash` 更新、`token_version+1`——**改密前所有已签发 JWT 立即失效**，响应携带新 JWT；同时 `must_change_password=0`，强制改密状态解除。

**请求体**:
```json
{
  "current_password": "当前密码",
  "new_password": "新密码",
  "confirm_password": "新密码确认",
  "turnstile_token": "Turnstile 令牌（action=admin_change_password）"
}
```

**新密码口径**: trim 后 12–128 位、不等于已公开默认密码、不与用户名相同；两次输入必须一致。

**成功响应** `200`:
```json
{
  "success": true,
  "message": "密码修改成功",
  "token": "携带新 tv 的 JWT",
  "admin": { "must_change_password": 0 }
}
```

**强制改密状态说明（PASSWORD_CHANGE_REQUIRED）**: `must_change_password=1` 的账号仅允许 `GET /api/admin/me` 与 `POST /api/admin/me/password`，访问其他任何接口返回 `403` 与 code `PASSWORD_CHANGE_REQUIRED`。超管引导、旧哈希替换、新建管理员均会初始置 1；超管暴露默认密码检测命中时（`ADMIN_FORCE_CHANGE_PASSWORD=on`）置 1。

---

### 获取分区列表

**GET** `/api/admin/zones`

**说明**: 返回全部分区（航空/铁路/汽车），用于管理后台下拉选择框（如创建账户、过滤照片时的分区选择）。

**请求头**:
```
Authorization: Bearer <admin_token>
```

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "aviation",
      "name": "航空",
      "name_en": "Aviation",
      "description": "民用航空相关影像，包括飞行器、机场、地勤等",
      "icon": "✈️"
    },
    {
      "id": "railway",
      "name": "铁路",
      "name_en": "Railway",
      "description": "铁路相关影像，包括列车、车站、线路设施等",
      "icon": "🚆"
    },
    {
      "id": "automobile",
      "name": "汽车",
      "name_en": "Automobile",
      "description": "汽车及其他地面交通相关影像",
      "icon": "🚗"
    }
  ]
}
```

---

## 管理后台用户管理（V1.7.0）

> 以下接口均需 `Authorization: Bearer <admin_token>`，仅 `super` 角色可调用。

### 获取站点用户列表

**GET** `/api/admin/users/list`

**查询参数**:
| 参数 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| page | number | 1 | 页码 |
| pageSize | number | 20 | 每页数量 |
| keyword | string | - | 按用户名或邮箱模糊搜索 |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "user_123",
      "email": "user@example.com",
      "username": "用户名",
      "avatar_url": null,
      "is_active": 1,
      "banned_at": null,
      "can_upload": 1,
      "can_view": 1,
      "can_download": 1,
      "can_like": 1,
      "created_at": "2026-07-15T10:00:00Z",
      "updated_at": "2026-07-15T10:00:00Z"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 156 }
}
```

> **V4.1.0 新增列**：用户行现含 `banned_until`（L3 限时封禁解禁时间，永久封禁为 `null`）、`region`（归属省份，登录/注册时离线解析、仅存省份不存明文 IP）、`can_comment` / `can_forum_post` / `can_ban_manage`（权限项扩至七项的补充三项）。

### 切换用户启用/禁用

**PUT** `/api/admin/users/:id/toggle`

**说明**：翻转 `is_active`（1→0 禁用，0→1 启用），不影响封禁状态。被封禁用户需先解封才能使用此接口。

**响应**:
```json
{ "success": true, "message": "用户已禁用", "data": { "is_active": 0 } }
```

### 封禁用户（V1.7.0 新增）

**POST** `/api/admin/users/:id/ban`

**说明**：设置 `is_active=0` + `banned_at=时间戳`，并删除所有"记住我"会话实现强制下线。被封禁用户：
- 重新登录时返回 `400 { message: "该账号已被封禁" }`
- 现有 JWT 在所有需鉴权接口被拦截，返回 `401 { code: "USER_BANNED" }`

**响应**:
```json
{ "success": true, "message": "用户已封禁" }
```

**审计日志**：`action=ban_user`，`details` 含 `{ username, email, banned_at }`，`ip` 记录操作来源。

### 解封用户（V1.7.0 新增）

**POST** `/api/admin/users/:id/unban`

**说明**：清除 `banned_at` 标记并恢复 `is_active=1`。解封后用户可重新登录。

**响应**:
```json
{ "success": true, "message": "用户已解封" }
```

**审计日志**：`action=unban_user`。

### 更新用户功能权限（V1.7.0 新增 / V4.1.0 扩至七项）

**PUT** `/api/admin/users/:id/permissions`

**鉴权**：`super` + 管理员人机验证门（`ensureHumanVerified`，168h 内同 IP 免重复挑战）。

**说明**：精细化权限控制 — 单独禁用/启用上传、查看、下载、点赞、评论、论坛发帖与封禁管理授权。仅传需变更的字段（0 或 1），未传字段不变；与当前值相同的传入不产生变更记录。

**请求体**（所有字段可选）:
```json
{
  "can_upload": 0,
  "can_view": 1,
  "can_download": 0,
  "can_like": 1,
  "can_comment": 1,
  "can_forum_post": 0,
  "can_ban_manage": 0
}
```

**权限字段说明**:
| 字段 | 禁止后效果 | 拦截接口 |
|------|-----------|---------|
| can_upload | 无法上传新照片 | POST /upload, /upload/presigned, /upload/complete → 403 |
| can_view | 登录态无法查看图片详情/代理图（匿名仍可公开浏览已审核照片） | GET /:id, GET /image/* → 403 |
| can_download | 无法下载图片（下载需登录） | GET /image/*?download=1 → 403 |
| can_like | 无法点赞或取消点赞 | POST/DELETE /:id/like → 403 |
| can_comment | 无法发表评论（V4.1.0 新增） | POST /api/comments → 403 `PERMISSION_DENIED` |
| can_forum_post | 无法在论坛发帖（V4.1.0 新增） | POST /api/forum/threads → 403 `PERMISSION_DENIED` |
| can_ban_manage | 封禁管理授权位（V4.1.0 新增）：仅存储与展示，暂无普通用户执法点 | — |

**响应**:
```json
{
  "success": true,
  "message": "权限已更新",
  "data": { "can_upload": 0, "can_view": 1, "can_download": 0, "can_like": 1, "can_comment": 1, "can_forum_post": 0, "can_ban_manage": 0 }
}
```

无实际变更时返回 `message: "权限未变更"` 与当前七项值。目标用户不存在返回 404。

**审计日志**：`action=update_permissions`，`details` 含 `changes` 对象记录每项 `from→to`（仅记录实际发生变更的字段）。

### 超管代改用户邮箱（V2.0.0 新增）

**PUT** `/api/admin/users/:id/email`

**说明**：当用户无法自行收码换绑（如邮箱废弃）时，由超管代为指定新邮箱。更新后该用户 `email_verified=0`，下次登录必须完成邮箱验证码确认。

**权限**：管理员鉴权 + **仅 `role=super`**（其他角色 403）+ 高危操作人机验证（`ensureHumanVerified`，168h 状态内同 IP 免重复挑战）。

**请求体**:
```json
{
  "email": "new@example.com",
  "turnstile_token": "Turnstile 令牌（action=admin_login）"
}
```

**响应**:
```json
{
  "success": true,
  "message": "邮箱已更新，用户须在下次登录时完成邮箱验证",
  "data": { "email": "new@example.com", "email_verified": 0 }
}
```

**错误码**:
| 状态码 | code | 触发条件 |
|--------|------|----------|
| 400 | — | 邮箱格式不正确 |
| 403 | HUMAN_VERIFICATION_REQUIRED | 人机验证未通过 |
| 404 | — | 目标用户不存在 |
| 409 | ALREADY_REGISTERED | 邮箱已被其他账号绑定 |

**审计日志**：`action=update_user_email`，`target_id` 为用户 ID。

---

## 管理后台统计与监控

### 获取仪表盘系统统计

**GET** `/api/admin/stats`

**需登录**：管理员 token。`zone_master`/`zone_auditor` 仅统计本分区照片，`super` 看全部分区。

**响应**（V1.5.0）:
```json
{
  "success": true,
  "data": {
    "userCount": 156,
    "photoCount": 89,
    "adminCount": 3,
    "todayUploads": 5,
    "pendingCount": 12,
    "zoneName": null
  }
}
```

**字段说明**：
- `zoneName`：当前管理员所属分区名（`zone_master`/`zone_auditor` 时返回，`super` 时为 `null`）；前端用于显示"当前分区：xxx"提示
- `partial_error`：可选，单个统计查询失败时返回错误明细（V1.5.0 改用 `Promise.allSettled` 隔离失败）

### 获取照片审核统计

**GET** `/api/admin/photos/stats`

**需登录**：管理员 token。`zone_master`/`zone_auditor` 仅统计本分区照片。

**响应**（V1.5.0 修复 total 运算符优先级 + 增加 zoneName）:
```json
{
  "success": true,
  "data": {
    "total": 89,
    "pending": 12,
    "approved": 67,
    "rejected": 10,
    "zoneName": "landscape"
  }
}
```

### 仪表盘健康检查（V1.5.0 新增）

**GET** `/api/admin/dashboard/health`

**需登录**：`super` 或 `zone_master` token。

**作用**：检查关键数据一致性，返回 `healthy` 状态与 `issues` 列表。前端 DashboardPage 每 30 秒轮询，异常时显示黄色告警条。后端另有 5 分钟定时任务（`setInterval`），异常时写入 `admin_logs`（action=`dashboard_alert`）。

**检查项**：
- `photos.user_id IS NULL` 数量（应为 0）
- `photo_likes.user_id='anonymous'` 残留（应为 0）
- `article_likes.user_id='anonymous'` 残留（应为 0）
- `photos.status` 非 approved/pending/rejected 的异常状态数（应为 0）
- 近 1 小时 `admin_logs` 中 `dashboard_alert` 数量

**响应**:
```json
{
  "success": true,
  "data": {
    "healthy": true,
    "issues": [],
    "checked_at": "2026-08-25T09:30:00.000Z"
  }
}
```

异常时：
```json
{
  "success": true,
  "data": {
    "healthy": false,
    "issues": ["匿名照片: 5", "anonymous 点赞: 3"],
    "checked_at": "2026-08-25T09:30:00.000Z"
  }
}
```

---

## 通知中心 (Notifications, V4.0.0)

站内通知由业务事件驱动产生：点赞 / 下载 / 热门确认 / 处罚 / 申诉裁决 / 召回 / 论坛回复。**一次性过审（approve）不产生通知**，仅纠错类动作（recall / hot / appeal / penalty）与互动类事件产生通知。所有端点需用户 JWT（`Authorization: Bearer <token>`），数据严格按 `user_id` 隔离。

**通知行字段**：`id, user_id, type, title, content, related_type, related_id, is_read(0/1), created_at`。

**清理策略**：已读通知 90 天后由每日清理任务删除；未读不清理（避免用户长期未登录丢消息）。

### 通知类型枚举

| type | 触发事件 | related 指向 |
|------|----------|--------------|
| photo_liked | 作品收到新点赞（仅点赞状态 false→true 的新增点赞；取消点赞、自赞不通知） | photo |
| photo_downloaded | 作品被他人下载（同一照片 + 下载人 24h 内仅通知一次） | photo |
| photo_hot | 管理员确认作品为热门（重复确认幂等不重复通知） | photo |
| penalty | 三级处罚（警告/功能封禁/账号封禁，标题按级别区分）与处罚撤销回执（标题「处罚已撤销」）（V4.1.0 三级语义） | penalty |
| appeal_approved | 申诉裁决通过，作品恢复「已通过」（回执含答复内容） | appeal |
| appeal_rejected | 申诉裁决驳回，作品维持「未通过」（回执含答复内容） | appeal |
| photo_recalled | 作品被召回重新审核（仅超窗召回通知，窗口内静默召回不通知） | photo |
| forum_reply | 论坛帖子/照片/文章下收到回复（自回复、被回复人缺失不通知） | thread / photo / article |

### 获取通知列表

**GET** `/api/notifications?page=1&limit=20`

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| page | number | 页码，默认 1 |
| limit | number | 每页条数，默认 20，上限 100 |

**响应**（按创建时间倒序）:
```json
{
  "success": true,
  "data": [
    {
      "id": "0d1b2a3c-4d5e-6f70-8a9b-0c1d2e3f4a5b",
      "user_id": "user_1234567890123",
      "type": "photo_liked",
      "title": "作品收到新点赞",
      "content": "您的作品《城市天际线》收到了新的点赞",
      "related_type": "photo",
      "related_id": "000001",
      "is_read": 0,
      "created_at": "2026-10-17T08:30:00.000Z"
    }
  ],
  "pagination": { "page": 1, "limit": 20, "total": 1 }
}
```

### 获取未读数量

**GET** `/api/notifications/unread-count`

**响应**:
```json
{ "success": true, "data": { "count": 3 } }
```

### 标记单条通知已读

**PUT** `/api/notifications/:id/read`

仅限本人通知；通知不存在或不属于当前用户返回 `404 { success: false, message: "通知不存在" }`。

**响应**:
```json
{ "success": true, "message": "已标记为已读" }
```

### 全部标记已读

**PUT** `/api/notifications/read-all`

**响应**:
```json
{ "success": true, "message": "已全部标记为已读", "data": { "changed": 3 } }
```

`changed` 为本次实际标记为已读的条数。

---

## 申诉接口 (Appeals, V4.0.0)

针对被拒绝作品的申诉与双向回执。申诉状态机：`pending → approved / rejected`（管理员裁决）或 `pending → withdrawn`（用户撤回）；撤回或裁决后可对该照片重新发起申诉。

### 发起申诉

**POST** `/api/photos/:id/appeal`

**需登录**（`loadAuthUser` 统一认证）且邮箱已确权（`requireVerifiedEmail`）。

**约束**：
- 仅作品所有者可对本人照片发起申诉（非所有者 403）
- 仅 `status=rejected` 的照片可申诉（其余状态 400）
- **V4.15.0（Q11）**：自动清理（未过审满 30 天）前均可申诉；同一作品 7 天内最多申诉 2 次，
  超出返回 `429 APPEAL_WEEKLY_LIMIT`
- 同一照片已存在 `pending` 申诉时不可重复发起，返回 `409 APPEAL_IN_PROGRESS`（撤回/裁决后可再次发起）

**请求体**:
```json
{ "reason": "认为审核误判的申诉理由" }
```

**响应**（201）:
```json
{ "success": true, "message": "申诉已提交，请等待管理员裁决", "data": { "appeal_id": "7c9e66e1-2b3a-4c5d-8e9f-0a1b2c3d4e5f" } }
```

**错误码**:
| HTTP | code / 说明 |
|------|-------------|
| 401 | AUTH_REQUIRED 未登录 |
| 403 | EMAIL_VERIFICATION_REQUIRED 邮箱未确权 |
| 403 | 仅作品所有者可发起申诉（无 code） |
| 400 | 仅未通过审核的作品可发起申诉 / 请填写申诉理由（无 code） |
| 404 | 照片不存在 |
| 409 | APPEAL_IN_PROGRESS 该作品已有待处理的申诉 |
| 429 | APPEAL_WEEKLY_LIMIT 同一作品 7 天内最多申诉 2 次 |

### 我的申诉列表

**GET** `/api/my-appeals`

**需登录**。返回本人全部申诉（按创建时间倒序），联照片标题与当前照片状态。

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "7c9e66e1-2b3a-4c5d-8e9f-0a1b2c3d4e5f",
      "photo_id": "000013",
      "reason": "认为审核误判的申诉理由",
      "status": "pending",
      "response": null,
      "decided_at": null,
      "created_at": "2026-10-17T08:00:00.000Z",
      "photo_title": "城市天际线",
      "photo_status": "rejected"
    }
  ]
}
```

### 撤回申诉

**DELETE** `/api/my-appeals/:id`

**需登录**。仅 `pending` 状态可撤回；撤回后 `status=withdrawn` 并记录 `decided_at`，可对该照片重新发起申诉。

**响应**:
```json
{ "success": true, "message": "申诉已撤回，可重新发起" }
```

**错误**：申诉不存在或不属于本人返回 404；已处理完毕（非 pending）返回 400「该申诉已处理完毕，无法撤回」。

---

## 管理后台审核纠错 (V4.0.0)

> 以下接口均需 `Authorization: Bearer <admin_token>`，操作写入 `admin_logs` 审计。

### 管理员角色与权限边界（V4.0.0 更新）

| 角色 | 照片审核（approve/reject） | 召回/热门确认/分配 | 用户处罚 | 论坛治理 | 新闻管理 |
|------|---------------------------|--------------------|----------|----------|----------|
| super | 全部分区 | 任意照片 | 全部目标 | ✓ | ✓ |
| zone_master | 仅本分区 | 任意照片 | 本分区用户 + 本区 zone_auditor | ✓ | ✗ |
| zone_auditor | 仅本分区 | recall 仅限本人审核的照片 | ✗（仅可被处罚） | ✗ | ✗ |
| forum_moderator | ✗ | ✗ | ✗ | 仅论坛治理（板块/帖子/评论） | ✗ |
| news_editor | ✗ | ✗ | ✗ | ✗ | 仅新闻管理（创建/编辑/删除/列表） |

- `forum_moderator`（论坛管理员）与 `news_editor`（新闻编辑）为 V4.0.0 新增角色：前者**仅论坛治理**、后者**仅新闻区**，均无照片审核与用户处罚权限（照片审核角色白名单 `PHOTO_AUDIT_ROLES` 锁定为 super/zone_master/zone_auditor）。
- 角色不符统一返回 `403 { success: false, message: "权限不足" }`。
- **V4.1.0 处罚撤销权限与发起权限分离**：L1 警告仅 `super` 可撤销；L2/L3 由 `super`/`zone_master` 撤销（其他角色 `403 BAN_MANAGE_DENIED`），详见[撤销/解除处罚](#撤销解除处罚)。

### 待审核队列（顺序审核软约束，V4.1.2-beta.3）

**GET** `/api/admin/photos/pending?page=1&pageSize=20`

**鉴权**：`PHOTO_AUDIT_ROLES`（super / zone_master / zone_auditor）；后两者仅返回本分区照片，跨区返回 403。

- 排序：`created_at ASC`（上传时间正序，最早待审优先）
- 响应新增 `next_photo_id`：当前分区队首待审照片 ID（无待审为 `null`），前端据此标注「下一张」**软约束提示**，不阻断审核员选择其他照片
- V4.7.0：列表项联表返回 `uploader_name` / `uploader_avatar` / `uploader_title`（上传者称号，未获称号为 `null`）；管理端照片详情 `GET /api/admin/photos/:id` 同样返回 `uploader_title`，前端在用户名后渲染统一小标签

**响应**:
```json
{
  "success": true,
  "data": [ { "id": "000013", "title": "城市天际线", "created_at": "2026-10-20T08:00:00.000Z" } ],
  "pagination": { "page": 1, "pageSize": 20, "total": 12 },
  "next_photo_id": "000013"
}
```

### 更新照片审核信息（V4.10.0）

**PATCH** `/api/admin/photos/:id`

**鉴权**：`PHOTO_AUDIT_ROLES`（super / zone_master / zone_auditor）；后两者仅可修改本分区照片，跨区返回 403「该图片不是你所负责的分区」。

**请求体**（全部字段可选，仅更新传入项；白名单外字段忽略）：

| 字段 | 类型 | 说明 |
|------|------|------|
| registration_number | string \| null | 飞机注册号。空串或 `null` → 落库 `NULL`（表示未填）；`n/a`（任意大小写）→ 归一为 `N/A`（表示审核确认无注册号）；其余值 trim + 转大写后必须匹配 `^[A-Z0-9][A-Z0-9-]{1,19}$` |
| location | string \| null | 拍摄地点文本，trim 后 ≤200 字符；空串 → `NULL` |
| latitude | number \| null | 纬度，`[-90, 90]`；必须与 `longitude` 成对提交 |
| longitude | number \| null | 经度，`[-180, 180]`；与 `latitude` 同时传 `null` 表示清空坐标 |

**联动规则**：`registration_number` 被写成 `N/A` 或 `null` 时，同一条 UPDATE 内清空 `aircraft_type` / `airline`（自动识别的机型与航司失去依据）。

**响应**:
```json
{
  "success": true,
  "data": { "id": "000013", "registration_number": "N/A", "location": "31.230416, 121.473701", "latitude": 31.230416, "longitude": 121.473701 },
  "message": "照片信息已更新"
}
```

**错误码**:

| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `INVALID_REGISTRATION` | 注册号类型非法或格式不匹配 |
| 400 | `INVALID_LOCATION` | 地点非字符串或超过 200 字符 |
| 400 | `INVALID_COORDINATES` | 经纬度未成对提交，或超出有效范围 |
| 403 | — | 非本分区照片 |
| 404 | — | 照片不存在 |

**审计**：写入 `admin_logs`，`action=update_photo_meta`，`details.changes` 记录每个字段的 from→to。

> 管理端照片详情 `GET /api/admin/photos/:id` 返回 `latitude` / `longitude`；公开详情 `GET /api/photos/:id` **不返回**这两个字段。

### 审核通过 / 驳回（V4.0.0 补记 reviewed_by / reviewed_at）

**PUT** `/api/admin/photos/:id/approve`
**PUT** `/api/admin/photos/:id/reject`

**鉴权**：`super` / `zone_master` / `zone_auditor`（后两者仅本分区照片，跨区返回 403「该图片不是你所负责的分区」）。

- **approve**：`status→approved`、清空 `rejection_reason`，并记录 **`reviewed_by`**（审核人管理员 ID）与 **`reviewed_at`**（审核时间 ISO 字符串）——这两个字段是召回权限判定（zone_auditor 仅可召回本人审核的照片）与「我的审核记录」列表的数据来源
- **reject**：请求体 `{ "reason": "驳回理由" }` 必填；`status→rejected` 并写入 `rejection_reason` + `reviewed_by` + `reviewed_at`
- 仅 `pending` 状态可执行，重复审核返回 400「照片状态不是待审核」
- 审核通过**不产生通知**；过审后的纠错请走下方召回接口
- **V4.16.0 精品图**：`approve` 支持请求体 `{ "featured": true }` 在通过审核的同时设为精品图；若上传者未勾选推荐意愿（`is_hot≠1`）返回 400 `FEATURED_CONSENT_REQUIRED`，且照片保持待审核状态。未传 `featured` 或为 `false` 时按普通作品通过，并清空精品图标记

**approve 请求体（可选）**:
```json
{ "featured": true }
```

**召回行为指引**：approve 每次执行都会刷新 `reviewed_at`，即重新起算静默召回窗口。审核通过后 `RECALL_WINDOW_MINUTES`（默认 3 分钟）内召回为**静默召回**（不通知所有者）；超窗召回必须填写原因并向所有者发送 `photo_recalled` 通知。已确认热门的作品不可召回。

**响应**: `{ "success": true, "message": "审核通过" }` / `{ "success": true, "message": "审核拒绝" }`

### 召回已通过照片（三分钟召回两级机制）

**PUT** `/api/admin/photos/:id/recall`

**鉴权**：管理员 JWT。`super`/`zone_master` 可召回任意照片；`zone_auditor` 仅可召回 `reviewed_by=自己` 的照片（无审核记录的历史数据一律 403 拒绝）。

**两级机制**（窗口分钟数 `RECALL_WINDOW_MINUTES` 逐请求读取，默认 3，支持不重启热调）：
1. **窗口内静默召回**：距 `reviewed_at` 未超窗 → 照片回 `pending` 并清空 `reviewed_by`/`reviewed_at`，**不通知所有者**，响应 `data: { "silent": true }`
2. **超窗召回**：`reason` 必填（缺失返回 400 `REASON_REQUIRED`）→ 照片回 `pending`，并向所有者发送 `photo_recalled` 通知（含召回原因与时间），响应 `data: { "silent": false }`

**请求体**（仅超窗召回时必填）:
```json
{ "reason": "超窗召回原因" }
```

**响应**:
```json
{ "success": true, "message": "照片已召回至待审核", "data": { "silent": false } }
```

**错误码**:
| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | HOT_NOT_RECALLABLE | 已确认热门（`is_hot_confirmed=1`）的作品不可召回，须先取消热门标记 |
| 400 | REASON_REQUIRED | 超窗召回未填写原因 |
| 400 | — | 仅已通过的照片可召回（状态非 approved） |
| 403 | — | zone_auditor 召回非本人审核的照片 / 照片无审核记录 |
| 404 | — | 照片不存在 |

### 确认热门

**PUT** `/api/admin/photos/:id/hot`

**鉴权**：管理员 JWT。写入 `is_hot_confirmed=1` 与 `hot_expires_at`（区别于用户上传时的 `is_hot` 意愿标记），并向所有者发送 `photo_hot` 通知。重复确认幂等返回、不重复通知。**已确认热门的照片不可被召回**（返回 `HOT_NOT_RECALLABLE`）。

**请求体**:
```json
{ "days": 30 }
```

`days` 仅接受 `10 / 15 / 30 / 60 / 120 / 360`，缺省或非白名单值按 30 天处理。到期后由每日清理作业自动将 `is_hot_confirmed` 置 0 并清空 `hot_expires_at`，历史已处理数据不做回溯。

**响应**:
```json
{
  "success": true,
  "message": "已确认为热门作品（30 天）",
  "data": { "is_hot_confirmed": 1, "hot_expires_at": "2026-12-14T15:00:00.000Z" }
}
```

### 设置 / 取消精品图（V4.16.0）

**PUT** `/api/admin/photos/:id/featured`

**鉴权**：`PHOTO_AUDIT_ROLES`（`super` / `zone_master` / `zone_auditor`）；分区审核员与分区总审核仅能操作本分区照片（跨区 403）。

**前置条件**：照片必须已通过审核（`status=approved`）；设为精品图时还要求上传者在提交时勾选推荐意愿（`is_hot=1`）。

**请求体**:
```json
{ "featured": true }
```

`featured=true` 写入 `is_featured=1` 与 `featured_at`（当前时间）；`featured=false` 置 0 并清空 `featured_at`。操作写入 `admin_logs`（`set_photo_featured` / `unset_photo_featured`）。

**错误码**:
| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `PHOTO_NOT_APPROVED` | 照片尚未通过审核 |
| 400 | `FEATURED_CONSENT_REQUIRED` | 上传者未勾选精品图推荐意愿（`is_hot≠1`） |
| 403 | — | 非本分区照片 |
| 404 | — | 照片不存在 |

**响应**:
```json
{
  "success": true,
  "message": "已设为精品图",
  "data": { "is_featured": 1, "featured_at": "2026-12-04T12:00:00.000Z" }
}
```

> 召回（`PUT /photos/:id/recall`）与驳回（`reject`）会同步清空精品图标记；首页精品图接口在无精品图时自动回退为热度最高作品。

### 删除已过审照片（V4.12.0）

**DELETE** `/api/admin/photos/:id`

**鉴权**：`PHOTO_AUDIT_ROLES`；分区审核员/分区总审核仅能删除本分区照片（跨区 403）。

**约束**：任意状态照片均可删除（V4.15.0 Q10 取消「未过审不可删」限制）；未过审照片同时受「满 30 天自动清理」约束。删除范围包含 OSS 原图/缩略图/预览图/水印图与点赞、浏览、评论、申诉关联记录。

**响应**:
```json
{ "success": true, "message": "照片已删除" }
```

### 强制修改用户昵称（V4.12.0）

**PUT** `/api/admin/users/:id/username`

**鉴权**：仅 `super`；需管理员人机验证状态。

**请求体**:
```json
{ "username": "new-name" }
```

昵称长度 2-32 字符；不受用户「每年最多修改 3 次」限制，但写入 `nickname_changes`（`changed_by` 记录管理员用户名）并落 `force_rename_user` 审计日志。昵称占用返回 `409 USERNAME_TAKEN`。

**响应**:
```json
{ "success": true, "message": "昵称已修改", "data": { "username": "new-name" } }
```

### 分配审核员

**PUT** `/api/admin/photos/:id/assign`

**鉴权**：管理员 JWT。将照片分配给指定审核员，写入 `photos.assigned_to` 并审计。

**请求体**:
```json
{ "assignee_id": "admin-uuid" }
```

**约束**：分配对象必须是存在且启用的 `zone_auditor` / `zone_master` 管理员，否则返回 400「分配对象必须是分区审核员或分区总审核」或「分配对象已被停用」。

**响应**:
```json
{ "success": true, "message": "照片已分配", "data": { "assigned_to": "admin-uuid", "assignee_name": "auditor01" } }
```

### 我的审核记录

**GET** `/api/admin/my-audits?page=1&pageSize=20&status=approved`

**鉴权**：管理员 JWT。返回当前登录审核员经手（`reviewed_by=自己`）的照片列表，按 `reviewed_at` 倒序，供个人审核历史回溯。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| page | number | 页码，默认 1 |
| pageSize | number | 每页数量，默认 20 |
| status | string | 可选筛选：`pending` / `approved` / `rejected` |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "000013",
      "title": "城市天际线",
      "status": "approved",
      "reviewed_by": "admin-uuid",
      "reviewed_at": "2026-10-17T08:00:00.000Z",
      "thumbnail_path": "/api/photos/image/photos%2Fthumbnails%2F000013_thumb.webp?photoId=000013"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 42 }
}
```

`data` 为照片全字段行（移除 `altitude`，缩略图地址已转换为代理 URL）。

### 三级处罚体系说明（V4.1.0）

处罚统一落 `penalties` 表留痕并通知被处罚者（通知 `type=penalty`），三级语义如下：

| 级别 | 语义 | 时效 | 落效果方式 | 撤销规则（revoke 权限） | 公开范围 |
|------|------|------|-----------|------------------------|----------|
| L1 | 警告 | 无期限（`expires_at` 为空，永不过期） | 仅 penalties 留痕（`capabilities` 存 `[]`），不限制任何能力、不改 users 表 | 仅 `super` 可撤销 | 用户公开主页展示（level/reason/created_at） |
| L2 | 功能封禁 | `days` 必填 30–360 整数，`expires_at = now + days`，到期自动失效 | capabilities 能力快照（`PENALTY_CAPS` 非空子集），各业务路由经 `checkPenaltyCap` 动态执法，**不写 users 表** | `super` / `zone_master` | 用户公开主页展示（含 expires_at） |
| L3 | 账号封禁 | `days` 可选（缺省=永久；提供时须 30–360），限时封禁到期自愈 | 写 `users.banned_at` + `banned_until`（永久为 NULL）+ `is_active=0` + 强制下线全部会话；capabilities 快照固定存 `["all"]` | `super` / `zone_master` | 封禁状态与处罚信息经公开主页 `public_penalties` 间接可见 |

**存量语义迁移**（V4.0.0 两级 → V4.1.0 三级，迁移幂等条件为 `capabilities IS NULL`）：旧一级（限制上传）记录改判为 **L2**（`capabilities='["upload"]'`，期限沿用原 `expires_at`）；旧二级（封禁账号）记录改判为 **L3**（`capabilities='["all"]'`，users 表封禁效果不变）。

**能力白名单与执法点**（`PENALTY_CAPS = ['upload', 'comment', 'forum_post', 'download']`；`'all'` 仅为 L3 快照保留值，不可作为 L2 入参）：

| 能力 | 执法点 | 命中响应 |
|------|--------|----------|
| upload | POST `/api/photos/upload`、`/upload/presigned`、`/upload/complete` | 403 `UPLOAD_BANNED`（message 含解禁时间 YYYY-MM-DD HH:mm） |
| comment | POST `/api/comments`（照片/文章/帖子评论共用入口） | 403 `COMMENT_BANNED` |
| forum_post | POST `/api/forum/threads` | 403 `FORUM_POST_BANNED` |
| download | GET `/api/photos/image/*?download=1`（仅登录用户） | 403 `DOWNLOAD_BANNED`（匿名下载本就 401 需登录，无额外拦截点） |

已撤销（`revoked_at` 非空）或已过期（`expires_at` ≤ 当前时间）的处罚自动失效，无需定时任务；L3 限时封禁到期由登录/鉴权路径（`authService`/`auth.ts`）调用 `clearExpiredBan` 自愈清除 `banned_at/banned_until`（永久封禁 `banned_until` 为空，不自愈）。

### 处罚用户（三级）

**POST** `/api/admin/users/:id/penalty`

**鉴权**：`super` / `zone_master` + 管理员人机验证门（`ensureHumanVerified`，168h 内同 IP 免重复挑战，与封禁端点同口径）。

**请求体**:
```json
{ "level": 2, "reason": "处罚原因（必填，≤500 字）", "capabilities": ["upload", "comment"], "days": 30 }
```

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| level | number | 是 | `1` 警告 / `2` 功能封禁 / `3` 账号封禁，其余值 400 |
| reason | string | 是 | 处罚原因，trim 后必填且 ≤500 字 |
| capabilities | string[] | 仅 L2 必填 | 能力数组，须为 `upload`/`comment`/`forum_post`/`download` 的非空子集，否则 400 `PENALTY_CAPS_INVALID`；L1 固定存 `[]`、L3 固定存 `["all"]` |
| days | number | L2 必填；L3 可选 | 功能封禁天数 30–360 整数（L2 缺失/越界返回 400 `PENALTY_DAYS_INVALID`）；L3 缺省=永久封禁，提供时同样须为 30–360 |

**分级效果**：
- **L1 警告**：仅 penalties 留痕，无任何能力限制、不改 users 表；通知标题「处罚通知：警告」
- **L2 功能封禁**：`expires_at = now + days`，期间勾选能力被执法点拦截；不写 users 表；通知正文列明被封禁能力与自动恢复时间
- **L3 账号封禁**：写 `users.banned_at/banned_until/is_active=0` 并强制下线（删除全部会话）；目标已封禁返回 400「该用户已被封禁」；限时封禁到期自愈解封；通知标题「处罚通知：账号封禁」

**目标解析**：优先按站点用户解析；未命中时按管理员解析，但仅 `zone_auditor` 可被处罚（对 `super`/`zone_master` 处罚返回 403「不允许对超级管理员或分区总审核实施处罚」；`zone_master` 仅可处罚本分区的 `zone_auditor`，对管理员目标仅留痕不落 users 表效果）。

**响应**:
```json
{
  "success": true,
  "message": "已实施功能封禁",
  "data": {
    "id": "0d1b2a3c-...",
    "user_id": "user_1234567890123",
    "level": 2,
    "reason": "恶意刷评",
    "days": 30,
    "expires_at": "2026-11-17T08:00:00.000Z",
    "capabilities": ["upload", "comment"],
    "created_by": "admin-uuid",
    "created_at": "2026-10-18T08:00:00.000Z",
    "revoked_at": null,
    "revoked_by": null
  }
}
```

`message` 按 level 为「已发出警告」/「已实施功能封禁」/「已封禁账号」；L1 时 `days`/`expires_at` 为 `null`、`capabilities` 为 `[]`。

**错误**：400 处罚级别必须为 1、2 或 3 / 请填写处罚原因 / 处罚原因不可超过 500 字 / `PENALTY_CAPS_INVALID`（能力项非法或为空）/ `PENALTY_DAYS_INVALID`（天数越界或缺失）/ 该用户已被封禁（L3 目标）；403 不允许对超级管理员或分区总审核实施处罚 / 分区总审核仅可处罚本分区的分区审核账户；404 用户不存在。

**审计日志**：`action=penalty_user`，`details` 含 `level`/`reason`/（L2 附 `capabilities`）/（L2、L3 附 `days` 与 `expires_at`）/`target_type`（user/admin）。

### 撤销/解除处罚

**POST** `/api/admin/penalties/:id/revoke`

**鉴权**：管理员 JWT + 管理员人机验证门（与处罚端点同口径）。撤销权限按处罚等级判定（与处罚发起权限相互独立）：

| 处罚级别 | 可撤销角色 |
|----------|-----------|
| L1 警告 | 仅 `super` |
| L2 功能封禁 / L3 账号封禁 | `super` / `zone_master` |
| 其他角色（zone_auditor / forum_moderator / news_editor） | 一律 403 `BAN_MANAGE_DENIED`「无权撤销该处罚」 |

**效果**：写 `revoked_at` + `revoked_by` 撤销留痕；**L3 解除**时若该记录是当前生效封禁来源（`users.banned_at` 非空且无其他活跃 L3 记录），同步清除 `banned_at/banned_until` 并恢复 `is_active=1`（与三级处罚落效果对称）；L2 无 users 表效果无需清理。撤销后向被处罚用户发送 `penalty` 通知（标题「处罚已撤销」）。

**响应**:
```json
{
  "success": true,
  "message": "处罚已撤销",
  "data": { "id": "0d1b2a3c-...", "user_id": "user_1234567890123", "level": 2, "revoked_at": "2026-10-18T09:00:00.000Z", "revoked_by": "admin-uuid" }
}
```

**错误码**:
| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | PENALTY_ALREADY_REVOKED | 该处罚已撤销 |
| 403 | BAN_MANAGE_DENIED | 当前角色无权撤销该级别处罚 |
| 404 | — | 处罚记录不存在 |

**审计日志**：`action=revoke_penalty`，`target_type=penalty`。

### 查询处罚历史（V4.1.0 扩展）

**GET** `/api/admin/users/:id/penalties`

**鉴权**：管理员 JWT。返回指定用户的处罚记录（联 `created_by_name` 操作人用户名），按时间倒序；`capabilities` 快照解析为 JSON 数组返回（存储为字符串，解析失败归一化为 `[]`）；V4.1.0 新增返回 `capabilities` / `revoked_at` / `revoked_by` 三字段。目标用户不存在返回 404。

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "0d1b2a3c-...",
      "user_id": "user_1234567890123",
      "level": 2,
      "reason": "恶意刷评",
      "days": 30,
      "expires_at": "2026-11-17T08:00:00.000Z",
      "capabilities": ["upload", "comment"],
      "created_by": "admin-uuid",
      "created_at": "2026-10-18T08:00:00.000Z",
      "revoked_at": null,
      "revoked_by": null,
      "created_by_name": "admin"
    }
  ]
}
```

### 审核员处分记录（V4.1.2-beta.3）

**GET** `/api/admin/warnings?page=1&pageSize=20&admin_id=<可选>`

**鉴权**：仅 `super`（其他角色 403「权限不足」）。返回由申诉裁决判定审核员有责时自动写入的处分记录，按时间倒序。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| admin_id | string | 可选，按被处分审核员过滤 |
| page | number | 页码，默认 1 |
| pageSize | number | 每页数量，默认 20 |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "a1b2c3d4-...",
      "admin_id": "admin-uuid",
      "appeal_id": "7c9e66e1-...",
      "photo_id": "000013",
      "severity": "mistake",
      "reason": "申诉判定：审核失误",
      "created_by": "super-admin-uuid",
      "created_at": "2026-10-23T08:00:00.000Z",
      "admin_name": "auditor01",
      "created_by_name": "admin",
      "photo_title": "城市天际线"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1 }
}
```

> `severity`：`warning`=审核失误（警告留痕）/ `penalty`=审核违规（待处罚）。表结构 `admin_warnings`，仅由申诉裁决 `reviewer_fault` 触发写入。

### 申诉列表（管理侧）

**GET** `/api/admin/appeals?status=pending&page=1&pageSize=20`

**鉴权**：管理员 JWT。联照片标题/状态与申诉人用户名；`pending` 优先置顶，其余按创建时间倒序。
V4.1.2-beta.3 起联表返回原审核员：`original_reviewer_id`（照片 `reviewed_by`）与 `reviewer_name`（审核员用户名），以及裁决后的 `reviewer_fault` / `reviewer_admin_id`。
V4.7.0 起联表返回申诉人称号 `appellant_title`（未获称号为 `null`）。

**查询参数**:
| 参数 | 类型 | 说明 |
|------|------|------|
| status | string | 可选筛选：`pending` / `approved` / `rejected` / `withdrawn`，缺省返回全部 |
| page | number | 页码，默认 1 |
| pageSize | number | 每页数量，默认 20 |

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "7c9e66e1-...",
      "photo_id": "000013",
      "user_id": "user_1234567890123",
      "reason": "认为审核误判的申诉理由",
      "status": "pending",
      "response": null,
      "decided_by": null,
      "decided_at": null,
      "created_at": "2026-10-17T08:00:00.000Z",
      "photo_title": "城市天际线",
      "photo_status": "rejected",
      "appellant_name": "飞友甲",
      "appellant_title": "航空摄影师"
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 1 }
}
```

### 申诉裁决（双向回执）

**PUT** `/api/admin/appeals/:id/decide`

**鉴权**：管理员 JWT。仅 `pending` 申诉可裁决（已处理返回 400「该申诉已处理完毕」）；裁决写 `decided_by`/`decided_at` 并审计；裁决不触碰精修图/预览图等 OSS 对象。

| decision | 效果 | 回执通知 |
|----------|------|----------|
| `approve` | 照片恢复 `approved`、清空 `rejection_reason`、`reviewed_by` 更新为裁决人 | `appeal_approved`（含答复内容） |
| `reject` | 照片维持 `rejected` | `appeal_rejected`（含答复内容） |

**请求体**:
```json
{ "decision": "approve", "response": "裁决答复（必填，作为回执内容）", "reviewer_fault": "none" }
```

**审核员责任判定（V4.1.2-beta.3）**:
| reviewer_fault | 含义 | 效果 |
|----------------|------|------|
| `none`（默认） | 原审核无责 | 按 `decision` 执行 |
| `mistake` | 审核失误 | 强制视为申诉成立（照片恢复 `approved`），写入 `admin_warnings`（severity=`warning`） |
| `violation` | 审核违规 | 强制视为申诉成立（照片恢复 `approved`），写入 `admin_warnings`（severity=`penalty`） |

> 处分记录仅写入原审核员（`photos.reviewed_by`）且排除裁决人本人；裁决结论与 `requested_decision`/`reviewer_fault` 一并写入审计日志。

**响应**:
```json
{ "success": true, "message": "申诉已通过，照片已恢复", "data": { "appeal_id": "7c9e66e1-...", "status": "approved", "reviewer_fault": "none" } }
```

`reject` 时 `message` 为「申诉已驳回」、`data.status` 为 `"rejected"`。

**错误**：400 裁决结论必须为 approve 或 reject / 请填写裁决答复 / 该申诉已处理完毕 / 关联照片已不存在无法恢复；404 申诉不存在。

---

## 论坛治理 (V4.0.0 更新)

`/api/admin/forum/*` 角色门禁收敛为 **`super` / `zone_master` / `forum_moderator`**（`zone_auditor` 不得进入，返回 403「权限不足」）。端点清单与 V3.1.0 一致，V4.0.0 新增约束如下：

| 方法与路径 | 约束 |
|------------|------|
| `GET /api/admin/forum/boards` | 板块列表（含停用） |
| `POST /api/admin/forum/boards` | 板块创建收敛为三大基础板块白名单（航空/铁路/公路），名称不在白名单返回 `400 BOARD_LIMITED`；板块已存在时幂等返回 200（`data.existed=true`），不重复插入 |
| `PUT /api/admin/forum/boards/:id` | 更新板块（名称/描述/图标/排序/启停） |
| `DELETE /api/admin/forum/boards/:id` | 三大基础板块禁止删除，返回 `400 BOARD_PROTECTED`；其余板块仍要求无关联帖子（409） |
| `PUT /api/admin/forum/threads/:id/pin` | 帖子置顶切换，响应 `data: { "is_pinned": 0 或 1 }` |
| `DELETE /api/admin/forum/threads/:id` | 管理员删除帖子（级联），需管理员人机验证门 |

**评论回复通知**：论坛帖子（`subject_type=thread`）与照片/文章下的回复类评论均触发 `forum_reply` 站内信，详见[评论接口](#评论接口-comments-v300)的 V4.0.0 说明。

---

## 新闻区 (News, V4.0.0)

新闻落 `articles` 表（`type='news'`），配图关联 `news_images`（`sort_order` 即数组顺序，首位为封面）。正文以 Markdown 写入 `articles/news/{id}.md`，通过既有 `GET /api/articles/:id/content` 端点读取。

### 新闻管理（管理端）

均需管理员 JWT + `requireRole(['super','news_editor'])`（其他角色 403「权限不足」），操作写入审计日志。

| 方法与路径 | 说明 |
|------------|------|
| `POST /api/admin/news` | 创建新闻，201 返回 `data: { "id": "uuid" }` |
| `PUT /api/admin/news/:id` | 编辑新闻（同创建校验；配图全删全插，事务内保证一致性；V4.15.0 起作者统一为「特邀新闻评论员」） |
| `GET /api/admin/news?page=1&page_size=20` | 新闻管理列表（分页，含作者与配图数；`page_size` 上限 50） |
| `DELETE /api/admin/news/:id` | 删除新闻（硬删，`news_images` 级联清理，正文文件幂等删除） |

**请求体**（POST/PUT 同构）:
```json
{
  "title": "新闻标题（必填，≤200 字）",
  "content": "Markdown 正文（必填）",
  "board_id": "aviation",
  "images": [
    { "photo_id": "000001", "authorization_confirmed": true }
  ]
}
```

**配图规范**：`images` 必填且至少 1 张；每张配图的 `photo_id` 必须为已审核通过（approved）的照片，且 `authorization_confirmed` 必须为 `true`（每张均须确认已获得摄影师授权，硬性要求）。

> **V4.15.0 署名规则**：新建与编辑新闻的作者统一写入「特邀新闻评论员」，忽略提交的管理员姓名。

**管理列表响应**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "title": "新闻标题",
        "excerpt": "摘要（正文压缩空白后前 120 字）",
        "author": "特邀新闻评论员",
        "published_at": "2026-10-17T08:00:00.000Z",
        "board_id": "aviation",
        "image_count": 3
      }
    ],
    "total": 1,
    "page": 1,
    "page_size": 20
  }
}
```

**错误码**:
| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | TITLE_INVALID | 标题必填且不可超过 200 字 |
| 400 | CONTENT_REQUIRED | 新闻正文不能为空 |
| 400 | BOARD_NOT_ALLOWED | 板块不在发布白名单（首批仅支持航空板块） |
| 400 | IMAGES_REQUIRED | 配图缺失（至少 1 张）/ 配图 photo_id 不合法 |
| 400 | AUTHORIZATION_REQUIRED | 配图未确认摄影师授权（`authorization_confirmed ≠ true`） |
| 400 | PHOTO_INVALID | 配图照片不存在或未通过审核 |
| 404 | — | 新闻不存在（PUT / DELETE） |

### 公开新闻列表

**GET** `/api/news?page=1&page_size=10`

公开（无鉴权），按 IP 限速 120 次/分。按发布时间倒序分页，`page_size` 上限 50。

**响应**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "uuid",
        "title": "新闻标题",
        "excerpt": "摘要",
        "board_id": "aviation",
        "author_name": "管理员名",
        "created_at": "2026-10-17T08:00:00.000Z",
        "cover_image": "/api/photos/image/photos%2Fpreview%2F000001_preview.webp?photoId=000001"
      }
    ],
    "total": 1,
    "page": 1,
    "page_size": 10
  }
}
```

`cover_image` 为封面首图（`sort_order` 最小）的代理 URL，优先预览图、其次水印图、最后缩略图；无配图时为 `null`。

### 公开新闻详情

**GET** `/api/news/:id`

**响应**:
```json
{
  "success": true,
  "data": {
    "id": "uuid",
    "title": "新闻标题",
    "excerpt": "摘要",
    "content_path": "/articles/news/uuid.md",
    "board_id": "aviation",
    "author_name": "管理员名",
    "created_at": "2026-10-17T08:00:00.000Z",
    "images": [
      {
        "photo_id": "000001",
        "title": "配图照片标题",
        "thumbnail_url": "/api/photos/image/...?photoId=000001",
        "preview_url": "/api/photos/image/...?photoId=000001"
      }
    ],
    "copyright_notice": "@管理员名 ©TLRphotos 2026 版权所有"
  }
}
```

**字段说明**：
- `images`：按 `sort_order` 升序的配图数组，URL 均为代理 URL；`preview_url` 缺失时回退水印图 URL，两者皆无则为 `null`
- `copyright_notice`：后端拼好的版权声明（`@{作者} ©TLRphotos {当前年} 版权所有`），前端直接展示
- 正文经 `content_path` 调 `GET /api/articles/:id/content` 获取

**错误**：404 新闻不存在。

---

## 公告横幅 (Announcements, V4.1.0)

站点 Top Banner 公告：`is_active=1` 的公告按创建时间倒序作为全站横幅展示。数据落 `announcements` 表（`id`/`title`/`content`/`cover_url`/`is_active`/`created_by`/`created_at`/`updated_at`）。

### 公开公告列表

**GET** `/api/announcements`

公开无鉴权，限速 **120 次/分/IP**。仅返回 `is_active=1` 的公告，按 `created_at` 倒序；**不含 `created_by`**（内部管理员 ID 不对外暴露）。

**响应**:
```json
{
  "success": true,
  "data": [
    {
      "id": "uuid",
      "title": "站点公告标题",
      "content": "公告正文",
      "cover_url": "https://tlrphotos.com/cover.png",
      "created_at": "2026-10-18T08:00:00.000Z",
      "updated_at": "2026-10-18T08:00:00.000Z"
    }
  ]
}
```

`cover_url` 可为 `null`（无封面公告，前端仅展示文字横幅）。

### 公告管理（管理端）

均需管理员 JWT；权限门禁为 **`super` / `news_editor`** 专属（独立于通用 requireRole，返回专属错误码），其他管理角色一律 `403 { code: "ANNOUNCEMENT_DENIED", message: "无公告管理权限" }`。操作写入审计日志（`create_announcement` / `update_announcement` / `publish_announcement` / `unpublish_announcement` / `delete_announcement`）。

| 方法与路径 | 说明 |
|------------|------|
| `GET /api/admin/announcements?page=1&page_size=20` | 公告管理列表（含已下线公告，含 `is_active`/`created_by`）；`page` 默认 1，`page_size` 默认 20、上限 50 |
| `POST /api/admin/announcements` | 创建公告，创建即上线（`is_active=1`），201 返回 `data: { "id": "uuid" }` |
| `PUT /api/admin/announcements/:id` | 编辑公告（同创建校验），刷新 `updated_at` |
| `PUT /api/admin/announcements/:id/toggle` | 上线/下线翻转（`is_active` 1↔0），返回 `data: { "is_active": 0 或 1 }` |
| `DELETE /api/admin/announcements/:id` | 删除公告（硬删） |

**字段校验规则**（POST/PUT 同构，违反返回 `400 { code: "ANNOUNCEMENT_FIELDS_INVALID", message: "公告字段校验失败：…" }`）：
- `title` 必填、≤100 字
- `content` 必填、≤5000 字
- `cover_url` 可选：非空时 ≤500 字且须以 `http://` 或 `https://` 开头，空/未传归一化为 `null`

**请求体**（POST/PUT 同构）:
```json
{
  "title": "公告标题（必填，≤100 字）",
  "content": "公告正文（必填，≤5000 字）",
  "cover_url": "https://tlrphotos.com/cover.png（可选）"
}
```

**错误**：404 `ANNOUNCEMENT_NOT_FOUND`（PUT / toggle / DELETE 目标公告不存在）。

---

## 站点内容 (Site Content, V4.15.0)

合作伙伴与规则文件链接由后台维护，公开接口仅返回 `is_active=1` 的内容，按 `sort_order` 升序。

### 公开接口

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/partners` | 合作伙伴列表（`id/name/description/logo_url/logo_text/sort_order`） |
| GET | `/api/rule-files` | 规则文件列表（`id/title/description/url/size_text/version_text/sort_order`） |

均无鉴权，限速 120 次/分/IP。`logo_url` / `url` 支持 http(s) 绝对地址或站内绝对路径（如 `/rule-files/upload-rules.pdf`）。

### 管理端（`/api/admin/site-content`）

权限门禁：**`super` / `news_editor`**，其他角色返回 `403 SITE_CONTENT_DENIED`。写操作均记审计日志。

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/partners` | 合作伙伴列表（含已下线） |
| POST | `/partners` | 新建（默认上线），201 返回 `data: { id }` |
| PUT | `/partners/:id` | 编辑 |
| PUT | `/partners/:id/toggle` | 上线/下线 |
| DELETE | `/partners/:id` | 删除 |
| GET | `/rule-files` | 规则文件列表（含已下线） |
| POST | `/rule-files` | 新建（默认上线） |
| PUT | `/rule-files/:id` | 编辑 |
| PUT | `/rule-files/:id/toggle` | 上线/下线（下线即撤销前端链接） |
| DELETE | `/rule-files/:id` | 删除 |

**校验**：名称/标题必填 ≤100 字；简介/说明 ≤1000 字；链接必填 ≤500 字符且须为 http(s) 或站内路径；排序为整数。
错误码：`PARTNER_FIELDS_INVALID` / `PARTNER_NOT_FOUND` / `RULE_FILE_FIELDS_INVALID` / `RULE_FILE_NOT_FOUND`。
规则文件更新流程：后台上传新 PDF 静态资源（或新链接）→ 新建规则文件并上线 → 将旧规则文件下线即可，无需重新构建前端。

---

## 关于我们 (About, V4.0.0)

**GET** `/api/about/stats`

公开无鉴权，返回站点公开统计，供「关于我们」页面展示。

**响应**:
```json
{
  "success": true,
  "data": {
    "site_days": 63,
    "approved_count": 173
  }
}
```

**字段说明**：
- `site_days`：站点运行天数（锚定上线日 2026-08-15，上线当日计第 1 天）
- `approved_count`：`status=approved` 的照片总数

---

## EverOS 记忆层 (V1.9.0)

EverOS 是面向 AI Agent 的持久化结构化记忆层。会话消息写入后由云端**异步抽取**为
episode（情节记忆）与 atomic_facts（原子事实），自动去重与矛盾消解；生成回答前先检索召回相关上下文。

**配置**：`EVEROS_API_KEY`（必填，未配置时两个接口返回 503）、`EVEROS_PROJECT_ID`（默认 `tlrphotos`，记忆空间隔离，查询不跨空间）、`EVEROS_BASE_URL`（默认云端 `https://api.evermind.ai`，自托管可覆盖）。

**鉴权**：两个接口均需登录（`Authorization: Bearer <jwt>`），记忆按用户隔离——写入时用户轮次的 `sender_id` 为本人用户 ID，检索只能命中本人记忆。

**机制要点**：
- 写入云端默认异步：返回 `status: "queued"`，通常 5–15 秒后可被检索，无需轮询
- 时间戳由服务端按 unix 毫秒自动生成
- 助手轮次（`role: "assistant"`）使用固定 `sender_id=tlrphotos_assistant`

### POST /api/everos/memory — 写入记忆轮次

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `content` | string | 是 | 消息文本，1–10000 字符 |
| `session_id` | string | 否 | 会话标识（≤128 字符），缺省按用户派生 `session_<userId>` |
| `role` | string | 否 | `user`（默认）/ `assistant` / `tool` |
| `async_mode` | boolean | 否 | 默认 `true`（云端异步抽取，202 queued） |

**请求示例**：
```json
{ "session_id": "chat_2026_09_18", "content": "我喜欢黑白摄影，不喜欢过度饱和", "role": "user" }
```

**成功响应**：
```json
{
  "success": true,
  "data": { "message_count": 1, "status": "queued" }
}
```

**错误**：未登录 401；未配置 503；参数错误 400；EverOS 侧错误透传其状态码（如 401/429/5xx）与消息。

### POST /api/everos/search — 检索记忆

**请求体**：

| 字段 | 类型 | 必填 | 说明 |
|------|------|------|------|
| `query` | string | 是 | 检索文本 |
| `method` | string | 否 | `hybrid`（默认，关键词+向量 RRF 融合）/ `keyword` / `vector` / `agentic` |
| `top_k` | integer | 否 | 1–100，默认 5（聊天），研究场景建议 10 |
| `include_profile` | boolean | 否 | 是否同时返回用户画像条目，默认 false |

**成功响应**：
```json
{
  "success": true,
  "data": {
    "episodes": [
      {
        "id": "6aad26025a2e15798b4386f1",
        "session_id": "chat_2026_09_18",
        "summary": "~200 字摘要",
        "subject": "摄影偏好",
        "episode": "完整叙事文本，可直接拼入 LLM prompt",
        "atomic_facts": [{ "id": "...", "content": "用户偏好黑白摄影" }],
        "score": 0.87
      }
    ],
    "profiles": [],
    "unprocessed_messages": []
  }
}
```

`unprocessed_messages`：当前会话尚未完成异步抽取的最新原始消息（避免刚说完就检索出现空档）。

**典型用法**：Agent 在生成回复前先 `search`，把 `episodes[].episode` 与 `atomic_facts` 作为上下文拼入 prompt；对话轮次通过 `memory` 写入。

---

## 邀请码管理（管理端，V4.7.0）

挂载于 `/api/admin/invites`，**仅 `super` 角色可访问**（`adminAuthMiddleware` + `requireRole(['super'])`，其余角色 403 `权限不足`）。所有写操作记入管理员操作日志（`create_invite_code` / `update_invite_code` / `delete_invite_code`）。

邀请码用于注册时发放用户称号：码本身与称号一一绑定，有效码被注册消费后，用户 `users.invite_code_id` / `user_title` / `title_granted_at` 即固化，未使用邀请码注册的用户无称号。

### 邀请码对象字段

| 字段 | 类型 | 说明 |
|------|------|------|
| id | string | 邀请码内部 ID |
| code | string | 邀请码（统一大写，注册时大小写不敏感） |
| title | string | 对应称号（1-20 字符，注册后作为用户称号展示） |
| airline | string \| null | 关联航司（≤20 字符，可选） |
| max_uses | number | 可用次数上限（默认 1，范围 1-10000） |
| used_count | number | 已使用次数 |
| is_active | number | 1=启用 / 0=停用 |
| expires_at | string \| null | 到期时间（ISO 字符串，空=永久） |
| remark | string \| null | 备注（≤200 字符） |
| created_by | string \| null | 创建管理员 ID |
| created_at / updated_at | string | 时间戳 |

### 获取邀请码列表

**GET** `/api/admin/invites?page=1&page_size=20&keyword=xxx`

| 参数 | 必填 | 说明 |
|------|------|------|
| page | 否 | 默认 1 |
| page_size | 否 | 默认 20，上限 100 |
| keyword | 否 | 模糊匹配 code / title / airline |

**响应**:
```json
{
  "success": true,
  "data": {
    "items": [
      {
        "id": "inv_1760000000000_1234",
        "code": "AIRCRAFT2026",
        "title": "航空摄影师",
        "airline": "中国东方航空",
        "max_uses": 1,
        "used_count": 1,
        "is_active": 1,
        "expires_at": null,
        "remark": "首批内测发放",
        "created_by": "admin_1",
        "created_at": "2026-10-31T02:00:00.000Z",
        "updated_at": "2026-10-31T02:30:00.000Z"
      }
    ],
    "total": 1,
    "page": 1,
    "page_size": 20
  }
}
```

### 创建邀请码

**POST** `/api/admin/invites`

**请求体**:
```json
{
  "code": "AIRCRAFT2026",
  "title": "航空摄影师",
  "airline": "中国东方航空",
  "max_uses": 1,
  "expires_at": "2026-12-31T15:59:59.000Z",
  "remark": "首批内测发放"
}
```

| 参数 | 必填 | 说明 |
|------|------|------|
| code | 否 | 4-64 位字母/数字/下划线/连字符；留空自动生成 10 位大写码（排除易混字符 I/O/0/1） |
| title | 是 | 对应称号，1-20 字符 |
| airline | 否 | ≤20 字符 |
| max_uses | 否 | 1-10000 整数，默认 1（一码一人） |
| expires_at | 否 | ISO 时间字符串，缺省/空=永久 |
| remark | 否 | ≤200 字符 |

**响应**：`201`，`data` 为创建的邀请码对象。

**错误码**：`400 INVALID_PARAMS`（字段校验失败，message 指出具体原因）/ `400 INVITE_CODE_DUPLICATE`（code 已存在）。

### 更新邀请码

**PUT** `/api/admin/invites/:id`

请求体为创建参数的子集（`title` / `airline` / `max_uses` / `expires_at` / `remark` / `is_active`），仅传入字段生效，`code` 不可修改。

- `max_uses` 不得小于 `used_count`，否则 400；
- `expires_at` 传 `null` 或空串表示清除到期时间；
- `is_active` 传 `true/false` 控制启停。

**响应**：`200`，`data` 为更新后的邀请码对象。**错误**：`404` 邀请码不存在（`message: 邀请码不存在`）。

### 删除邀请码

**DELETE** `/api/admin/invites/:id`

仅 `used_count=0` 的邀请码允许删除；已被使用的码返回 `409 { code: "INVITE_CODE_IN_USE", message: "该邀请码已被使用，无法删除，请改为停用" }`（保留审计链路，改用停用）。删除成功返回 `{ "success": true }`。

---

## 核心链路指标与降级（管理端，V4.9.0）

### 获取实时指标

**GET** `/api/admin/metrics`

**鉴权**：管理员 JWT，仅 `super` / `zone_master` 可访问（其余 403）。

**响应**（5 分钟滑动窗口，30s 采样一次）：
```json
{
  "success": true,
  "data": {
    "window_ms": 300000,
    "sampled_at": "2026-10-31T13:30:00.000Z",
    "register": {
      "attempts": 12, "success": 12, "client_error": 0, "failure": 0,
      "success_rate": 1, "p50_ms": 95, "p95_ms": 180, "p99_ms": 210
    },
    "upload": {
      "attempts": 5, "success": 5, "client_error": 0, "failure": 0,
      "success_rate": 1, "p50_ms": 620, "p95_ms": 980, "p99_ms": 1200
    },
    "resources": {
      "cpu_percent": 12.3, "cpu_count": 2, "load1": 0.4,
      "rss_bytes": 107000000, "rss_pct": 3.1,
      "heap_used_bytes": 45000000,
      "system_total_bytes": 3660000000, "system_free_bytes": 780000000
    },
    "alerts": [],
    "degraded_mode": false
  }
}
```

| 字段 | 说明 |
|------|------|
| `attempts` | 窗口内进入处理的请求数（成功 + 4xx + 5xx/超时） |
| `success` / `client_error` / `failure` | 2xx-3xx / 4xx / 5xx·408·闸门 503 |
| `success_rate` | `success / (success + failure)`；样本不足 20 或零失败时为 `null`（避免小样本误报） |
| `p50_ms` / `p95_ms` / `p99_ms` | 成功请求的延迟分位（毫秒） |
| `resources` | 进程 CPU（相对全部核心）、1 分钟负载、RSS 占用率与系统内存 |
| `alerts` | 当前触发的多级告警（`key` / `level=warn\|critical` / `message`） |
| `degraded_mode` | 是否处于降级模式 |

**告警阈值**：注册成功率 <99.9% warn / <99% critical（样本 ≥20）；上传成功率 <99.5% warn / <98% critical（样本 ≥20）；CPU ≥70% warn / ≥90% critical；RSS ≥75% warn / ≥90% critical。

**告警推送**：配置 `ALERT_WEBHOOK_URL`（兼容飞书/企业微信 `{"text": "..."}`）后，每 30s 评估，同指标 10 分钟内去抖，恢复时推送 `[recovered]`；未配置时仅写服务日志。

### 降级模式

环境变量 `DEGRADED_MODE=on`（重启后生效）：非核心模块（`/comments`、`/forum`、`/everos`、`/news`、`/announcements`、`/my-appeals`、`/notifications`）的**写请求**返回：

```json
{ "success": false, "code": "DEGRADED_MODE", "message": "系统当前处于降级模式，该功能暂不可用，请稍后再试" }
```

核心链路（`/auth` 注册登录、`/photos` 列表·详情·上传·图片代理、`/admin`）与所有 GET 读请求不受影响。

---

## 公开配置（V4.10.1）

**GET** `/api/config/public`

**鉴权**：无（仅下发客户端公开凭证）。

用于管理端「拍摄地点」地图选点：高德 JS API 的 Web 端 Key 与安全密钥属客户端公开凭证，由后端环境变量下发，避免固化在前端构建产物中。修改 Key 只需重启后端，无需重新构建前端。

**响应**:
```json
{
  "success": true,
  "data": {
    "amap_js_key": "your-amap-js-key",
    "amap_security_code": "your-amap-security-code",
    "human_verification_enabled": true
  }
}
```

**字段说明**:
- `amap_js_key`：高德 Web 端 Key；未配置时为 `null`
- `amap_security_code`：JS API 2.0 安全密钥（逆地理编码插件必需）；未配置时为 `null`
- `human_verification_enabled`：人机验证是否启用（V4.16.2）；后端 `HUMAN_VERIFICATION_ENABLED=off` 时为 `false`，表示 Turnstile 校验已临时撤销

**缓存**：`Cache-Control: public, max-age=300`（最长 5 分钟生效延迟，重启后端立即生效）。

**安全说明**：接口不返回任何其他环境变量；Key 的实际调用边界由高德控制台的域名白名单保证，部署时需为 `tlrphotos.com` / `www.tlrphotos.com` / `admin.tlrphotos.com` 配置白名单。

---

## 健康检查

**GET** `/api/health`

**响应**:
```json
{
  "success": true,
  "message": "TLRphotos API is running",
  "timestamp": "2024-07-01T10:00:00Z"
}
```
