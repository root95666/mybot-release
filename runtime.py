"""用户版运行期加载器（随发布包分发，明文但极简）。

职责：
1. 完整性校验：用密钥验证 manifest.json 的 HMAC，任何文件篡改/替换都会导致拒绝启动。
2. 反调试：检测常见调试器与 ptrace 附着（检测到则拒绝运行）。
3. AES-256-GCM 解密每个 .enc 模块。
4. memfd 内存加载：解密出的 .so 直接写入匿名内存文件并从 /proc/self/fd/N 加载，
   磁盘上永远不出现可读的 .so 文件。
5. 启动 uvicorn 服务 app.main:app。

密钥来源优先级：环境变量 MYBOT_PROTECT_KEY > 同目录 key.bin > 交互输入。
"""
import hashlib
import hmac
import importlib.machinery
import importlib.util
import json
import os
import sys
from pathlib import Path

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

MAGIC = b"MYBOTENC1"
KEY_ENV = "MYBOT_PROTECT_KEY"
ROOT = Path(__file__).resolve().parent


def _get_key() -> bytes:
    raw = os.getenv(KEY_ENV, "").strip()
    if not raw:
        kf = ROOT / "key.bin"
        if kf.exists():
            raw = kf.read_text(encoding="utf-8").strip()
    if not raw:
        print("=" * 60)
        print("需要解密密钥。请设置环境变量 MYBOT_PROTECT_KEY，")
        print("或把 KEY.txt 的内容保存到发布包目录的 key.bin。")
        print("=" * 60)
        raise SystemExit(2)
    return hashlib.sha256(raw.encode()).digest()


def _anti_debug() -> None:
    """尽力检测调试器；检测到则退出。注意：可被绕过，属于提高成本而非绝对防护。"""
    # 1) sys.gettrace
    if getattr(sys, "gettrace", lambda: None)():
        raise RuntimeError("调试器检测：拒绝在跟踪模式下运行")
    # 2) /proc/self/status 的 TracerPid
    try:
        status = Path("/proc/self/status").read_text()
        for line in status.splitlines():
            if line.startswith("TracerPid:") and line.split(":", 1)[1].strip() != "0":
                raise RuntimeError("调试器检测：检测到 ptrace 附着")
    except FileNotFoundError:
        pass
    # 3) LD_PRELOAD（常见 hook 注入）
    if os.getenv("LD_PRELOAD", "").strip():
        raise RuntimeError("调试器检测：检测到 LD_PRELOAD 注入")


class _MemoryImporter:
    """把加密模块解密到 memfd 并注册为包内原生模块。"""

    def __init__(self, key: bytes, base: Path):
        self.key = key
        self.base = base
        self.aes = AESGCM(key)
        self._fds = []   # 保持 fd 存活（关闭会导致加载后的模块符号失效）

    def load_module(self, name: str, enc_file: str, aad: str, kind: str = "native") -> None:
        blob = (self.base / enc_file).read_bytes()
        if not blob.startswith(MAGIC):
            raise RuntimeError(f"模块 {name} 加密信封损坏")
        nonce, ct = blob[len(MAGIC):len(MAGIC) + 12], blob[len(MAGIC) + 12:]
        raw = self.aes.decrypt(nonce, ct, aad.encode())

        if kind == "code":
            # 源码 code object：marshal 反序列化后 exec 注入模块，全程内存、不落盘
            import marshal
            code = marshal.loads(raw)
            mod = type(sys.modules[__name__])(name)   # ModuleType
            mod.__file__ = f"<encrypted:{name}>"
            mod.__package__ = name.rpartition(".")[0]
            sys.modules[name] = mod
            exec(code, mod.__dict__)
            return

        # native：memfd 内存加载 .so，磁盘上不落盘
        last = name.rsplit(".", 1)[-1]
        so_name = f"{last}.cpython-311-x86_64-linux-gnu.so"
        fd = os.memfd_create(so_name, 0)
        os.write(fd, raw)
        os.lseek(fd, 0, 0)
        self._fds.append(fd)
        path = f"/proc/self/fd/{fd}"
        loader = importlib.machinery.ExtensionFileLoader(name, path)
        spec = importlib.util.spec_from_loader(name, loader)
        mod = importlib.util.module_from_spec(spec)
        if name in ("app", "app.adapter"):
            mod.__path__ = [str(ROOT)]
        sys.modules[name] = mod
        spec.loader.exec_module(mod)


