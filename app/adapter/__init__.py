"""平台适配层：把 QQ(OneBot) 与未来的微信协议端抽象为统一接口。

插件通过 ctx 发送消息时无需关心底层是 QQ 还是微信。
- 'qq'     : 已接入，基于 OneBot 11 正向 WS（NapCat）
- 'wechat' : 占位适配器，未接入任何协议端；调用会安全降级并返回 not_implemented

后续要接微信时，只需实现 WeChatAdapter 的 _send_private/_send_group/_call_api，
并在 config 中开启，上层代码与插件都无需改动。
"""
from .base import PlatformAdapter, Registry, SendResult
from .qq import QQAdapter

__all__ = ["PlatformAdapter", "Registry", "SendResult", "QQAdapter", "build_default_registry"]


def build_default_registry(onebot_client, wechat_enabled=False, wechat_config=None):
    """构建默认适配器注册表。微信默认关闭（未接入协议端）。"""
    reg = Registry()
    reg.register(QQAdapter(onebot_client))
    # 微信适配器延迟导入，避免未接入时引入额外依赖
    from .wechat import WeChatAdapter
    reg.register(WeChatAdapter(enabled=wechat_enabled, config=wechat_config or {}))
    return reg
