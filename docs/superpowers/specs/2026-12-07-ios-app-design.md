# Antumi iOS 客户端适配设计

日期：2026-12-07
状态：待批准
基线：`mobile-v0.1.15`（提交 `3c84c96`），桌面端对应 `v0.23.0`

## 为什么做

上游把 Android 和鸿蒙当作手机端，iOS 只留了规划：作者没有 Apple 开发者账号，也不打算上架。我们的需求是离开电脑时在 iPhone 上跟进会话——看 Agent 在做什么、回答确认和提问、发消息和图片、处理派出去的活。已有付费开发者账号，可以自签名装到自己的手机，不需要应用商店。

上游的移动端本来就是一套 React Native + Expo 代码（`packages/mobile`），代码里有 iOS 分支，`app.json` 也预留了 iOS 权限说明。缺的是原生配置、构建签名和少量平台判断，不是客户端本身。

## 目标

1. 用本机 Xcode 和开发者账号，把 Antumi 装到自己的 iPhone 上，连接自己的电脑；局域网、Tailscale、自建 Antumi 中转、WireGuard 四种方式都要能连上。
2. 配对、Noise 加密、授权、协议与 Android 版完全一致，不修改 `packages/protocol` 的线上格式，也不降低 core 的 `MOBILE_METHODS` 授权检查。
3. 共用会话列表、聊天、回答请求、发文字和图片、新建会话、任务看板、智能体等现有界面；iOS 上隐藏 Android 专属入口。
4. 不破坏 Android 构建：`packages/mobile` 仍能按原流程打出两个 APK。

## 非目标

- APNs、关闭 App 后的推送、iOS 本地通知。
- iOS 后台常驻连接（系统不允许；只做前台连接和回前台重连）。
- App Store 上架、公开 TestFlight 链接、TestFlight 审核材料。
- APK 自更新在 iOS 上的替代（首版隐藏更新入口）。
- 桌面端 core / gateway / daemon 的功能改动。
- 鸿蒙端、网页版客户端。
- 改名、换图标、重做视觉。

## 反目标

- 为 iOS 改 Noise 握手、分片或授权白名单。
- 把 `ios/` 生成目录提交进仓库，或把签名团队、证书写进源码。
- 用 `Platform.OS` 在业务逻辑里分叉出第二套会话/聊天实现。
- 为了让 iOS 连上而关闭 core 的地址过滤或 token 校验。

## 约束

- Expo SDK 58、React Native 0.88、Hermes；用了 `expo-build-properties` 等配置插件，必须 `expo prebuild`，不能用 Expo Go。
- Node ≥ 22.13，包管理器 `pnpm@12.5.1`；本机 Corepack 缓存损坏（只有残缺的 12.26.0），动手前先修。
- Xcode 27.1、iOS 27.1 SDK、CocoaPods 已安装；真机需要付费开发者账号的签名。
- 仓库 Apache-2.0：再分发保留许可证和归属；商标不随许可证授权，公开前换自己的名字。
- fork 为公开仓库 `singleton-altman/antumi`，工作分支 `ios/0.1.15`。

## 方案

**A. 在现有 RN 代码上做 iOS 适配（采用）**
`expo prebuild --platform ios` 生成原生工程，补 ATS 和更新入口的平台判断，Xcode 签名装真机。复用上游后续所有功能，改动集中在 `app.json` 和几个 `Platform.OS` 判断。

**B. 网关提供网页客户端，Safari 加到主屏幕**
上游文档里的备选路径。免签名、免审核，但局域网 IP 没有正式证书，扫码配对要改成粘贴链接，后台连接和通知更弱，等于另写一套界面与服务端路由。不做。

**C. SwiftUI 原生重写，移植 Noise/RPC**
工作量和维护成本以周计，收益只有原生手感，且上游每次加功能都要重写一遍。不做。

选 A：唯一能复用上游会话、智能体、任务演进，并且用最小改动满足「装到自己的 iPhone」的方案。

## 设计

### 1. 仓库与分支

- 本地工作副本：`antumi-mobile-v0.1.15/`，分支 `ios/0.1.15`，基于标签 `mobile-v0.1.15`（它比 `v0.23.0` 只多了手机端版本号两行）。
- 推送目标：`singleton-altman/antumi` 的同名分支。加 `fork` remote 需要单独授权，推送前再确认。
- 不提交 `packages/mobile/ios/`：仓库的 `.gitignore` 已忽略 `/ios/`，与上游「原生工程由 prebuild 生成」的约定一致。所有需要保留的原生配置都写进 `app.json`。
- 不在首版改上游的 CI；iOS 构建先手工完成。

