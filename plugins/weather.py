"""天气查询插件：基于公开的 wttr.in 免费接口（无需 API key）。

命令：
  /weather <城市>   查询天气，如 /weather 北京
  /weather           查询默认城市（在插件配置里设置，或命令传入）

说明：城市名来自用户输入，接口地址/超时/默认城市全部来自本插件配置（config_schema），
不内置任何账号，也不依赖全局系统设置。网络失败时安全降级，不影响其他插件。
"""
import httpx

from app.plugin_base import Plugin

# 默认值仅作为插件配置的初始种子，运行时一律读 get_config()。
from app.config import WEATHER_BASE_URL, WEATHER_DEFAULT_CITY, WEATHER_TIMEOUT


class Plugin(Plugin):
    name = "weather"
    description = "天气查询：/weather <城市>（wttr.in 免费接口）"
    version = "0.3"
    config_schema = {
        "default_city": {"label": "默认城市", "type": "string", "default": WEATHER_DEFAULT_CITY,
                         "help": "不指定城市时查询该城市"},
        "base_url": {"label": "接口地址", "type": "string", "default": WEATHER_BASE_URL,
                     "help": "wttr.in 或自建地址"},
        "timeout": {"label": "超时(秒)", "type": "float", "default": WEATHER_TIMEOUT,
                    "min": 1, "help": "天气请求超时时间"},
    }
    default_config = {
        "default_city": WEATHER_DEFAULT_CITY,
        "base_url": WEATHER_BASE_URL,
        "timeout": WEATHER_TIMEOUT,
    }

    async def on_load(self):
        cfg = await self.get_config()
        self.ctx.log(f"weather 插件就绪，默认城市：{cfg.get('default_city') or '未设置'}")

    async def on_command(self, command, args, event):
        if command.lower() not in ("weather", "天气"):
            return
        cfg = await self.get_config()
        city = (args or "").strip() or cfg.get("default_city", "")
        if not city:
            await self.ctx.reply(event, "用法：/weather <城市>，或先配置默认城市")
            return
        result = await self._fetch(city)
        if result.get("ok"):
            await self.ctx.reply(event, result["text"])
        else:
            await self.ctx.reply(event, "天气查询失败：" + result.get("error", "未知错误"))

    async def _fetch(self, city):
        cfg = await self.get_config()
        base = (cfg.get("base_url") or WEATHER_BASE_URL).rstrip("/")
        url = f"{base}/{city}?format=j1"
        try:
            async with httpx.AsyncClient(timeout=cfg.get("timeout") or WEATHER_TIMEOUT) as client:
                resp = await client.get(url)
            if resp.status_code >= 400:
                return {"ok": False, "error": f"HTTP {resp.status_code}"}
            data = resp.json()
            cur = data["current_condition"][0]
            desc = cur.get("weatherDesc", [{}])[0].get("value", "?")
            temp = cur.get("temp_C", "?")
            feels = cur.get("FeelsLikeC", "?")
            humidity = cur.get("humidity", "?")
            text = (
                f"{city} 天气：{desc}，{temp}°C（体感 {feels}°C），湿度 {humidity}%"
            )
            return {"ok": True, "text": text}
        except Exception as exc:
            return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
