# deskfolk-dsh-autolaunch

让 [Deskfolk](https://github.com/XiaoFeng7418/Deskfolk) 随 DeepSeek Harness 一起启动。插件在 Windows 上运行，桌宠已经打开时会跳过。它只负责启动，不读取对话，也不转发会话事件。

## 我需要安装吗？

| 你的使用方式 | 选择 |
| --- | --- |
| 在用 [Deskfolk 最新社区版](https://github.com/XiaoFeng7418/Deskfolk/releases/latest)，希望桌宠显示工作进度、提问和审批 | 给实际使用的 profile 安装[随包插件](https://github.com/XiaoFeng7418/Deskfolk/blob/stable/plugins/deskfolk-deepseek-harness/README.md)。它已有自启功能，无需再装本插件。 |
| 已有旧版 `deskfolk-deepseek-harness`，能同步状态但不会启动桌宠 | 保留原来的接入插件，在同一个 profile 加装本插件。 |
| 只希望打开 Harness 时启动桌宠 | 可以单独安装本插件，无需事件接入插件。 |

**已经换用带自启的随包插件？** 请按下方[卸载步骤](#关闭与卸载)移除独立插件，避免两个插件同时尝试启动。安装 Deskfolk 桌面程序本身不会自动给所有 Harness profile 安装随包插件。

## 安装与更新

在运行 Harness 的 Windows 电脑上先打开一次 Deskfolk，让它记录安装位置。桌面版 Harness 也要先启动一次以初始化 `desktop`，然后完全退出。以下命令在 PowerShell 中运行，安装完成后重启 Harness。

### 桌面版

使用桌面应用自带的 `dsh.cmd`。请把第一行换成实际安装路径。也可通过应用菜单 **Manage dsh Command…** 注册随附的命令。全局 npm 版 `dsh` 无法管理桌面版的 `desktop` profile。

```powershell
$dsh = 'D:\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd'
& $dsh plugin --profile desktop add 'https://github.com/XiaoFeng7418/deskfolk-dsh-autolaunch.git#v0.2.0'
```

### Web 版

在提供 Web 服务的电脑上使用启动该服务的 `dsh`。请把 `web` 换成实际的 profile 名。只在本地浏览器打开远程 Harness 页面，无法启动本机桌宠。

```powershell
dsh plugin --profile web add 'https://github.com/XiaoFeng7418/deskfolk-dsh-autolaunch.git#v0.2.0'
```

### 其他安装方式

- 从 [Releases](https://github.com/XiaoFeng7418/deskfolk-dsh-autolaunch/releases/latest) 下载 `.tgz` 后，在下载目录运行 `& $dsh plugin --profile desktop add "file:$PWD\deskfolk-dsh-autolaunch-0.2.0.tgz"`。保留压缩包以便后续重装。
- 也可以克隆仓库，在仓库根目录运行 `& $dsh plugin --profile desktop add "file:$PWD"`。保留该目录，更新时先执行 `git pull --ff-only`，再运行安装命令。
- 原来的无版本号 Git 地址仍可使用。Git 安装使用快照，升级时对同一 profile 重新执行带新标签的安装命令。插件没有构建步骤。

## 关闭与卸载

临时关闭时，在 Deskfolk 设置里取消「随 DeepSeek Harness 启动」。只跟随 Codex 或 Claude Code 时，插件也会跳过自启。

完全退出 Harness，再按安装方式选择一条命令。桌面版的 `$dsh` 沿用上文的路径。卸载只移除独立启动插件，保留 `deskfolk-deepseek-harness`。完成后重启 Harness。

```powershell
# 桌面版
& $dsh plugin --profile desktop remove deskfolk-dsh-autolaunch

# Web 版
dsh plugin --profile web remove deskfolk-dsh-autolaunch
```

## 找不到桌宠时

插件在 Harness 加载约 1.5 秒后检查一次。请先在同一个 Windows 账户下打开 Deskfolk，再重启 Harness。如果桌宠移动过，可以为 Harness 进程设置 `DESKFOLK_EXE`，值为 `Deskfolk.exe` 的完整路径。

1. 读取 `%APPDATA%\liquid-glass-pet\preferences.json`。使用自定义数据目录时，给 Harness 设置相同的 `PET_USER_DATA`。关闭 `startWithDeepSeekHarness` 或仅跟随其他助手时跳过。
2. 依次检查 `launch.json` 记录的路径、`DESKFOLK_EXE`、`%LOCALAPPDATA%\Programs` 下的 `Deskfolk` 和 `Liquid Glass Pet` 目录，以及 `%ProgramFiles%\Deskfolk`。只启动名为 `Deskfolk.exe` 的程序。
3. 在 `127.0.0.1` 探测 `bridge.json` 记录的端口。端口已有监听，或距上次启动不到 30 秒时跳过。通过资源管理器启动，退出 Harness 后桌宠可继续运行。日志中的 `launched` 表示资源管理器已启动，桌宠是否就绪仍由本机桥接端口判断。

插件不修改以上 JSON 文件。它在数据目录内写入 `dsh-launch.lock` 冷却时间戳，并用临时目录 `dsh-launch.lock.guard` 避免多个独立插件实例同时启动。

## 兼容性与自测

插件需要 Node.js 22 或更高版本。桌面版使用随附运行时，npm 版还需满足所用 `dsh` CLI 的 Node.js 版本要求。已用 Harness `0.2.1-rc.2`、`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1`、`0.4.1-alpha.1`、`0.4.1-alpha.2` 对应的官方 Cordis 运行时验证加载、取消启动和重新加载。其中 `0.4.1-alpha.1` 对应 Cordis `4.3.1-alpha.1`，`0.4.1-alpha.2` 对应 Cordis `4.3.1-alpha.3`，均已验证关闭自启和卸载前取消定时检查。旧版事件插件的 Harness 兼容范围由该插件自行声明。

在仓库根目录执行 `node --test test.mjs`。测试使用临时目录和模拟启动器，不启动真实桌宠，不改动 Harness 配置。

[MIT 许可](LICENSE)
