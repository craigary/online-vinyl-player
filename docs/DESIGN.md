# Online Vinyl Player — 项目设计与架构备忘

本文档汇总了项目前期的产品设计、交互细节与技术架构决策，方便后续开发或切换 Agent 时快速对齐上下文。

---

## 1. 项目定位

- **性质**：个人学习 & 简历展示项目（面向前端 / 全栈工程化与交互质感）。
- **核心功能**：在线黑胶音乐播放器，聚焦**单一歌手**的专辑与曲目播放。
- **已有资源**：
  - 音频文件：存储在 Cloudflare R2
  - 歌词：带时间轴的 `.lrc` 文件（无翻译）
  - 元数据：歌曲名称、专辑名、曲序、时长等 metadata

---

## 2. 技术栈与当前工程底座

- **框架与路由**：`TanStack Start`（`@tanstack/react-start`）+ `TanStack Router`（文件路由 `src/routes/`）、React 19、TypeScript 6、Tailwind CSS v4。
- **工具链**：`Vite+`（`vp run dev` / `vp run build` / `vp check`），已接入 `@nkzw/oxlint-config/vite-plus` 与 `vite-plus/oxlint-plugin`（`vite.config.ts` 中已对 `src/routeTree.gen.ts` 配置 `fmt` 与 `lint` 忽略）。
- **部署与运行时**：Cloudflare Workers（`@cloudflare/vite-plugin` 2.x + `cf` CLI + `cloudflare.config.ts`，已从 `wrangler.jsonc` 迁移清理完毕）。
- **动态 OG 标签**：不再额外引入 Hono；直接在 TanStack Start 路由文件中通过 `head()` 在边缘 SSR 阶段动态输出 `og:title`、`og:image`、`og:description` 等标签。
- **SSR 与水合边界**：`HTMLAudioElement`、陀螺仪 `DeviceOrientationEvent`、`window` 尺寸、`requestAnimationFrame` 等浏览器专属 API 必须放在客户端挂载后执行（`useEffect`、事件回调或 `createClientOnlyFn`），避免 SSR Hydration Mismatch。

---

## 3. 数据与存储方案

### 3.1 Metadata：`src/data/catalog.json`（仓库静态清单）

- 单歌手曲库体量较小（数十至百余首），且读多写少；将 `catalog.json` 直接放项目仓库内，前端与服务端路由共享，导入时顺手构建内存 `Map`（`albumMap`、`trackMap`）实现 $O(1)$ 查找。
- **关键约定**：
  - 所有资源字段只存 **R2 相对 Key**，不写死完整域名，通过环境变量拼接基础 URL。由于 Key 中包含中文、空格、括号及 `+`、`&`、`:` 等字符，拼接 URL（如 `getMediaUrl(key)`）时必须对 Key 按 `/` 分段执行 `encodeURIComponent`（保留路径分隔符 `/`），禁止直接字符串拼接。
  - 封面保留 `cover.key`（页面展示）与 `cover.ogKey`（社交分享 OG 卡片）双字段结构；当前实际曲库中两者共用专辑目录下的 `.jpg` / `.png` 原图，后续可按需将 `cover.key` 单独替换为压缩 `.webp`。
  - 纯音乐 `lyricsKey` 设为 `null`，前端直接展示“纯音乐 / 暂无歌词”，避免无效 R2 404 请求。
  - `duration` 由脚本提前写入精确秒数，避免音频未加载前进度条闪烁。
  - `theme`（`dominant`、`accent`、`isDark`）用于 Coverflow 氛围光、播放页底色与字体明暗对比度。

