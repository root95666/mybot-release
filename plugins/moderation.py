"""违禁词审核插件：命中违禁词时按策略撤回消息 / 警告 / 仅记录。

- 群主、管理员、ADMIN_QQ_IDS 白名单成员豁免。
- 违禁词按会话（群/私聊）隔离，可用命令维护，也可在面板配置全局词表。
- 撤回走 OneBot delete_msg；非 QQ 平台自动降级为仅记录。

命令（仅管理员可用）：
  /ban add <词>      添加违禁词（空格分隔可多个）
  /ban del <词>      删除违禁词
  /ban list          查看当前会话违禁词
  /ban mode recall|warn|log   切换处理策略（管理员）
"""
from app.plugin_base import Plugin
from app import store


class Plugin(Plugin):
    name = "moderation"
    description = "违禁词审核：命中撤回/警告/记录，管理员豁免"
    version = "0.2"
    config_schema = {
        "global_words": {
            "label": "全局违禁词", "type": "textarea", "default": "",
            "help": "每行一个，对所有会话生效",
        },
        "mode": {
            "label": "处理策略", "type": "select", "default": "recall",
            "options": [
                {"value": "recall", "label": "撤回并警告"},
                {"value": "warn", "label": "仅警告"},
                {"value": "log", "label": "仅记录"},
            ],
        },
        "warn_text": {
            "label": "警告语", "type": "string", "default": "消息包含违禁词，已处理。",
        },
        "exempt_admin": {
            "label": "管理员豁免", "type": "boolean", "default": True,
        },
    }
    default_config = {
        "global_words": "", "mode": "recall",
        "warn_text": "消息包含违禁词，已处理。", "exempt_admin": True,
    }

    def _scope(self, event):
        gid = event.get("group_id")
        return f"mod:{gid if gid else event.get('user_id') or 'unknown'}"

    async def _words(self, event, cfg):
        local = await store.kv_get(self._scope(event), "words", [])
        global_raw = str(cfg.get("global_words", "") or "")
        global_words = [w.strip() for w in global_raw.replace("，", ",").split(",") if w.strip()]
        if "\n" in global_raw:
            global_words += [w.strip() for w in global_raw.splitlines() if w.strip()]
        # 合并去重，保留顺序
        seen, out = set(), []
        for w in list(local) + global_words:
            if w not in seen:
                seen.add(w)
                out.append(w)
        return out

    async def on_load(self):
        self.ctx.log("moderation 插件就绪")

    async def on_message(self, event):
        text = (event.get("text") or "").strip()
        if not text or text.startswith("/"):
            return False
        cfg = await self.get_config()
        if cfg.get("exempt_admin", True) and self.ctx.is_admin(event):
            return False
        words = await self._words(event, cfg)
        if not words:
            return False
        hit = next((w for w in words if w and w in text), None)
        if not hit:
            return False

        mode = str(cfg.get("mode", "recall")).lower()
        msg_id = (event.get("raw") or {}).get("message_id")
        platform = event.get("platform", "qq")

        if mode == "recall" and msg_id and platform == "qq":
            await self.ctx.call_api("delete_msg", {"message_id": int(msg_id)})

        self.ctx.log(
            f"违禁词命中[{hit}] user={event.get('user_id')} group={event.get('group_id')} mode={mode}",
            "warn",
        )
        if mode in ("recall", "warn"):
            await self.ctx.reply(event, str(cfg.get("warn_text", "消息包含违禁词，已处理。")))
        return False  # 不阻断其他插件

    async def on_command(self, command, args, event):
        if command.lower() != "ban":
            return
        # 管理命令需要管理员权限
        action_parts = (args or "").strip().split(maxsplit=1)
        action = action_parts[0].lower() if action_parts else "list"
        rest = action_parts[1].strip() if len(action_parts) > 1 else ""

        if action in ("add", "del", "rm", "mode") and not self.ctx.is_admin(event):
            await self.ctx.reply(event, "权限不足：仅管理员可使用此命令。")
            return

        scope = self._scope(event)
        cfg = await self.get_config()

        if action == "add":
            words = rest.split()
            if not words:
                await self.ctx.reply(event, "用法：/ban add 词1 词2 ...")
                return
            local = await store.kv_get(scope, "words", [])
            for w in words:
                if w not in local:
                    local.append(w)
            await store.kv_set(scope, "words", local)
            await self.ctx.reply(event, f"已添加 {len(words)} 个违禁词，当前共 {len(local)} 个。")

        elif action in ("del", "rm"):
            words = rest.split()
            local = await store.kv_get(scope, "words", [])
            before = len(local)
            local = [w for w in local if w not in words]
            await store.kv_set(scope, "words", local)
            await self.ctx.reply(event, f"已删除 {before - len(local)} 个违禁词，当前共 {len(local)} 个。")

        elif action == "list":
            local = await store.kv_get(scope, "words", [])
            graw = str(cfg.get("global_words", "") or "")
            gwords = [w.strip() for w in graw.replace("\n", ",").split(",") if w.strip()]
            lines = []
            if local:
                lines.append("本会话：" + "、".join(local))
            if gwords:
                lines.append("全局：" + "、".join(gwords))
            await self.ctx.reply(event, "违禁词：\n" + ("\n".join(lines) if lines else "（空）")
                                 + f"\n策略：{cfg.get('mode', 'recall')}")

        elif action == "mode":
            mode = rest.strip().lower()
            if mode not in ("recall", "warn", "log"):
                await self.ctx.reply(event, "用法：/ban mode recall|warn|log")
                return
            await store.set_plugin_config(
                self.name, {**cfg, "mode": mode}
            )
            await self.ctx.reply(event, f"违禁词策略已切换为：{mode}")

        else:
            await self.ctx.reply(event, "用法：/ban add|del|list|mode")
