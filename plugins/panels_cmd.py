# [name: panels_cmd]
# [version: 1.1.0]
# [description: QQ 命令管理青龙/呆呆面板：ql 命令族(env/cron/script/repo)、多容器权重/CK 分配]
# [icon: terminal]
# [category: 面板对接]
# [author: mybot]
# [platform: qq]
# [capabilities: network]
# [min_version: 0.9.0]
"""面板对接 QQ 命令插件（对标 autMan 的 ql env/cron 命令）。

命令（主命令 /panel，别名 /pl /面板）：
  /panel                     查看帮助
  /panel list                列出已配置面板
  /panel tasks [面板]        列出任务（省略则用默认面板）
  /panel run <任务名/ID> [面板]  触发运行（模糊匹配任务名）
  /panel stop <任务名/ID> [面板] 停止任务
  /panel log <任务名/ID> [面板]  查看最近日志
  /panel envs [面板]         列出环境变量（值脱敏）
  /panel envset <名> <值> [面板] 修改环境变量（需管理员）
  /panel default <面板>      设为默认面板（需管理员）
  /panel test [面板]         测试连接

运行/停止/改变量/设默认均为敏感操作，需管理员权限（群主/管理员或 ADMIN_QQ_IDS）。
单行回复上限由 message.truncate 控制，日志类自动截断。
"""
from app.plugin_base import Plugin
from app import store, panels


