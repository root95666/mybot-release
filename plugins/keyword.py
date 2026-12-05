"""关键词自动回复插件：群/私聊命中关键词时自动回复，规则按群隔离持久化。

命令（群主/管理员或任意人，按信任模型自行决定开关）：
  /kw add <关键词>=<回复>   添加规则，如 /kw add 你好=大家好呀
  /kw list                  查看当前会话的规则
  /kw del <关键词>          删除规则
  /kw off                   停用本会话自动回复
  /kw on                    启用本会话自动回复

规则存于 store KV，scope 按群号/用户号隔离。插件默认只做精确包含匹配。
"""
from app.plugin_base import Plugin
from app import store


class Plugin(Plugin):
    name = "keyword"
    description = "关键词自动回复：/kw add|list|del|on|off"
    version = "0.2"
    config_schema = {
        "max_rules": {"label": "最大规则数", "default": 100, "help": "每个会话最多规则数"},
    }
    default_config = {"max_rules": 100}

    def _scope(self, event):
        gid = event.get("group_id")
        return f"kw:{gid if gid else event.get('user_id') or 'unknown'}"

    async def on_load(self):
        self.ctx.log("keyword 插件就绪")

    async def on_message(self, event):
        text = (event.get("text") or "").strip()
        if not text or text.startswith("/"):
            return False
        scope = self._scope(event)
        enabled = await store.kv_get(scope, "enabled", True)
        if not enabled:
            return False
        rules = await store.kv_get(scope, "rules", {})
        for keyword, reply in rules.items():
            if keyword and keyword in text:
                await self.ctx.reply(event, reply)
                break
        return False

    async def on_command(self, command, args, event):
        if command.lower() != "kw":
            return
        parts = (args or "").strip().split(maxsplit=1)
        action = parts[0].lower() if parts else "list"
        rest = parts[1].strip() if len(parts) > 1 else ""
        scope = self._scope(event)

        if action == "add":
            if "=" not in rest:
                await self.ctx.reply(event, "用法：/kw add 关键词=回复内容")
                return
            keyword, reply = rest.split("=", 1)
            keyword, reply = keyword.strip(), reply.strip()
            if not keyword or not reply:
                await self.ctx.reply(event, "关键词和回复都不能为空")
                return
            cfg = await self.get_config()
            max_rules = int(cfg.get("max_rules", 100) or 100)
            rules = await store.kv_get(scope, "rules", {})
            if keyword not in rules and len(rules) >= max_rules:
                await self.ctx.reply(event, f"规则已满（最多 {max_rules} 条），请先 /kw del 删除")
                return
            rules[keyword] = reply
            await store.kv_set(scope, "rules", rules)
            await self.ctx.reply(event, f"已添加规则：{keyword} → {reply}")

        elif action in ("list", "ls", ""):
            rules = await store.kv_get(scope, "rules", {})
            enabled = await store.kv_get(scope, "enabled", True)
            if not rules:
                await self.ctx.reply(event, "暂无关键词规则。用 /kw add 关键词=回复 添加。")
                return
            lines = [f"{k} → {v}" for k, v in rules.items()]
            await self.ctx.reply(event, f"自动回复：{'开' if enabled else '关'}\n" + "\n".join(lines))

        elif action in ("del", "rm"):
            rules = await store.kv_get(scope, "rules", {})
            if rest not in rules:
                await self.ctx.reply(event, f"规则不存在：{rest}")
                return
            rules.pop(rest)
            await store.kv_set(scope, "rules", rules)
            await self.ctx.reply(event, f"已删除规则：{rest}")

        elif action in ("on", "off"):
            enabled = action == "on"
            await store.kv_set(scope, "enabled", enabled)
            await self.ctx.reply(event, f"本会话自动回复已{'开启' if enabled else '关闭'}")

        else:
            await self.ctx.reply(event, "用法：/kw add|list|del|on|off")
