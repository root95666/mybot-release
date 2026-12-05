"""Test plugin: greets when someone says hi / 你好 in private chat."""
from app.plugin_base import Plugin


class Plugin(Plugin):
    name = "welcome"
    description = "Greets simple greetings in private chat"
    version = "0.1"

    async def on_message(self, event):
        if event.get("message_type") != "private":
            return False
        text = (event.get("text") or "").strip().lower()
        if text in ("hi", "hello", "你好", "嗨", "在吗"):
            await self.ctx.reply(event, "你好！我是 MyBot，发送 /help 查看命令。")
        return False
