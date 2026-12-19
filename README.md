# osu! OAuth Server (Deno)

[English](./README_EN.md) | 中文

基于 Deno 原生 Web API（`Deno.serve`、Web Crypto、`fetch`）的 osu! OAuth 2.0 授权码交换服务。客户端密钥只从服务端环境变量读取，不写入仓库或日志。

- 生产地址：<https://osynic-oauth.hakochest.deno.net>
- Deno Deploy 应用：`hakochest/osynic-oauth`
- 配套前端：<https://osynic-osuapi.hakochest.deno.net/>

## 认证流程

1. 用户访问 `GET /auth`，服务生成随机 state 并写入 HMAC-SHA256 签名的 `HttpOnly`、`SameSite=Lax` Cookie（10 分钟有效），然后重定向到 osu! 授权页。
2. osu! 授权完成后回调 `GET /callback?code=...&state=...`。
3. 服务端校验查询参数中的 state 与签名 Cookie 一致且未过期，再用服务端保存的 Client Secret 交换 token。
4. 成功后重定向到 `WEBAPP_URL#access_token=...&refresh_token=...&expires_in=...&token_type=...`。token 只放在 URL Fragment 中，不进入查询串，也不会写入日志。

## API 端点

| 端点 | 行为 |
|------|------|
| `GET /`、`HEAD /` | 服务说明与当前非敏感配置，`200` |
| `GET /auth`、`HEAD /auth` | 写入 state Cookie 并 `302` 到 osu! 授权页 |
| `GET /callback` | 校验 state，交换 token 后 `302` 到 `WEBAPP_URL` 的 Fragment；state 无效、缺失授权码或 osu! 返回错误时 `400`，上游 token 交换失败时 `502` |
| 未知路径 | `404`，不会回退到欢迎页 |
| 非 GET/HEAD/OPTIONS 方法 | `405` |

## 环境变量

| 变量 | 必需 | 说明 |
|------|------|------|
| `OSU_CLIENT_ID` | 是 | osu! OAuth 应用的正整数 Client ID |
| `OSU_CLIENT_SECRET` | 是 | osu! Client Secret；必须保密，示例占位值会被拒绝 |
| `REDIRECT_URI` | 是 | 必须是 `.../callback`，不能带查询串或 Fragment；非 localhost 必须为 HTTPS |
| `WEBAPP_URL` | 是 | OAuth 成功后的前端地址，不能带 Fragment；非 localhost 必须为 HTTPS |
| `PORT` | 否 | 仅本地监听端口，默认 `4000`；Deno Deploy 运行时由平台提供监听地址 |

本地开发可以使用 HTTP 的 `http://localhost:4000/callback` 与 `http://localhost:5173`。生产环境示例：

```env
OSU_CLIENT_ID=<osu! 应用 Client ID>
OSU_CLIENT_SECRET=<osu! 应用 Client Secret>
REDIRECT_URI=https://osynic-oauth.hakochest.deno.net/callback
WEBAPP_URL=https://osynic-osuapi.hakochest.deno.net/
```

参考 [osu! OAuth 设置](https://osu.ppy.sh/home/account/edit#oauth) 获取凭证，并把生产 `REDIRECT_URI` 登记到对应 osu! 应用的 Redirect URI 列表中。

## 本地开发

```bash
cp .env.example .env
# 编辑 .env，填入真实的 osu! 应用凭证
deno task start
```

访问 `http://localhost:4000`。其他任务：

```bash
deno task dev     # 监听文件变化
deno task check   # 类型检查
deno task lint    # Lint
deno task test    # 离线单元测试
deno task fmt     # 格式化 TypeScript 与 deno.json
```

`.env` 中不要保留 `OSU_CLIENT_ID=your_client_id` 或 `OSU_CLIENT_SECRET=clientsecret`，否则服务会明确报告配置错误并停止启动。

## 部署

应用由新 Deno Deploy 的 GitHub 集成从 `Islatri/deno_osynic_oauth` 的 `main` 分支自动构建。平台侧配置为：

- Runtime mode：`dynamic`
- Entrypoint：`main.ts`
- Install / build command：空（项目没有第三方依赖，不需要构建）
- Region：`global`
- `deno.json` 的 `deploy.org` / `deploy.app`：`hakochest` / `osynic-oauth`

`.github/workflows/ci.yml` 只执行格式、类型、Lint 和单元测试，不承担生产发布。合并到 `main` 后由平台集成创建新的 Production revision。

环境变量在平台应用侧保存，不写入 `deno.json`。可用 CLI 配置（执行前确认 `--org` 与 `--app`）：

```bash
deno deploy env add --org hakochest --app osynic-oauth OSU_CLIENT_ID "<client-id>"
deno deploy env add --org hakochest --app osynic-oauth OSU_CLIENT_SECRET "<client-secret>" --secret
deno deploy env add --org hakochest --app osynic-oauth REDIRECT_URI "https://osynic-oauth.hakochest.deno.net/callback"
deno deploy env add --org hakochest --app osynic-oauth WEBAPP_URL "https://osynic-osuapi.hakochest.deno.net/"
```

查看平台状态：

```bash
deno deploy apps get --org hakochest --app osynic-oauth --json --non-interactive
deno deploy deployments list --org hakochest --app osynic-oauth --limit 5 --json --non-interactive
deno deploy logs --org hakochest --app osynic-oauth --once --json --non-interactive
```

> `deno deploy` CLI 在某些命令后会改写仓库中的 `deno.json`。执行部署相关操作后检查 `git diff -- deno.json`，不要把错误应用目标提交进仓库。

## 安全说明

- 不要提交 `.env`；Client Secret 只保存在 Deno Deploy 的加密 secret 中。
- 不使用 Classic 的 `deployctl`、`serve.js` 或远程 `deno.land/std` 导入。
- OAuth state 同时保存在查询参数和签名 HttpOnly Cookie 中；缺少、不匹配、被篡改或超过 10 分钟都会拒绝。
- 上游错误响应不会原样回显，日志不记录 Client Secret、完整请求体或 token。
- 所有响应带 `Cache-Control: no-store`、`X-Content-Type-Options: nosniff` 与 `X-Frame-Options: DENY`。
- 完整 OAuth 闭环仍需在 osu! 应用后台登记新的 Redirect URI，并由真实用户完成一次授权；没有真实授权码时不能声称 token 交换已线上验证。

## 生命周期

Deno Deploy 官方公告当前平台将于 **2027-04** 日落。当前实现只依赖标准 Deno Web API，没有 Deno Deploy 专有存储或运行时依赖；到期前应重新评估托管平台，并用相同环境变量迁移。

## 许可证

MIT
