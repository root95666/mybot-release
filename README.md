# MyBot 用户版

免费、无卡密的 QQ 机器人，带 Web 管理面板、插件系统、定时任务、青龙/呆呆面板对接、云插件订阅和内置图床。基于 OneBot 11 协议，需外接 NapCat / go-cqhttp 等协议端。

**主程序为加密发布**：源码经过混淆 + Cython 原生编译 + AES-256-GCM 加密，运行时从内存加载，磁盘上不存在可读源码。核心逻辑无法查看或修改，任何篡改都会被完整性校验拦截。插件与前端为明文，但纳入完整性清单保护。

## 快速部署（Docker，推荐）

环境：Linux + Docker + Docker Compose。

```bash
# 1. 下载/克隆本仓库后进入目录
cd mybot-release

# 2. 填入解密密钥（向作者单独索取，不要公开）
cp .env.example .env
vim .env          # 把 MYBOT_PROTECT_KEY= 后面填上密钥

# 3. 一键启动（会同时拉起 NapCat 协议端）
docker compose up -d

# 4. 打开面板
# http://你的服务器IP:703/
```

首次用内置管理员账号登录，之后在 **系统设置 / QQ 对接** 页面图形化配置即可，无需改环境变量。

> 端口规则：对外 **703** 映射容器 **1029**。如需改对外端口，编辑 `docker-compose.yml` 的 `ports`。

## 不使用 Docker

```bash
pip install -r requirements.txt
pip install cryptography httpx
export MYBOT_PROTECT_KEY=你的密钥
python3.11 start.py
```

默认监听 `1029`，可用 `PORT` 环境变量覆盖；数据存 `./data`。

## 目录说明

| 路径 | 说明 |
|---|---|
| `vault/*.enc` | 加密后的核心模块（不可读） |
| `manifest.json` | 完整性清单，篡改任一文件会拒绝启动 |
| `plugins/` | 插件（明文，可自行开发；自定义需设 `MYBOT_ALLOW_PERIPHERAL_DRIFT=1`） |
| `web/` | 前端页面（明文，受完整性清单保护） |
| `data/` | 运行时数据（数据库、上传图片），请持久化 |

## 插件开发

插件为 Python 文件，放进 `plugins/` 即可被扫描加载。支持两种写法：

- **类插件**：继承 `Plugin`，实现 `on_message / on_command / on_task` 等钩子。
- **声明式插件**（推荐）：写头注 + 一个模块级 `main(ctx, event)` 函数：

```python
# [title: 示例]
# [version: 1.0.0]
# [rule: ^天气\s*(.+)$]

async def main(ctx, event, args=None):
    city = args[0] if args else "北京"
    await ctx.send_private(event, f"查询天气：{city}")
```

头注支持 `rule`（正则匹配消息）、`event`（通知事件）、`cron`（定时任务，会自动同步到面板）。`ctx` 提供 `send_private / send_group / upload_image / reply_image / await_input`（多轮对话）等能力。

> 注意：明文插件/前端受完整性清单保护，改动后需用 `MYBOT_ALLOW_PERIPHERAL_DRIFT=1` 明确放行。

## 安全说明

- **密钥单独发放**：镜像和本仓库都不含解密密钥。拿到镜像但没有密钥的人无法启动、无法解密源码。
- **官方身份隔离**：用户版不含官方私钥，因此无法冒充官方管理员；官方端只在管理员版存在。
- **请勿公开密钥**：密钥泄露会让他人能解密你那份主程序。密钥丢失无法找回，请妥善保存。
- **免费无卡密**：本项目不含任何付费/授权校验，也不内置支付闭环。

## 在线更新

启动器可选检查更新（`UPDATE_URL`）。未配置更新源时自动跳过，不影响启动。更新包经 Ed25519 签名 + SHA256 双重校验，防止被篡改。
