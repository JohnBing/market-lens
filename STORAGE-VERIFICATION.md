# 可选 SQLite 持久化：隔离验证

使用虚构标的、报告、临时数据目录和临时 Chrome 配置复核持久化。验证不需要读取或迁移已有收藏、分析记录、行情缓存或浏览器配置。

## 保存位置

- macOS 默认核心目录：`~/Library/Application Support/Market Lens/`，与端口、仓库路径和浏览器无关。其他系统路径、旧地址迁移和停机备份方法见 `README.md` 的“本地数据”。
- SQLite 模式：`market-lens.sqlite` 保存偏好、报告正文及缓存索引。两种模式都写可恢复的 `preferences.json`、`.analysis/<ID>/task.json`；新报告另存 `.analysis/<ID>/result.md`，AI 证据和请求分别为 `evidence.json`、`request.txt`。`.cache` 只存每键最后一份成功快照。
- 老报告按需收录，正文不依赖原工作区；未复制的旧证据、旧缓存仍需要原文件。用户过去下载的单独 Markdown 不自动导入。停机备份**整个目录**，同时保留仍需使用的旧文件；不要只备份 `.sqlite`。

## 验证矩阵

| 环境 / 命令 | 核对内容 |
| --- | --- |
| 带 `node:sqlite` 的 Node 22，`npm test` | 自动模式使用 SQLite；验证强制文件模式及两种模式往返切换。部分版本会提示 SQLite 是实验特性。 |
| 无 `node:sqlite` 的 Node 20，`npm test` | 未强制指定文件模式时自动回退；后端能启动、保存并重启，不调用 sqlite3 CLI。 |
| 带 `node:sqlite` 的 Node 22 + Chrome，`node test/browser-storage.mjs` | SQLite、文件模式各一轮。每轮以独立临时配置启动 Chrome，在 `127.0.0.1` 与 `localhost` 各植入虚构旧收藏；验证取并集、删除不复活、旧键未被重写、主题/最近资产/对比、手动强刷和研究快照归档。换端口、换干净浏览器上下文后，应仍能读到保存的数据和新旧 Markdown。 |

自动化还覆盖：真实子进程被强制终止后恢复；同目录双进程拒绝；跨来源、错误 Host、令牌、JSON 类型、大小及非法代码拒绝；偏好写失败不确认成功。已有数据库错误头、截断、未知版本、读写权限不足、损坏的偏好 JSON 均不静默替换。对缓存核对过原获取时间、过期回退、单键替换与旧文件不变。原有的 7 个分钟刷新测试覆盖可见性、60 秒调度、慢请求合并、手动强刷与断网回退；使用受控时钟，不把页面轮询当作分钟行情采样。

服务夹具的 `PATH` 不提供 `curl` 或 `codex`；浏览器夹具使用本地日线和 Markdown，下载重定向到临时目录。没有以实时行情、真实模型或真实账户验证第三方连通性，也没有安装依赖。验证结束即关闭测试服务。

## 启动复核

1. 在项目根目录运行 `npm test`。如本机有 Chrome，可进一步运行：

   ```sh
   MARKET_LENS_TEST_BROWSER='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' node test/browser-storage.mjs
   ```

2. 手工检查后端时，可在同一终端使用下面的**隔离、离线**启动方式。`MARKET_LENS_PORT=0` 让系统分配空闲端口；不要打开任何原浏览器配置。对真实使用，恢复正常 `PATH` 并运行 `npm start` 即可。

   ```sh
   DATA="$(mktemp -d)"
   NODE="$(command -v node)"
   PATH="$DATA/no-executables" MARKET_LENS_DATA_DIR="$DATA" MARKET_LENS_LEGACY_DIR='' MARKET_LENS_PORT=0 "$NODE" server.mjs
   ```

3. 用全新临时浏览器配置打开启动窗口打印的地址；在同一地址的 `/api/health` 核对 `storage`。修改主题、清单和对比。没有植入行情夹具时，离线手工检查应显示“数据不可用”，而非模拟价格。
4. 按 Ctrl+C 等服务退出，保留同一个 `$DATA`，再运行下列命令。再次打开打印出的地址（可能已换端口），应显示 `file`，先前保存的选择仍在。改回上一条启动命令后，文件模式的新修改也应保留。不要用这套测试迁移实际旧站或扫描个人下载目录。

   ```sh
   PATH="$DATA/no-executables" MARKET_LENS_STORAGE=file MARKET_LENS_DATA_DIR="$DATA" MARKET_LENS_LEGACY_DIR='' MARKET_LENS_PORT=0 "$NODE" server.mjs
   ```
