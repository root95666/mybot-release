"""声明式插件示例（v2.12.0 新能力演示）——展示三项新特性如何组合。

本插件演示 autMan 风格的「写头注 + 一个 main/钩子函数」写法：
  1) 声明式触发：# [rule: ...] 直接写头注即可匹配，无需继承 on_message/on_command。
  2) 多轮对话：ctx.await_input() 实现「菜单→确认→执行」交互流。
  3) 图床：ctx.upload_image() 把图片转成公网 URL，ctx.reply_image() 发图。

触发指令：
  /demoqr <内容>     生成二维码图片，经图床转 URL 后发回（演示图床+发图）
  /democonfirm       演示多轮确认流（演示 await_input）

注意：本文件仅作开发示例，默认不启用（面板里可开启）。
"""
import asyncio
import io

# ---- 声明式头注（对标 autMan）----
# [title: 新能力演示]
# [description: 声明式触发+多轮对话+图床 示例]
# [version: 1.0.0]
# [rule: ^demoqr(?:\s+(.+))?$]
# [rule: ^democonfirm$]
# [imType: qq]

from app.plugin_base import Plugin


class Plugin(Plugin):
    name = "demo_declared"
    description = "声明式触发+多轮对话+图床 示例（默认关闭）"
    version = "1.0.0"

    async def on_load(self):
        self.ctx.log("demo_declared 就绪：/demoqr 生成二维码，/democonfirm 多轮确认")

    async def on_declared(self, rule: str, args: list, event: dict):
        """声明式 rule 命中后由框架调用；args 为正则捕获组（对应 autMan sender.param(i)）。"""
        text = str(event.get("text") or "")
        if text.strip().startswith("/demoqr"):
            await self._demo_qr(event, text)
        elif text.strip().startswith("/democonfirm"):
            await self._demo_confirm(event)

    async def _demo_qr(self, event, text):
        parts = text.strip().split(maxsplit=1)
        content = parts[1] if len(parts) > 1 else "MyBot 2.12.0"
        try:
            import qrcode
        except ImportError:
            await self.ctx.reply(event, "请先安装 qrcode 依赖：pip install qrcode[pil]")
            return
        try:
            img = qrcode.make(content)
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            up = await self.ctx.upload_image(buf.getvalue(), "qr.png")
            if not up.get("ok"):
                await self.ctx.reply(event, "图床上传失败：" + up.get("error", "未知错误"))
                return
            await self.ctx.reply(event, f"二维码已生成（图床：{up['provider']}）")
            await self.ctx.reply_image(event, up["url"])
        except Exception as e:
            await self.ctx.reply(event, f"生成失败：{type(e).__name__}: {e}")

    async def _demo_confirm(self, event):
        answer = await self.ctx.await_input(
            event,
            "请输入 y 确认执行，q 取消（60 秒内）：",
            timeout=60,
        )
        if answer is None:
            await self.ctx.reply(event, "已取消或超时")
            return
        await self.ctx.reply(event, f"收到：{answer}，执行完成 ✅")
