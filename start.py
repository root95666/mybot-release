"""MyBot 用户版启动器（明文，极简）。

启动流程：
1. （可选）在线更新检查：若配置 UPDATE_URL，启动时检查是否有新版本。
2. 调用 runtime.boot()：完整性校验 + 反调试 + 解密 + memfd 内存加载 + 启动服务。

本文件不含任何业务逻辑，源码公开也不影响保护强度。
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent

# 固化版本号：优先环境变量，其次随包分发的 VERSION.txt
if not os.getenv("MYBOT_VERSION"):
    vf = ROOT / "VERSION.txt"
    if vf.exists():
        os.environ["MYBOT_VERSION"] = vf.read_text(encoding="utf-8").strip()

# （可选）在线更新检查：离线/网络受限时自动降级，不阻断启动
if os.getenv("MYBOT_NO_UPDATE_CHECK", "").lower() not in ("1", "true", "yes"):
    try:
        import updater
        updater.check_and_apply(auto=os.getenv("MYBOT_AUTO_UPDATE", "1").lower() in ("1", "true", "yes"))
    except Exception as e:
        print(f"[updater] 跳过更新检查: {e}")

from runtime import boot
boot()
