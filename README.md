# 悟空 · AI 工作平台（Android）

把「悟空」装进口袋：一个还原钉钉 AI 工作台观感的安卓 App。默认走 **Pollinations 免费接口（不需要任何 API Key）**，也可以自己填 Grok 的 Key 接 xAI。

- 包名：`com.wukong.ai`
- versionName 1.0.2 / minSdk 21 / targetSdk 34
- 体积：约 780 KB（无第三方依赖，纯 WebView + 原生桥）

## 功能

| 模块 | 说明 |
| --- | --- |
| 首页 | 按设计稿 1:1 排版：标题、输入卡片、模式胶囊、闪电切模型、精选案例（仅预览）、底部品牌 |
| 对话 | 用户消息为绿色「我」头像 + 浅绿气泡，AI 头像为悟空形象；SSE 流式打字、Markdown 渲染 |
| 模式 | 标准 = Pollinations `openai-fast` 直答；高级 = 同一免费模型 + 「先拆解再结论」的提示词策略 |
| 模型切换 | 闪电按钮打开面板：Pollinations 标准 / 高级 / Grok（自带 Key） |
| 图片解读 | 「+」保留入口，但免费模型没有视觉能力，点击提示「当前免费模型不支持看图」 |
| 历史 | 右上角三横线抽屉，按 今天 / 昨天 / 近 7 天 分组，可跳回旧会话、可删除 |
| 登录 | 邮箱 / 手机号 / 钉钉扫码三种入口（本地演示实现，无后端） |
| 存储 | SharedPreferences 本地保存会话、登录态与 Grok 配置，最多 60 个会话 |

## 模型接入

### 1. 默认：Pollinations 免费接口

- 端点：`POST https://text.pollinations.ai/openai`（OpenAI 兼容，SSE 流式）
- 模型：`openai-fast`
- **无需 Authorization**，所以安装包里没有任何密钥
- 免费档限制（实测）：
  - 每个 IP **45 秒只能提问 1 次**，超出返回 `402 FREE_LIMIT`；App 会提示「请等 N 秒后点重试」，并给出「重试」按钮
  - 单次输入上限约 16000 字符（`413 PAYLOAD_TOO_LARGE`）
  - 不支持图片输入，因此看不了图

### 2. 可选：Grok（自带 Key / 支持中转地址）

「⚡ 切换模型 → Grok」会打开配置面板，填写三项后保存在本机：

| 字段 | 说明 |
| --- | --- |
| 接口地址 | 默认 `https://api.x.ai/v1/chat/completions`，也可填你自己的中转地址 |
| 模型名 | 默认 `grok-4` |
| API Key | 只写进 SharedPreferences，不进安装包、不进仓库 |

> 国内网络直连 `api.x.ai` 通常不通，需要使用可访问的中转地址；否则请留在 Pollinations 免费档。

## 目录结构

```
app/src/main/
├── AndroidManifest.xml
├── java/com/wukong/ai/
│   ├── MainActivity.java     # WebView 容器、外链、返回键、选图
│   └── Bridge.java           # JS 桥：流式请求（可按请求指定 url/key）/ 图片压缩 / 本地存储
├── res/values/               # 应用名、主题
├── res/mipmap-*/             # 启动图标（PNG）
└── assets/                   # 前端页面：index.html / style.css / app.js
build.sh                      # 一键构建 + 签名
```

## 构建

无需 Gradle / Android Studio，直接用 SDK 命令行工具链（aapt2 → javac → d8 → zipalign → apksigner）：

```bash
# 依赖：JDK 17、Android SDK（build-tools;34.0.0、platforms;android-34）
export ANDROID_SDK_ROOT=/path/to/android-sdk
export JAVA_HOME=/path/to/jdk-17
bash build.sh
# 产物：build/wukong-signed.apk（keystore 缺失时会自动生成 keystore/wukong.jks）
```

安装：把 `wukong-signed.apk` 传到手机，允许「安装未知来源应用」后安装即可。

## 二进制资源

以下文件为图片，未以二进制形式提交到仓库，构建前需放入对应目录：

| 文件 | 用途 |
| --- | --- |
| `app/src/main/assets/logo.png` | 首页底部、登录页头像 |
| `app/src/main/assets/ai_avatar.png` | 对话气泡左侧 AI 头像 |
| `app/src/main/assets/case_design.jpg` | 「设计」案例插画（900×349） |
| `app/src/main/assets/case_finance.jpg` | 「财务」案例插画（900×351） |
| `app/src/main/res/mipmap-mdpi~xxxhdpi/ic_launcher.png` | 桌面图标（48/72/96/144/192 px） |

仓库附件中的 APK 已包含这些资源；自行构建时把同名图片补齐即可。

## 更新记录

### v1.0.2

- 对话后端从 DeepSeek 换成 **Pollinations 免费接口**，安装包内不再包含任何 API Key
- 新增 Grok 通道：模型面板内可填接口地址 / 模型名 / Key，Key 只存本机
- 免费档限速（每 IP 45 秒 1 次）与超长、鉴权失败等错误统一转成中文提示，回答失败的气泡上带「重试」按钮
- 「+」图片解读入口改为提示「当前免费模型不支持看图」，不再发送无效的多模态请求

### v1.0.1

- 首页按设计稿重做：案例插画改为设计稿裁切图，间距、字号、控件尺寸逐项对齐
- 右上角新建对话图标改为「缺口气泡 + 加号」造型，对话历史保持三横线
- 对话页输入框高度独立设置，避免首页排版变化影响输入体验

### v1.0.0

- 首个版本：流式对话、标准/高级双模式、对话历史、三种登录入口

## 已知说明

- 登录为**本地演示**：账号、验证码、二维码均由本机生成，不接真实钉钉 OAuth，也不会向服务器上传凭证。
- 高级模式是**提示词层面**的「先拆解再结论」，Pollinations 免费档不返回真实思维链，因此不会出现长篇思考过程。
- 对话记录保存在本机（SharedPreferences），卸载后清空。
- 精选案例卡片为静态预览，点击只提示。

## 免责声明

本项目仅用于学习与个人体验，与钉钉、阿里、xAI、Pollinations 官方均无关联。