def boot() -> None:
    key = _get_key()
    _anti_debug()

    manifest_path = ROOT / "manifest.json"
    doc = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest = doc["manifest"]
    sig = doc["hmac"]
    # 完整性校验：manifest 用 key 的 HMAC 签名
    calc = hmac.new(key, json.dumps(manifest, ensure_ascii=False, sort_keys=True).encode(),
                    hashlib.sha256).hexdigest()
    if not hmac.compare_digest(calc, sig):
        raise RuntimeError("完整性校验失败：清单已被篡改，拒绝启动")

    # 校验每个密文文件哈希
    for m in manifest["modules"]:
        p = ROOT / "vault" / m["file"]
        if not p.exists() or hashlib.sha256(p.read_bytes()).hexdigest() != m["sha256"]:
            raise RuntimeError(f"完整性校验失败：模块 {m['name']} 文件被篡改或缺失")

    # 核心明文入口校验（main.py / __init__）：强制，不可放行
    for rel, digest in manifest.get("core_plain", {}).items():
        p = ROOT / rel
        if not p.exists() or hashlib.sha256(p.read_bytes()).hexdigest() != digest:
            raise RuntimeError(f"完整性校验失败：核心入口 {rel} 被篡改，拒绝启动")

    # 将发布包根目录加入 sys.path，便于明文 main.py 以 app.main 导入
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))

    # 外围完整性校验：plugins/web 任何二改（增删改）都会被检测
    peripheral = manifest.get("peripheral", {})
    if peripheral and os.getenv("MYBOT_ALLOW_PERIPHERAL_DRIFT", "").lower() not in ("1", "true", "yes"):
        for area, hashes in peripheral.items():
            base = ROOT / area
            current = {}
            if base.exists():
                for f in base.rglob("*"):
                    if f.is_file() and "__pycache__" not in f.parts and f.suffix != ".pyc":
                        # 与构建端保持一致：相对 ROOT 的路径（plugins/xxx.py）
                        current[f.relative_to(ROOT).as_posix()] = hashlib.sha256(f.read_bytes()).hexdigest()
            if current != hashes:
                added = set(current) - set(hashes)
                removed = set(hashes) - set(current)
                changed = {k for k in set(current) & set(hashes) if current[k] != hashes[k]}
                raise RuntimeError(
                    f"完整性校验失败：{area} 目录被修改（新增 {sorted(added)} / "
                    f"删除 {sorted(removed)} / 改动 {sorted(changed)}）。"
                    f"如需自定义插件，请设置 MYBOT_ALLOW_PERIPHERAL_DRIFT=1 明确放行。")

    # 内存加载所有模块（按依赖顺序：config/store 等基础模块先加载，main 最后）
    importer = _MemoryImporter(key, ROOT / "vault")
    order = sorted(manifest["modules"], key=lambda m: _load_priority(m["name"]))
    for m in order:
        importer.load_module(m["name"], m["file"], m["name"], m.get("kind", "native"))

    # 启动服务：app.main 已由 code 模块 exec 加载到 sys.modules，直接取其 app 对象
    import uvicorn
    main_mod = sys.modules.get("app.main")
    if not main_mod or not hasattr(main_mod, "app"):
        raise RuntimeError("app.main 加载失败：找不到 FastAPI app 对象")
    uvicorn.run(main_mod.app, host=os.getenv("HOST", "0.0.0.0"),
                port=int(os.getenv("PORT", "1029")), log_level=os.getenv("LOG_LEVEL", "info"))


def _load_priority(name: str) -> int:
    order = ["app.config", "app.bus", "app.store", "app.settings", "app.cloud_store", "app.image_host", "app.auth", "app.plugin_meta",
             "app.plugin_base", "app.message", "app.webhook", "app.backup",
             "app.adapter", "app.adapter.base", "app.adapter.qq", "app.adapter.wechat",
             "app.onebot", "app.scheduler", "app.panels", "app.qq_config",
             "app.changelog", "app.official", "app.publish", "app.drafts", "app.users", "app.center",
             "app.plugin_manager", "app.main"]
    try:
        return order.index(name)
    except ValueError:
        # 未知模块必须在 main 之前加载，否则 main.py 的 `from . import X` 会失败
        return order.index("app.main") - 1