### 2. 应用身份

- `ios.bundleIdentifier`：`com.singletonaltman.antumi`（避免与上游的 `app.antumi.mobile` 冲突）。
- 显示名保持 `Antumi`，仅个人安装；公开测试前再换名和图标。
- `version` 沿用 `0.1.15`；`ios.buildNumber` 设 `1`，以后每次上传递增。
- URL scheme 沿用 `antumi`，`antumi://pair?...` 和聊天深链继续可用。

### 3. 网络与 ATS

网关对手机暴露的是明文 `ws://`，内容由 Noise 在应用层端到端加密（见上游 `docs/MOBILE.md`）。iOS 的 ATS 默认拦截明文 WebSocket，因此：

```json
"ios": {
  "bundleIdentifier": "com.singletonaltman.antumi",
  "infoPlist": {
    "NSAppTransportSecurity": { "NSAllowsArbitraryLoads": true }
  }
}
```

- **为什么不是只开 `NSAllowsLocalNetworking`**：它只覆盖 IP 字面量、无点主机名和 `.local`；Tailscale 的 MagicDNS（`*.ts.net`）和自建中转的 `ws://域名` 会被 ATS 拦截。手机上会同时尝试多个地址，只放行局域网会让部分连接方式静默失败。
- **不叠加 `NSAllowsLocalNetworking`**：iOS 10+ 只要出现更具体的键，`NSAllowsArbitraryLoads` 会被忽略。
- 这是首版折中：仅个人真机安装，不经过审核；传输内容已有 Noise 加密。若以后走公开 TestFlight，再评估改为「仅 HTTPS/WSS 中转 + 局域网例外」或向审核说明理由。
- 保留现有 `NSLocalNetworkUsageDescription`、相机、Face ID、相册写入说明；首次连局域网会弹系统授权，拒绝后要能在设置里恢复。
- `expo-build-properties` 只有 Android 配置，不改 iOS；部署目标用 Expo 58 的默认值，若 Xcode 27 不接受再显式指定。

### 4. 平台判断

只改更新入口，其余 Android 专属能力已经返回 `null` 或被条件渲染：

- `packages/mobile/src/updates.ts`：导出 `updatesSupported = Platform.OS === 'android'`；`checkForUpdate`、`checkDaily`、`checkNow` 在 iOS 上直接返回 `null`，不请求 GitHub。
- `packages/mobile/src/components/update-banner.tsx`：iOS 上不渲染。
- `packages/mobile/src/screens/SettingsScreen.tsx`：iOS 上隐藏「检查更新 / 下载」行；版本号行保留。
- `packages/mobile/src/android-connection.ts`、`push.ts`：iOS 上原生模块为 `null`，`androidNotices.available`、`computerNotices.available` 已控制设置分组，无需改。
- 其余 `Platform.OS` 分支（相册保存、键盘、会话后台状态）保持原样。

### 5. 连接行为

- 复用 `@antumi/protocol/mobile` 的 `connectMobile`：多地址竞速、Noise 握手、分片、重连退避都不变。
- **四种连接方式都在首版验收**：
  - 局域网：二维码里的私有 IPv4；首次连接触发 iOS 本地网络授权。
  - Tailscale：二维码里的 MagicDNS 名和 `100.x` 地址；`*.ts.net` 是公网域名，正是需要 ATS 放行的路径。
  - 自建 Antumi 中转：`ws://<域名或 IP>:<端口>/v1/phone/...`，由 `bridges` 地址参与竞速。
  - WireGuard：手机装官方 WireGuard App，导入设置页配置，访问 `10.77.0.2`（IP 字面量）。
- **前台切网与回前台**：iOS 回前台时也执行现有探活（当前只在 Android 上做），失败就重连；WebSocket `close` / `error` 和发送失败同样触发重新握手。首版**不**接入网络变化监听；App 一直前台切网时旧连接可能短暂僵死，由发送失败后的重连兜底。
- **本地网络权限被拒**：连接器把权限拒绝和电脑不可达都归为不可达，iOS 没有可靠信号区分。连续失败时给出「检查系统的本地网络权限」引导和打开设置按钮，不声称识别出具体原因。
- 电脑休眠、换 Wi-Fi、蜂窝与 Wi-Fi 切换按上游真机清单验证。

