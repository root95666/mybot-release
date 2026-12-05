"""更新客户端（随用户版发布包分发，明文但只做验签/下载/替换）。

安全模型：
- 更新清单用 Ed25519 私钥签名（私钥只在作者发布端），客户端内置公钥验签。
- 攻击者即使控制更新源/网络，也无法伪造通过验签的更新（除非拿到私钥）。
- 核心包下载后校验 SHA256，与签名清单一致才替换。
- 替换前自动备份当前核心，失败可回退。

配置（环境变量）：
- UPDATE_URL        ：update.json 的公网 URL（作者提供）
- MYBOT_VERSION     ：当前版本号（随包固化）
- MYBOT_AUTO_UPDATE ：1/true 自动应用，否则仅提示（默认 1）
- MYBOT_NO_UPDATE_CHECK：1/true 完全跳过检查
"""
import base64
import hashlib
import json
import os
import shutil
import tempfile
import zipfile
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parent

# 内置公钥（作者公钥，硬编码；与发布端 keys/update_public.pem 对应）
PUBLIC_KEY_PEM = b"""-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAHQcVS7VOdQPU8jtUuSxgLeOcpeX+auSpegZ7q9P9a1c=
-----END PUBLIC KEY-----"""


def _version_tuple(v: str):
    try:
        return tuple(int(x) for x in str(v).strip().lstrip("v").split("."))
    except Exception:
        return (0,)


def _verify(doc: dict) -> dict:
    update = doc["update"]
    payload = json.dumps(update, ensure_ascii=False, sort_keys=True).encode()
    sig = base64.b64decode(doc["signature"])
    pub = serialization_load_pub()
    pub.verify(sig, payload)     # 失败抛 InvalidSignature
    return update


def serialization_load_pub():
    from cryptography.hazmat.primitives import serialization
    return serialization.load_pem_public_key(PUBLIC_KEY_PEM)


def check_and_apply(auto: bool = True) -> dict | None:
    url = os.getenv("UPDATE_URL", "").strip()
    if not url:
        return None
    cur = os.getenv("MYBOT_VERSION", "0.0.0")
    resp = httpx.get(url, timeout=15, follow_redirects=True, trust_env=False)
    resp.raise_for_status()
    doc = resp.json()
    update = _verify(doc)        # 验签失败 => 抛异常 => start.py 捕获后跳过，绝不应用
    if _version_tuple(update["version"]) <= _version_tuple(cur):
        return None
    print(f"[updater] 发现新版本 {cur} -> {update['version']}: {update.get('notes', '')}")

    # 下载核心包：相对文件名则基于 update.json 所在目录解析
    dl = update["download_url"]
    if not dl.startswith(("http://", "https://")):
        from urllib.parse import urljoin
        dl = urljoin(url if url.endswith("/") else url.rsplit("/", 1)[0] + "/", dl)
    data = httpx.get(dl, timeout=60, follow_redirects=True, trust_env=False).content
    if hashlib.sha256(data).hexdigest() != update["core_sha256"]:
        raise RuntimeError("更新包校验失败：SHA256 不匹配，拒绝应用")

    # 解压到临时目录，核对结构
    with tempfile.TemporaryDirectory() as td:
        tdp = Path(td)
        with zipfile.ZipFile(__import__("io").BytesIO(data)) as z:
            names = z.namelist()
            if "manifest.json" not in names or not any(n.startswith("vault/") for n in names):
                raise RuntimeError("更新包结构异常，拒绝应用")
            z.extractall(tdp)
        # 备份当前核心
        backup = ROOT.parent / f".backup-{cur}"
        if backup.exists():
            shutil.rmtree(backup)
        backup.mkdir()
        shutil.copy2(ROOT / "manifest.json", backup / "manifest.json")
        if (ROOT / "vault").exists():
            shutil.copytree(ROOT / "vault", backup / "vault")
        # 替换
        shutil.copy2(tdp / "manifest.json", ROOT / "manifest.json")
        if (ROOT / "vault").exists():
            shutil.rmtree(ROOT / "vault")
        shutil.copytree(tdp / "vault", ROOT / "vault")
        print(f"[updater] 已更新到 {update['version']}，旧版本备份在 {backup}")

    if auto:
        print("[updater] 更新已应用，重启后生效。")
    return update


if __name__ == "__main__":
    check_and_apply(auto=False)
