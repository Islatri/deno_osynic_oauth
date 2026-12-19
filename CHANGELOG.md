# Changelog

## [Unreleased] - 2026-12-19

### Changed

- 从 Deno Deploy Classic 的 `deployctl` / `deno.land/std/http` 运行模型迁移到新 Deno Deploy 的动态应用 `hakochest/osynic-oauth`，入口为 `main.ts`，由 GitHub `main` 分支集成自动部署。
- 移除远程 `std/http/server` 与 `std/dotenv` 依赖；改用原生 `Deno.serve`、Web Crypto 和本地 `--env-file=.env`。
- 文档中的生产地址、部署步骤、环境变量和流程同步到 <https://osynic-oauth.hakochest.deno.net>，并记录新平台 2027-04 日落风险。

### Fixed

- 修复 token 交换请求体（含 Client Secret）被写入日志的问题；日志现在只记录阶段和状态码。
- 实现 OAuth state 的签名 HttpOnly Cookie 校验、10 分钟过期、一次性清理，以及常数时间比较；不再生成无人校验的 state。
- 配置校验改为失败即停止：拒绝空的或示例 Client Secret、非法 Client ID、非 HTTPS 远程地址、错误的回调路径和非法端口。
- 回调响应不再内联反射上游错误或把 token 嵌入 HTML 脚本；改为 `302` 到前端 URL Fragment，并对响应增加 `no-store`、`nosniff`、`DENY` 与 `Referrer-Policy: no-referrer`。
- 新增 15 个离线单元测试，覆盖配置、state、Cookie、token 交换、错误映射、Fragment 和 404/405。

### Added

- 添加只做质量门禁、不承担生产部署的 GitHub Actions CI 工作流。
- 添加 `deno task check`、`test`、`fmt`、`lint` 任务。