### 6. 构建步骤

1. 修 Corepack：删除损坏的 `~/.cache/node/corepack/v1/pnpm/12.26.0`，`corepack prepare pnpm@12.5.1 --activate`（或 `npm i -g pnpm@12.5.1`）。
2. `pnpm install`（根目录）。
3. `pnpm --filter @antumi/mobile typecheck`、根目录 `pnpm typecheck && pnpm test`。
4. `cd packages/mobile && npx expo prebuild --platform ios --clean`；确认 `ios/` 生成、Pod 安装完成。
5. 打开 `ios/Antumi.xcworkspace`，在 Signing & Capabilities 选自己的 Team，自动签名；选真机运行。或 `npx expo run:ios --device`。
6. `npx expo export --platform ios` 验证 JS/Hermes 包能生成。

不改 `packages/mobile/package.json` 里的 Android 脚本；可另加 `ios` / `prebuild:ios` 脚本方便使用。

### 7. 验证清单

自动化：

- 根目录 `pnpm typecheck && pnpm test` 通过（手机端纯逻辑测试原本就在里面）。
- 为更新入口补一条测试：iOS 上 `checkForUpdate` 不发请求且返回 `null`。
- `expo export --platform ios` 成功。

真机手工：

- 扫码配对、粘贴配对链接配对，两边 6 位确认码一致；拒绝后重新配对。
- **四种连接方式各测一轮**：同一 Wi‑Fi 的局域网地址；关掉 Wi‑Fi 后的 Tailscale（MagicDNS 与 `100.x` 至少各成功一次）；经自建 Antumi 中转（`bridges` 地址）；经 WireGuard（`10.77.0.2`）。每种方式单独断开其他路径，避免地址竞速掩盖失败。
- 会话列表（等你 / 在跑 / 最近）、聊天历史、实时更新、工具调用折叠。
- 回答确认（批准写文件，Agent 真的写出文件）、回答问答卡、发文字、发图片。
- 新建会话、任务看板、智能体与派出的活（需要桌面端 0.23.0）。
- App 退到后台再回来自动重连；电脑休眠唤醒；Wi‑Fi 与蜂窝切换；电脑换 IP。
- 拒绝本地网络权限后的引导与恢复路径。
- 深色模式、中文和英文界面、Face ID 解锁（如开启 App 锁）。
- 检查更新入口在 iOS 上不出现。

### 8. 风险

- **ATS**：`NSAllowsArbitraryLoads` 是全局开关；只用于个人构建，公开分发前必须重新评估。
- **本地网络权限**：首次连接弹窗被拒后，iOS 不会再次自动弹；设置页需要引导到系统设置，且无法区分权限拒绝与电脑不可达。
- **切网僵死连接**：首版不监听网络变化，App 一直前台切网时旧连接可能短暂无响应，依赖发送失败或回前台探活触发重连。
- **回前台探活**：现有 iOS 路径不探活，需要把 Android 的那一步扩展到 iOS 并确认不会重复重连。
- **中转与 WireGuard 的验证环境**：需要一台可用的 Linux 服务器：Antumi 中转要能装并跑起来，WireGuard 要能生成服务器配置和手机配置；这两项是验收前置，不是代码改动。
- **构建兼容**：RN 0.88 / Expo 58 在 Xcode 27.1、iOS 27 SDK 上的 Pod 编译和 Hermes 产物，需要实际构建确认；失败时优先按 Expo 58 支持的 Xcode 版本回退。
- **Corepack/pnpm**：本机缓存已损坏，先修再装依赖。
- **上游演进**：fork 后需要定期 `git fetch upstream` 合并；改动用平台判断减少冲突面。

## 留给实现者的决定

- iOS 部署目标具体版本（先看 Expo 58 默认值，必要时显式写 `deploymentTarget`）。
- Xcode 自动签名的具体操作与 `DEVELOPMENT_TEAM` 是否通过本地未提交的配置插件设置。
- 是否在首版补一个 iOS 构建脚本或 GitHub Actions 工作流（不影响本次目标）。
- 公开分发前的应用名、图标、Bundle ID 是否调整。