```json
{
  "version": 1,
  "generatedAt": "2026-11-28T02:00:00.000Z",
  "artist": {
    "name": "歌手名",
    "slug": "artist-slug",
    "bio": "可选，用于首页或默认 OG 描述"
  },
  "albums": [
    {
      "slug": "album-one",
      "title": "专辑名称",
      "releaseDate": "2022",
      "description": "专辑简介，可用于详情页展示和 OG description",
      "cover": {
        "key": "2022 - 专辑名称/cover.jpg",
        "ogKey": "2022 - 专辑名称/cover.jpg"
      },
      "theme": {
        "dominant": "#1f2a38",
        "accent": "#d9a05b",
        "isDark": true
      },
      "vinyl": {
        "variant": "classic-black",
        "discColor": "#141414"
      },
      "tracks": [
        {
          "id": "album-one-1-01",
          "trackNumber": 1,
          "discNumber": 1,
          "side": "A",
          "title": "第一首歌",
          "duration": 243.5,
          "audioKey": "2022 - 专辑名称/01 第一首歌.m4a",
          "lyricsKey": "2022 - 专辑名称/01 第一首歌.lrc"
        },
        {
          "id": "album-one-1-02",
          "trackNumber": 2,
          "discNumber": 1,
          "side": "A",
          "title": "纯音乐序曲",
          "duration": 78.2,
          "audioKey": "2022 - 专辑名称/02 纯音乐序曲.m4a",
          "lyricsKey": null
        }
      ]
    }
  ]
}
```

### 3.2 音频、封面与歌词（Cloudflare R2）

- **实际目录结构**（按 `{年份} - {专辑目录名}/` 混放，如 `2004 - 被禁忌的游戏/`、`2015 - i:O/`）：
  - 封面：`{albumDir}/cover.jpg`（部分专辑为 `{albumDir}/{专辑名}.jpg` 或 `.png`）；目前 `cover.key` 与 `cover.ogKey` 共用原图。
  - 音频：`{albumDir}/{trackPrefix} {title}.{m4a|mp3}`
  - 歌词：`{albumDir}/{trackPrefix} {title}.lrc`（纯音乐在 `catalog.json` 中为 `null`）
- **URL 路径编码**：R2 Key 含有中文、空格、括号及 `+`、`&`、`:` 等 URL 敏感字符，客户端播放器与边缘 SSR 拼接完整地址时，必须按 `/` 拆段后对每段做 `encodeURIComponent`（不能把 `/` 编码掉）。
- **按需加载**：首页与专辑页不加载歌词内容；仅在播放歌曲时按需请求对应 `.lrc` 文件。
- **R2 Headers**：
  - `.lrc` 设置 `Content-Type: text/plain; charset=utf-8` 与长效 `Cache-Control`。
  - 音频确保支持 `Range` 字节流请求与 CORS（便于拖动进度条与后续扩展）。

### 3.3 媒体预处理与同步脚本（规划）

- 计划编写本地 CLI 脚本（如 `scripts/sync-media.ts`，通过 `vpx` 运行；若使用日志输出可在 `vite.config.ts` 的 `lint.overrides` 对 `scripts/**` 关闭 `no-console`）：
  - 扫描本地音频，读取 tag 元数据与精确时长；
  - 压缩生成页面用 WebP 封面与 OG 用 JPG/PNG，并提取主色调 `theme`；
  - 校验 `.lrc` 歌词格式与编码；
  - 增量上传资源到 R2，并自动生成最新 `src/data/catalog.json`。

---

## 4. 页面结构、导航与状态流

### 4.1 三个核心页面 / 视图

1. **Home（`/`）**：3D Coverflow 专辑画廊（无顶部 Tab）。
2. **Album Detail（`/album/$albumSlug`）**：专辑详情与曲目列表（支持按黑胶 `side` A/B 分区，点击曲目开始播放）。
3. **Now Playing（`/play`）**：黑胶唱片转盘 + 唱针动画 + 同步滚动歌词。

### 4.2 悬浮 3 键导航（Bottom Nav / 横屏 Right Nav）

- **左：`Home`** → 返回 Coverflow 首页。
- **中：`Now Playing` Combo Pill（大胶囊）**：
  - 左侧（专辑封面 / 曲目信息区域）→ 跳转到 `/play`（人已在 `/play` 时不再跳转自己）。
  - 右侧（独立 Play / Pause 图标按钮）→ 原地切换播放 / 暂停（注意 `e.stopPropagation()` 防止触发跳转）。
- **右：`Queue`** → 对应**当前正在播放的专辑歌单 / 当前播放队列**，方便随时查看下一首或切歌。

### 4.3 按钮置灰规则

