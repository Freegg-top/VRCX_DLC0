# VRCX_DLC0 是 VRCX-0 的改版

> English summary: **VRCX_DLC0 is a modified edition (fork) of
> [VRCX-0](https://github.com/Map1en/VRCX-0) by Map1en.** It keeps the upstream
> GPL-3.0 license, copyright notices and credits, and replaces the links that
> pointed at the upstream project with links to this repository. A few
> functional upstream services are still used and are listed below.

## 署名与许可

- 上游项目：VRCX-0 — <https://github.com/Map1en/VRCX-0>（作者 Map1en）
- 本仓库：VRCX_DLC0 — <https://github.com/Freegg-top/VRCX_DLC0>
- VRCX_DLC0 在 VRCX-0 的基础上做了自己的改动与新增功能，具体以提交记录与发行说明为准。
- 上游的版权、许可证与第三方声明**原样保留**，没有改动：
  [LICENSE](LICENSE)、[LICENSES/](LICENSES)、[NOTICE](NOTICE)。
- 本项目沿用上游的 GNU General Public License v3.0（GPLv3）。
- 关于界面（About）里写明了「VRCX_DLC0 是 VRCX-0（Map1en）的改版」，并保留指向
  上游仓库的致谢链接。

## 链接都指向哪里

| 用途                                               | 现在指向                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 仓库主页 / Issues / Releases / 更新目录 / 更新日志 | `github.com/Freegg-top/VRCX_DLC0`（`src/shared/constants/link.ts`、`src/shared/constants/settings.ts`） |
| 许可证                                             | `github.com/Freegg-top/VRCX_DLC0/blob/master/LICENSE`                                                   |
| 贡献者列表                                         | `api.github.com/repos/Freegg-top/VRCX_DLC0/contributors`                                                |
| 文档（原先的 Wiki 入口）                           | 仓库内的 `guides/` 目录（我们没有启用 GitHub Wiki）                                                     |
| 自建记录端指南                                     | `github.com/Freegg-top/VRCX_DLC0/blob/master/guides/`（`src/services/offlineRecordService.ts`）         |
| 上游出处（仅署名/致谢）                            | `github.com/Map1en/VRCX-0`                                                                              |

已删除、且没有替代入口的跳转：上游作者的 GitHub Sponsors、Ko-fi、爱发电赞助页
（关于对话框的「支持」区块与更新日志底部的赞助按钮一并移除），以及 README 里的
上游徽章（版本、下载量、安装包体积、CI、覆盖率、FOSSA）、上游开发博客与 AUR 社区包链接。

> 说明：仓库目前是私有的、也还没有发布 Release，所以上述指向本仓库的链接在仓库公开
> 并发布 Release 之前会 404；更新检查与贡献者列表会按「没有更新 / 加载失败」处理。

## 仍在使用的上游功能资源（待决定是否自建）

以下资源是**功能依赖**，不是品牌跳转，目前仍然指向上游 VRCX-0，保持可用：

| 资源                   | 位置                                                                                                      | 说明                                                                                                                 |
| ---------------------- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 社区主题仓库与索引     | `Map1en/VRCX-0-Community-Themes`（`link.ts`，Rust 侧 `crates/contracts/src/community_theme_protocol.rs`） | 主题目录由上游维护；是否自建主题仓库待定                                                                             |
| 社区主题统计接口       | `https://theme.vrcx-0.dev`                                                                                | 主题下载量等统计                                                                                                     |
| 打开中继（open relay） | `https://open.vrcx-0.dev`（`src/shared/constants/vrcxDeepLinks.ts`）                                      | 世界 / 模型 / 房间分享链接的中继                                                                                     |
| 自建记录端程序与镜像   | 上游 Release 的 `vrcx-0-logger_*`、`ghcr.io/map1en/vrcx-0-logger`、`crates/logger/install.sh`             | 记录端二进制、Docker 镜像与安装脚本仍由上游发布；我们发布自己的构建后应改指本仓库                                    |
| 社区 Discord           | —                                                                                                         | 已删除：我们没有自建社区，登录页、菜单、反馈页与数据库升级提示里的上游 Discord 入口全部移除，求助统一走本仓库 Issues |

## 相关文件

- `src/shared/constants/link.ts` — 应用内跳转链接
- `src/shared/constants/settings.ts` — 更新目录 / 更新日志 API
- `src/services/offlineRecordService.ts` — 记录端指南地址
- `src/components/about/AboutDialog.tsx` — 关于界面的署名与项目链接
- `guides/recorder*.md` — 记录端指南（顶部已标注改版与上游资源说明）
