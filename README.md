# 悟空 · AI 工作平台（Android）

把「悟空」装进口袋：一个还原钉钉 AI 工作台观感的安卓 App，背后接 **DeepSeek** 实时对话。

- 包名：`com.wukong.ai`
- minSdk 21 / targetSdk 34
- 体积：约 780 KB（无第三方依赖，纯 WebView + 原生桥）

## 功能

| 模块 | 说明 |
| --- | --- |
| 首页 | 按设计稿 1:1 排版：标题、输入卡片、标准/高级切换、闪电切模型、精选案例（仅预览）、底部品牌 |
| 对话 | 用户消息为绿色「我」头像 + 浅绿气泡，AI 头像为悟空形象；流式打字、Markdown 渲染、思考过程展示 |
| 模式 | 标准 = `deepseek-chat`；高级 = `deepseek-reasoner`（完整思维链） |
| 图片解读 | 输入框「+」选图，走多模态 `image_url` 接口，模型可描述图片内容 |
| 历史 | 左侧抽屉，按 今天 / 昨天 / 近 7 天 分组，可跳回旧会话、可删除 |
| 登录 | 邮箱 / 手机号 / 钉钉扫码三种入口（本地演示实现，无后端） |
| 存储 | SharedPreferences 本地保存会话与登录态，最多 60 个会话 |

## 目录结构

```
app/src/main/
├── AndroidManifest.xml
├── java/com/wukong/ai/
│   ├── MainActivity.java     # WebView 容器、外链、返回键、选图
│   └── Bridge.java           # JS 桥：DeepSeek 流式请求 / 图片压缩 / 本地存储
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
# 产物：build/wukong-signed.apk（首次运行会自动生成 keystore/wukong.jks）
```

安装：把 `wukong-signed.apk` 传到手机，允许「安装未知来源应用」后安装即可。

## 配置

API Key 位于 `app/src/main/java/com/wukong/ai/Bridge.java`：

```java
private static final String API_KEY = "sk-填入你的-DeepSeek-Key";
```

> 为避免密钥泄露，仓库内为占位符。重新构建前请填入自己的 Key。

## 二进制资源

以下文件为图片，未以二进制形式提交到仓库，构建前需放入对应目录：

| 文件 | 用途 |
| --- | --- |
| `app/src/main/assets/logo.png` | 首页底部、登录页头像 |
| `app/src/main/assets/ai_avatar.png` | 对话气泡左侧 AI 头像 |
| `app/src/main/assets/case_design.jpg` | 「设计」案例插画（建议 900×349） |
| `app/src/main/assets/case_finance.jpg` | 「财务」案例插画（建议 900×351） |
| `app/src/main/res/mipmap-mdpi~xxxhdpi/ic_launcher.png` | 桌面图标（48/72/96/144/192 px） |

仓库附件中的 APK 已包含这些资源；自行构建时把同名图片补齐即可。

## 更新记录

### v1.0.1

- 首页按设计稿重做：案例插画改为实拍稿裁切图，间距、字号、控件尺寸（+ / 闪电 / 模式胶囊 / 发送键）逐项对齐
- 右上角新建对话图标改为「脑子 + 号」造型，对话历史保持三横线
- 对话页输入框高度独立设置，避免首页排版变化影响输入体验

### v1.0.0

- 首个版本：DeepSeek 流式对话、标准/高级双模式、图片解读、对话历史、三种登录入口

## 已知说明

- 登录为**本地演示**：账号、验证码、二维码均由本机生成，不接真实钉钉 OAuth，也不会向服务器上传凭证。
- 对话记录保存在本机（SharedPreferences），卸载后清空。
- 精选案例卡片为静态预览，点击只提示。

## 免责声明

本项目仅用于学习与个人体验，与钉钉、阿里、DeepSeek 官方均无关联。