- 当尚未播放任何歌曲（`currentTrack === null`）时，中间 `Now Playing` Combo Pill 与右侧 `Queue` 均为**灰色禁用态**，仅 `Home` 亮起可用。
- 选歌开始播放后，`Now Playing` 与 `Queue` 点亮。

### 4.4 响应式位置与显隐策略

- **位置排版**：移动端竖屏悬浮在**底部（横向排列）**；桌面端 / 横屏移至**右侧（竖向排列）**。
- **各页面显隐策略**：
  - **Home（Coverflow）**：低存在感半透明常驻，或首次进入展示数秒后淡出并在边缘保留微弱视觉锚点（保证可发现性）。
  - **Album Detail（专辑详情页）**：**常驻显示**（避免与列表上下滚动/点歌误触，随时可返回或切去播放页）。
  - **Now Playing（播放页）**：**沉浸式自动隐藏**（移动端点击屏幕空白处或底部呼出，静止 3~4 秒自动淡出；桌面横屏鼠标移入右侧热区滑出、移开收起，边缘保留极细指示条作为锚点）。

---

## 5. 核心交互与播放器引擎设计

### 5.1 首页 3D Coverflow 与体感视差

- **渲染方案**：DOM + CSS 3D Transform（`perspective` + `translate3d` + `rotateY` + `scale`），不引入 Three.js；居中封套表面叠一层随倾斜角变化的 CSS 高光遮罩模拟塑料封套反光。
- **滚动引擎**：Pointer 拖拽 + 鼠标滚轮（纵/横滚轮均映射为横向位移）+ 键盘左右键统一驱动连续虚拟 `offset`（存 `ref` 或 `MotionValue`，避免滚动期间高频 React `setState`），经 `requestAnimationFrame` 实现惯性滑行与弹簧磁吸。
- **防误触与两段点击**：滑动位移小于阈值（如 `6px`）才判定为点击；点击侧边封面先平滑滚动居中聚焦，点击已居中封面进入 `/album/$albumSlug`。
- **重力感应与桌面微视差**：
  - 移动端监听 `deviceorientation`，桌面端以鼠标位置作对称映射，控制舞台小幅度观察视角微视差（限制在 `±6° ~ ±8°`）与封套高光移动（不用于切专辑）。
  - 使用慢速指数移动平均（EMA）动态校准持机基准姿态，兼容坐/躺等不同角度。
  - 兼容 iOS 13+ Safari 的 `DeviceOrientationEvent.requestPermission()`：由用户手势开关触发，未授权或拒绝时静默降级为纯触摸交互。

### 5.2 全局不断音引擎与黑胶动效

- **全局单例**：唯一 `HTMLAudioElement` 与播放状态挂载在路由之外 / `__root.tsx` 全局外壳中，路由切换不断音。
- **高低频状态隔离**：`currentTrack`、`isPlaying`、`lyrics` 等低频状态与每秒多次变化的 `currentTime` 隔离订阅，防止首页 Coverflow 随播放进度高频重渲染。
- **iOS 自动播放限制**：点击歌曲时，必须在用户点击事件的**同步调用链**内执行 `audio.src = ...; audio.play()`，同时异步并行去 R2 拉取 `.lrc` 歌词。
- **黑胶物理旋转与唱针**：
  - 用 `requestAnimationFrame` 维护角速度与角度积分（Lerp 平滑启停阻尼，视觉转速放慢至约 `10~14s` 一圈），避免 CSS `animation-play-state` 急刹急停。
  - 唱片与中间贴纸旋转，顶层扇形光源反光层**固定不动**。
  - 唱针（Tonearm）以支点为 `transform-origin`，随播放状态平滑落针/抬起。

### 5.3 LRC 歌词同步与系统控制

- **高精度同步**：处于 `/play` 且播放中时，通过 `requestAnimationFrame` 读取 `audio.currentTime` 并二分查找当前高亮歌词行，点击歌词行可直接 Seek。
- **防滑动冲突**：用户手动滚动歌词列表时暂停自动居中跟随，停止操作约 `2.5 ~ 3` 秒后恢复跟随当前进度。
- **Media Session API**：接入 `navigator.mediaSession`，同步曲目元数据、封面与播放/暂停/上/下一首/Seek 控制到手机锁屏界面、控制中心与耳机按键。