class Plugin(Plugin):
    name = "panels_cmd"
    description = "QQ 命令管理青龙/呆呆面板：ql 命令族 + 多容器权重/CK 分配"
    version = "1.1.0"
    config_schema = {
        "log_chars": {
            "label": "日志回复字数", "type": "slider", "default": 600,
            "min": 200, "max": 1500, "step": 100, "help": "/panel log 单条回复最多显示的字数",
        },
        "fuzzy": {
            "label": "任务名模糊匹配", "type": "boolean", "default": True,
            "help": "运行/停止时用任务名子串匹配（如「签到」），无需记完整名称或 ID",
        },
    }
    default_config = {"log_chars": 600, "fuzzy": True}
    commands = [
        {"name": "panel", "desc": "面板管理：list/tasks/run/stop/log/envs/envset/default/test",
         "aliases": ["pl"], "permission": "member"},
    ]

    async def on_load(self):
        self.ctx.log("panels_cmd 面板命令插件就绪（/panel）")

    async def on_command(self, command, args, event):
        if command not in ("panel", "pl"):
            return
        cfg = await self.get_config()
        parts = (args or "").strip().split()
        action = parts[0].lower() if parts else "help"
        rest = parts[1:]

        if action in ("help", "?", ""):
            await self.ctx.reply(event, self._help())
            return
        if action == "list":
            items = await panels.list_configs(masked=True)
            if not items:
                await self.ctx.reply(event, "尚未配置任何面板连接，请在 Web 面板「面板对接」页添加。")
                return
            lines = ["已配置的面板："]
            for p in items:
                mark = "★" if p.get("is_default") else " "
                tag = "青龙" if p.get("type") == "qinglong" else "呆呆"
                state = "启用" if p.get("enabled", True) else "停用"
                mode = "测试" if p.get("test_mode") else "正常"
                lines.append(f"{mark} {p['name']} [{tag}/{state}/{mode}]")
            await self.ctx.reply(event, "\n".join(lines))
            return

        # 其余操作需要确定面板：最后一个参数若匹配面板名则作为面板，否则用默认
        pname, keywords = await self._resolve_panel_async(rest)
        if not pname:
            await self.ctx.reply(event, "未找到可用面板，请先在 Web 面板添加连接。")
            return
        client = await panels.client_from_config(pname)
        if not client:
            await self.ctx.reply(event, f"面板「{pname}」不存在或配置无效。")
            return

        if action == "tasks":
            r = await client.list_tasks()
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取任务失败：{r.get('error', '未知错误')}")
                return
            tasks = r.get("tasks", [])
            if not tasks:
                await self.ctx.reply(event, f"面板「{pname}」暂无任务。")
                return
            lines = [f"面板「{pname}」任务（{len(tasks)}）："]
            for t in tasks[:30]:
                flag = "✓" if t.get("enabled") else "✗"
                lines.append(f"{flag} {t.get('id')} {t.get('name', '')}  {t.get('schedule', '')}")
            await self.ctx.reply(event, "\n".join(lines))
            return

        if action in ("run", "stop", "log"):
            if not keywords:
                await self.ctx.reply(event, f"用法：/panel {action} <任务名或ID> [面板]")
                return
            if action in ("run", "stop") and not self._is_admin(event):
                await self.ctx.reply(event, "运行/停止任务需要管理员权限。")
                return
            target = await self._resolve_task(client, keywords[0], bool(cfg.get("fuzzy", True)))
            if not target:
                await self.ctx.reply(event, f"未找到任务「{keywords[0]}」，可先 /panel tasks {pname} 查看。")
                return
            tid = target.get("id")
            tname = target.get("name", "")
            if action == "run":
                r = await client.run_task(tid)
            elif action == "stop":
                r = await client.stop_task(tid)
            else:
                r = await client.get_log(tid, limit=int(cfg.get("log_chars", 600) or 600))
            if not r.get("ok"):
                await self.ctx.reply(event, f"{action} 失败：{r.get('error', '未知错误')}")
                return
            if action == "log":
                text = r.get("log") or "(空)"
                await self.ctx.reply(event, f"「{tname}」最近日志：\n{text}")
            else:
                note = r.get("note", "")
                verb = "触发运行" if action == "run" else "发送停止"
                await self.ctx.reply(event, f"已{verb}：{tname}" + (f"（{note}）" if note else ""))
            return

        if action == "envs":
            r = await client.list_envs()
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取环境变量失败：{r.get('error', '未知错误')}")
                return
            envs = r.get("envs", [])
            if not envs:
                await self.ctx.reply(event, f"面板「{pname}」暂无环境变量。")
                return
            lines = [f"面板「{pname}」环境变量（值已脱敏，{len(envs)} 项）："]
            for e in envs[:30]:
                sens = "🔒" if e.get("sensitive") else ""
                alias = e.get("alias") or ""
                lines.append(f"{sens} {e.get('name', '')}" + (f" — {alias}" if alias else ""))
            await self.ctx.reply(event, "\n".join(lines))
            return

        if action == "envset":
            if not self._is_admin(event):
                await self.ctx.reply(event, "修改环境变量需要管理员权限。")
                return
            if len(rest) < 2:
                await self.ctx.reply(event, "用法：/panel envset <变量名> <新值> [面板]")
                return
            varname, value = rest[0], " ".join(rest[1:])
            r = await client.set_env(varname, value)
            if not r.get("ok"):
                await self.ctx.reply(event, f"写入失败：{r.get('error', '未知错误')}")
                return
            note = r.get("note", "")
            await self.ctx.reply(event, f"已写入变量「{varname}」" + (f"（{note}）" if note else ""))
            return

        if action == "default":
            if not self._is_admin(event):
                await self.ctx.reply(event, "设置默认面板需要管理员权限。")
                return
            cfgd = await panels.get_config(pname, masked=False)
            if not cfgd:
                await self.ctx.reply(event, f"面板「{pname}」不存在。")
                return
            cfgd["is_default"] = True
            await panels.save_config(cfgd)
            await store.add_audit("panel_default_cmd", pname)
            await self.ctx.reply(event, f"已将「{pname}」设为默认面板。")
            return

        if action == "test":
            r = await client.test()
            if r.get("ok"):
                await self.ctx.reply(event, f"连接成功：{pname} · {r.get('task_count', 0)} 个任务")
            else:
                await self.ctx.reply(event, f"连接失败：{r.get('error', '未知错误')}")
            return

        # ===== 以下对标 autMan ql 命令族 =====
        if action in ("envget", "envfind", "envremark", "envon", "envoff"):
            return await self._handle_env_action(action, rest, client, pname, event, cfg)

        if action in ("cronfind", "cronstatus", "cronhide", "cookie", "ck"):
            return await self._handle_cron_action(action, rest, client, pname, event)

        if action in ("script", "scripts", "scriptrun", "repo", "repopull"):
            return await self._handle_script_action(action, rest, client, pname, event)

        if action in ("alloc", "allocate"):
            return await self._handle_alloc(rest, event)

        await self.ctx.reply(event, f"未知操作「{action}」。\n" + self._help())

    def _is_admin(self, event) -> bool:
        return self.ctx.get_role(event) in ("admin", "owner")

    async def _resolve_panel_async(self, rest: list):
        """异步版：解析面板名（最后一个参数精确匹配已配置面板名），否则用默认。"""
        if rest:
            items = await panels.list_configs(masked=True)
            names = {p["name"] for p in items}
            if rest[-1] in names:
                return rest[-1], rest[:-1]
        default = await panels.get_default()
        return default, rest

    async def _resolve_task(self, client, keyword: str, fuzzy: bool):
        r = await client.list_tasks()
        if not r.get("ok"):
            return None
        tasks = r.get("tasks", [])
        kw = str(keyword).strip().lower()
        # 精确 ID 优先
        for t in tasks:
            if str(t.get("id")) == kw:
                return t
        if fuzzy:
            for t in tasks:
                if kw in str(t.get("name", "")).lower():
                    return t
        return None

    async def _handle_env_action(self, action, rest, client, pname, event, cfg):
        """对标 ql env get/find/remark/disable/enable"""
        if action == "envfind":
            kw = rest[0] if rest else ""
            if not kw:
                await self.ctx.reply(event, "用法：/panel envfind <名称关键词> [面板]")
                return
            r = await client.env_find(kw)
            if not r.get("ok"):
                await self.ctx.reply(event, f"查找失败：{r.get('error','未知错误')}")
                return
            hits = r.get("envs", [])
            if not hits:
                await self.ctx.reply(event, f"未找到含「{kw}」的变量。")
                return
            lines = [f"找到 {len(hits)} 个变量："]
            for e in hits[:30]:
                state = "启用" if e.get("enabled", True) else "禁用"
                lines.append(f"#{e.get('id')} {e.get('name','')} [{state}] {e.get('remarks','')}")
            await self.ctx.reply(event, "\n".join(lines))
            return

        if action == "envget":
            if not rest:
                await self.ctx.reply(event, "用法：/panel envget <变量ID> [面板]")
                return
            r = await client.env_get(rest[0])
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取失败：{r.get('error','未知错误')}")
                return
            e = r.get("env", {})
            value = str(e.get("value", ""))
            # 敏感值脱敏：CK/令牌类只显示长度
            if value and client._is_sensitive(e.get("name", "")):
                shown = f"******（{len(value)} 字符）"
            else:
                shown = value or "(空)"
            await self.ctx.reply(event,
                f"#{e.get('id')} {e.get('name','')}\n值：{shown}\n备注：{e.get('remarks','')}")
            return

        # 以下命令为敏感操作，需管理员
        if not self._is_admin(event):
            await self.ctx.reply(event, "该操作需要管理员权限。")
            return
        if action == "envremark":
            if len(rest) < 2:
                await self.ctx.reply(event, "用法：/panel envremark <变量ID> <备注> [面板]")
                return
            r = await client.env_set_remark(rest[0], " ".join(rest[1:]))
        elif action == "envon":
            if not rest:
                await self.ctx.reply(event, "用法：/panel envon <变量ID> [面板]")
                return
            r = await client.env_enable(rest[0])
        elif action == "envoff":
            if not rest:
                await self.ctx.reply(event, "用法：/panel envoff <变量ID> [面板]")
                return
            r = await client.env_disable(rest[0])
        else:
            return
        verb = {"envremark": "修改备注", "envon": "启用变量", "envoff": "禁用变量"}[action]
        if not r.get("ok"):
            await self.ctx.reply(event, f"{verb}失败：{r.get('error','未知错误')}")
            return
        note = r.get("note", "")
        await self.ctx.reply(event, f"已{verb}" + (f"（{note}）" if note else ""))

    async def _handle_cron_action(self, action, rest, client, pname, event):
        """对标 ql cron find/status/hide duplicate + cookie status"""
        if action == "cronfind":
            kw = rest[0] if rest else ""
            if not kw:
                await self.ctx.reply(event, "用法：/panel cronfind <任务名关键词> [面板]")
                return
            r = await client.cron_find(kw)
            if not r.get("ok"):
                await self.ctx.reply(event, f"查找失败：{r.get('error','未知错误')}")
                return
            hits = r.get("tasks", [])
            if not hits:
                await self.ctx.reply(event, f"未找到含「{kw}」的任务。")
                return
            lines = [f"找到 {len(hits)} 个任务："]
            for t in hits[:30]:
                flag = "✓" if t.get("enabled") else "✗"
                lines.append(f"{flag} {t.get('id')} {t.get('name','')}  {t.get('schedule','')}")
            await self.ctx.reply(event, "\n".join(lines))
            return

        if action == "cronstatus":
            if not rest:
                await self.ctx.reply(event, "用法：/panel cronstatus <任务ID> [面板]")
                return
            r = await client.cron_status(rest[0])
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取失败：{r.get('error','未知错误')}")
                return
            t = r.get("task", {})
            status = t.get("status_text") or t.get("status") or "未知"
            state = "启用" if t.get("enabled") else "禁用"
            await self.ctx.reply(event,
                f"任务 #{t.get('id')} {t.get('name','')}\n状态：{status} / {state}\ncron：{t.get('schedule','')}")
            return

        if action in ("cookie", "ck"):
            r = await client.cookie_status()
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取失败：{r.get('error','未知错误')}")
                return
            await self.ctx.reply(event,
                f"面板「{pname}」CK 状态：共 {r.get('total',0)} 个，"
                f"启用 {r.get('enabled',0)}，禁用 {r.get('disabled',0)}")
            return

        if action == "cronhide":
            if not self._is_admin(event):
                await self.ctx.reply(event, "该操作需要管理员权限。")
                return
            r = await client.cron_hide_duplicate()
            if r.get("unsupported"):
                await self.ctx.reply(event, f"暂不支持：{r.get('error')}")
            else:
                await self.ctx.reply(event, f"执行结果：{r}")
            return

    async def _handle_script_action(self, action, rest, client, pname, event):
        """对标 ql raw/task/repo"""
        if action in ("script", "scripts"):
            r = await client.script_list()
            if not r.get("ok"):
                await self.ctx.reply(event, f"读取失败：{r.get('error','未知错误')}")
                return
            scripts = r.get("scripts", [])
            if not scripts:
                await self.ctx.reply(event, f"面板「{pname}」暂无脚本。")
                return
            lines = [f"脚本列表（{len(scripts)}）："]
            for s in scripts[:30]:
                if isinstance(s, dict):
                    lines.append(f"- {s.get('filename') or s.get('name') or s.get('path','')}")
                else:
                    lines.append(f"- {s}")
            await self.ctx.reply(event, "\n".join(lines))
            return

        if action == "scriptrun":
            if not rest:
                await self.ctx.reply(event, "用法：/panel scriptrun <脚本文件名> [面板]")
                return
            if not self._is_admin(event):
                await self.ctx.reply(event, "运行脚本需要管理员权限。")
                return
            r = await client.script_run(rest[0])
            if not r.get("ok"):
                await self.ctx.reply(event, f"运行失败：{r.get('error','未知错误')}")
                return
            note = r.get("note", "")
            await self.ctx.reply(event, f"已触发运行脚本「{rest[0]}」" + (f"（{note}）" if note else ""))
            return

        if action in ("repo", "repopull"):
            if action == "repo":
                r = await client.repo_list()
                if not r.get("ok"):
                    await self.ctx.reply(event, f"读取失败：{r.get('error','未知错误')}")
                    return
                repos = r.get("repos", [])
                if not repos:
                    await self.ctx.reply(event, f"面板「{pname}」暂无订阅。")
                    return
                lines = [f"订阅列表（{len(repos)}）："]
                for rp in repos[:20]:
                    if isinstance(rp, dict):
                        lines.append(f"#{rp.get('id')} {rp.get('name','')} {rp.get('url','')}")
                    else:
                        lines.append(f"- {rp}")
                await self.ctx.reply(event, "\n".join(lines))
                return
            # repopull 需管理员
            if not rest:
                await self.ctx.reply(event, "用法：/panel repopull <订阅ID> [面板]")
                return
            if not self._is_admin(event):
                await self.ctx.reply(event, "拉库需要管理员权限。")
                return
            r = await client.repo_pull(rest[0])
            if not r.get("ok"):
                await self.ctx.reply(event, f"拉库失败：{r.get('error','未知错误')}")
                return
            note = r.get("note", "")
            await self.ctx.reply(event, f"已触发拉库 #{rest[0]}" + (f"（{note}）" if note else ""))
            return

    async def _handle_alloc(self, rest, event):
        """CK 按容器权重/容量分配，对标 autMan 面板管理"""
        if not rest:
            await self.ctx.reply(event, "用法：/panel alloc <CK数量> [面板名1,面板名2...]")
            return
        try:
            count = int(rest[0])
        except ValueError:
            await self.ctx.reply(event, "CK 数量须为整数。")
            return
        names = rest[1].split(",") if len(rest) > 1 and rest[1] else None
        r = await panels.allocate_ck(count, names=names)
        if not r.get("ok"):
            await self.ctx.reply(event, f"分配失败：{r.get('error','未知错误')}")
            return
        lines = [f"CK 分配（共 {r['assigned']}/{r['requested']}）："]
        for name, n in r.get("allocation", {}).items():
            lines.append(f"- {name}: {n}")
        lines.append(r.get("note", ""))
        await self.ctx.reply(event, "\n".join(lines))

    def _help(self) -> str:
        return (
            "面板管理命令：\n"
            "/panel list — 列出面板\n"
            "/panel tasks [面板] — 列任务\n"
            "/panel run <任务名/ID> [面板] — 运行（管理员）\n"
            "/panel stop <任务名/ID> [面板] — 停止（管理员）\n"
            "/panel log <任务名/ID> [面板] — 日志\n"
            "/panel envs [面板] — 环境变量（脱敏）\n"
            "/panel envset <名> <值> [面板] — 改变量（管理员）\n"
            "/panel default <面板> — 设默认（管理员）\n"
            "/panel test [面板] — 测试连接\n"
            "—— 对标 autMan ql ——\n"
            "/panel envfind <关键词> · envget <ID> · envremark <ID> <备注>(管理员)\n"
            "/panel envon <ID>(管理员) · envoff <ID>(管理员) · cookie — CK 状态\n"
            "/panel cronfind <关键词> · cronstatus <ID> · cronhide(管理员)\n"
            "/panel script · scriptrun <文件>(管理员) · repo · repopull <ID>(管理员)\n"
            "/panel alloc <CK数量> [面板名,面板名] — 按权重/容量分配"
        )
