"""Test plugin: ping / echo / help commands."""
from app.plugin_base import Plugin


class Plugin(Plugin):
    name = "echo"
    description = "Test plugin: replies to /ping, /echo and /help"
    version = "0.1"

    async def on_load(self):
        self.ctx.log("echo plugin ready")

    async def on_command(self, command, args, event):
        cmd = command.lower()
        if cmd == "ping":
            await self.ctx.reply(event, "pong!")
        elif cmd == "echo":
            await self.ctx.reply(event, args or "(empty)")
        elif cmd == "help":
            await self.ctx.reply(
                event,
                "MyBot commands:\n/ping - reply pong\n/echo <text> - echo back\n/help - this help",
            )
