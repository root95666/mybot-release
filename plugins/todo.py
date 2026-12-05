"""待办插件：每个用户独立的待办清单，基于 store 的 KV 表持久化。

命令：
  /todo add <内容>    添加一条待办
  /todo list          查看当前待办
  /todo done <编号>   完成（删除）第 N 条
  /todo clear         清空全部
"""
from app.plugin_base import Plugin
from app import store


class Plugin(Plugin):
    name = "todo"
    description = "个人待办清单：/todo add|list|done|clear"
    version = "0.2"
    config_schema = {
        "max_items": {"label": "最大条数", "default": 50, "help": "每人最多保存的待办条数"},
    }
    default_config = {"max_items": 50}

    def _scope(self, event):
        uid = event.get("user_id") or "unknown"
        return f"todo:{uid}"

    async def on_load(self):
        self.ctx.log("todo 插件就绪")

    async def on_command(self, command, args, event):
        if command.lower() != "todo":
            return
        parts = (args or "").strip().split(maxsplit=1)
        action = parts[0].lower() if parts else "list"
        rest = parts[1].strip() if len(parts) > 1 else ""
        scope = self._scope(event)

        if action == "add":
            if not rest:
                await self.ctx.reply(event, "用法：/todo add <内容>")
                return
            cfg = await self.get_config()
            max_items = int(cfg.get("max_items", 50) or 50)
            items = await store.kv_get(scope, "items", [])
            if len(items) >= max_items:
                await self.ctx.reply(event, f"待办已满（最多 {max_items} 条），请先 /todo done 删除")
                return
            items.append(rest)
            await store.kv_set(scope, "items", items)
            await self.ctx.reply(event, f"已添加待办（第 {len(items)} 条）：{rest}")

        elif action in ("list", "ls", ""):
            items = await store.kv_get(scope, "items", [])
            if not items:
                await self.ctx.reply(event, "待办清单为空。用 /todo add <内容> 添加。")
                return
            lines = [f"{i+1}. {text}" for i, text in enumerate(items)]
            await self.ctx.reply(event, "待办清单：\n" + "\n".join(lines))

        elif action in ("done", "rm", "del"):
            items = await store.kv_get(scope, "items", [])
            try:
                idx = int(rest) - 1
            except ValueError:
                await self.ctx.reply(event, "用法：/todo done <编号>")
                return
            if idx < 0 or idx >= len(items):
                await self.ctx.reply(event, f"编号无效，当前共 {len(items)} 条")
                return
            removed = items.pop(idx)
            await store.kv_set(scope, "items", items)
            await self.ctx.reply(event, f"已完成：{removed}")

        elif action == "clear":
            await store.kv_set(scope, "items", [])
            await self.ctx.reply(event, "待办已清空")

        else:
            await self.ctx.reply(event, "用法：/todo add|list|done|clear")
