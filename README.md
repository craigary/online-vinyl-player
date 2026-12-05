# 李志 FM (Online Vinyl Player)

一个基于 React 与 TanStack Start 构建的在线黑胶唱片播放器，主打拟物黑胶唱机体验、3D 唱片架浏览与移动端交互细节。

![李志 FM](public/og.jpg)

## 界面预览

| 桌面端唱片架                                      | 桌面端播放台                                      |
| ------------------------------------------------- | ------------------------------------------------- |
| ![桌面端唱片架](public/screenshots/desktop-1.jpg) | ![桌面端播放台](public/screenshots/desktop-2.jpg) |

| 移动端唱片架                                     | 移动端播放台                                     |
| ------------------------------------------------ | ------------------------------------------------ |
| ![移动端唱片架](public/screenshots/mobile-1.jpg) | ![移动端播放台](public/screenshots/mobile-2.jpg) |

## 特性

- **3D 唱片架（Coverflow）**：支持拖拽、滚轮、键盘与触摸滑动浏览专辑封面，结合专辑主题色动态切换界面色调与浅/深色模式。
- **拟物黑胶播放台**：包含黑胶唱片旋转、唱臂抬落交互、实时同步歌词（`.lrc`）滚动与后台播放状态持久化。
- **体感交互（Gyroscope）**：支持移动设备陀螺仪倾斜视差效果，并在 iOS 13+ 上通过 Toast 引导用户按需授权体感权限。
- **Liquid Glass 视觉**：基于 `glisse` 与 Tailwind CSS v4 构建的液态玻璃悬浮 Dock、胶囊按钮与 Toast 轻提示。
- **PWA 与离线缓存**：支持 Web App Manifest 安装，以及客户端音频缓存。
- **Cloudflare 原生集成**：
  - 部署于 Cloudflare Workers，支持服务端 SSR 与基于请求地区的曲目可用性过滤（`cf-ipcountry`）。
  - 通过 Cloudflare R2 托管音频、封面与歌词资源，并利用 `/cdn-cgi/image/` 进行同源按需图片压缩。
  - 内置可切换的一方代理统计路由（`/m/s.js`、`/m/api/send`），可选对接 Umami Analytics。

## 技术栈

- **框架**：[React 19](https://react.dev/)、[TanStack Start](https://tanstack.com/start)、[TanStack Router](https://tanstack.com/router)
- **样式与组件**：[Tailwind CSS v4](https://tailwindcss.com/)、[glisse](https://www.npmjs.com/package/glisse)、[Sonner](https://sonner.emilkowal.ski/)
- **工具链**：[Vite+](https://viteplus.dev/) (`vp`)、pnpm
- **部署与媒体**：Cloudflare Workers (`@cloudflare/vite-plugin`、`cf`)、Cloudflare R2

## 快速开始

### 1. 安装依赖

确保已安装 `pnpm`（项目配置为 `12.23.0`）与 Vite+ CLI（`vp`）：

```bash
vp install
# 或
pnpm install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env.local`：

```bash
cp .env.example .env.local
```

环境变量说明（见 `.env.example`）：

| 变量名                      | 说明                                                                         | 是否必填       |
| --------------------------- | ---------------------------------------------------------------------------- | -------------- |
| `VITE_MEDIA_BASE_URL`       | Cloudflare R2 媒体资源公网域名（末尾不带 `/`）。留空时本地将以预览模式运行。 | 可选           |
| `VITE_SITE_URL`             | 站点公网 Origin（用于生成绝对路径的 Open Graph 链接，末尾不带 `/`）。        | 可选           |
| `VITE_UMAMI_WEBSITE_ID`     | Umami Analytics 站点 ID。留空则不加载统计脚本，代理接口亦会拒绝转发。        | 可选           |
| `CLOUDFLARE_ACCOUNT_ID`     | Cloudflare 账号 ID（仅本地执行 `generate:og -- --upload` 时使用）。          | 仅脚本上传需要 |
| `CLOUDFLARE_R2_BUCKET`      | R2 存储桶名称（仅本地脚本上传使用）。                                        | 仅脚本上传需要 |
| `CLOUDFLARE_EMAIL`          | Cloudflare 账号邮箱（仅本地脚本上传使用）。                                  | 仅脚本上传需要 |
| `CLOUDFLARE_GLOBAL_API_KEY` | Cloudflare Global API Key（仅本地脚本上传使用，切勿添加 `VITE_` 前缀）。     | 仅脚本上传需要 |

### 3. 启动本地开发

```bash
pnpm dev
```

默认监听 `http://localhost:3000`（底层执行 `vp dev --port 3000`）。首次启动时 Vite 插件会自动通过 `scripts/build-font.ts` 对 `assets/fonts/` 下的字体进行分片并输出至 `public/fonts/`。

## 常用脚本

```bash
# 生产构建
pnpm build

# 构建并本地预览
pnpm preview

# 构建并部署到 Cloudflare Workers（配置文件见 cloudflare.config.ts）
pnpm deploy

# 生成专辑与曲目 Open Graph 分享图（加 -- --upload 可同步上传到 R2）
pnpm generate:og

# 代码格式、Lint 与类型检查
vp check
```

## 目录结构

```text
├── assets/             # 字体源文件（assets/fonts/）及 SVG 图标/OG 模板素材
├── public/             # 静态资源、PWA 图标与运行时生成的字体分片（public/fonts/）
├── scripts/            # 构建期字体分片脚本与 OG 图片生成脚本
├── src/
│   ├── components/     # 唱片架、黑胶唱盘、唱臂、PlayerDock、Toaster 等 UI 组件
│   ├── data/           # catalog.json（曲库元数据）与 changelog.ts
│   ├── lib/            # 音频播放器、歌词解析、体感权限、主题、缓存、Umami 等核心逻辑
│   └── routes/         # TanStack Router 文件路由（首页、专辑详情、播放页、Manifest、代理接口）
├── cloudflare.config.ts
└── vite.config.ts
```

## 开源协议与声明

- **源代码**：基于 [MIT License](LICENSE) 开源。
- **第三方字体**：
  - `assets/fonts/ChillJinshuSongTCWideExtraBold.otf`（寒蝉锦书宋）遵循 **SIL Open Font License 1.1 (OFL-1.1)**。
  - `assets/fonts/HONORSansCN-*.ttf`（荣耀字体）遵循 **HONOR Sans Copyright License Agreement**（免费商用，非开源字体协议，字体文件本身的修改与单独分发受官方条款约束）。
- **媒体与曲库数据**：`src/data/catalog.json` 中的专辑/曲目元数据、相关图片及外部音频/歌词资源不包含在 MIT 授权范围内，版权归各自权利人所有，仅作技术演示用途。请勿将受版权保护的音视频文件提交至仓库。
