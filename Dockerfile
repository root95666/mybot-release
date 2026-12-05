FROM python:3.11-slim

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    TZ=Asia/Shanghai

COPY requirements.txt .
RUN pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple -r requirements.txt \
    && pip install --no-cache-dir -i https://pypi.tuna.tsinghua.edu.cn/simple cryptography httpx

# 核心加密模块 + 完整性清单 + 内存加载器 + 启动器
COPY vault/ ./vault/
COPY manifest.json start.py runtime.py updater.py VERSION.txt ./
# 明文区（插件与前端）——受完整性清单保护
COPY plugins/ ./plugins/
COPY web/ ./web/
RUN mkdir -p /app/data

EXPOSE 1029

# 密钥通过环境变量 MYBOT_PROTECT_KEY 注入（不随镜像分发，需单独向作者索取）
# 更新源通过 UPDATE_URL 注入；未注入时 start.py 自动跳过在线更新，不会倒退版本
CMD ["python3.11", "start.py"]
