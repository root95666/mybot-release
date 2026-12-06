/* ============================================================
   MyBot Console — Frontend Logic
   零依赖 · 所有 API 调用与后端契约保持一致
   ============================================================ */

const $  = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const TITLES = {
  dashboard: "总览", messages: "消息记录", plugins: "插件中心",
  commands: "指令管理", sandbox: "调试沙盒",
  tasks: "定时任务", send: "发送消息", webhooks: "Webhook", events: "事件日志",
  panels: "面板对接", qq: "QQ 对接", image: "图床管理", stats: "数据统计", backup: "备份恢复",
  settings: "系统设置", changelog: "更新日志", god: "上帝模式",
};

let ws = null;
let wsRetry = 0;

/* ------------------------------------------------------------
   工具函数
   ------------------------------------------------------------ */
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

function fmtTs(ts) {
  if (!ts) return "";
  return String(ts).replace("T", " ").slice(5, 19);
}

function getToken() { return localStorage.getItem("mybot_token") || ""; }

/* ------------------------------------------------------------
   Toast 通知（替代 alert）
   ------------------------------------------------------------ */
const TOAST_ICON = {
  success: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><polyline points="22 4 12 14.01 9 11.01"/></svg>',
  error:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
  warning: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  info:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>',
};

function toast(message, type = "info", duration = 3200) {
  const stack = $("#toast-stack");
  if (!stack) return;
  const el = document.createElement("div");
  el.className = "toast " + type;
  el.innerHTML = TOAST_ICON[type] + "<span>" + esc(message) + "</span>";
  stack.appendChild(el);
  const remove = () => {
    el.classList.add("out");
    setTimeout(() => el.remove(), 250);
  };
  setTimeout(remove, duration);
}

/* ------------------------------------------------------------
   Modal 弹窗（替代 prompt）
   ------------------------------------------------------------ */
let _modalBeforeClose = null;  // 可选的关闭前钩子（返回 false 阻止关闭）

function openModal({ title, body, footer, icon, wide = false, beforeClose = null }) {
  _modalBeforeClose = beforeClose;
  const overlay = $("#modal-overlay");
  overlay.innerHTML =
    '<div class="modal' + (wide ? " wide" : "") + '" role="dialog" aria-modal="true">' +
      '<div class="modal-head">' +
        (icon ? '<span class="mh-icon">' + icon + "</span>" : "") +
        "<span>" + esc(title) + "</span>" +
        '<button class="close" id="modal-close" aria-label="关闭">&times;</button>' +
      "</div>" +
      '<div class="modal-body">' + body + "</div>" +
      (footer ? '<div class="modal-foot">' + footer + "</div>" : "") +
    "</div>";
  overlay.classList.add("open");
  $("#modal-close").addEventListener("click", closeModal);
  return overlay.querySelector(".modal");
}

function closeModal() {
  if (typeof _modalBeforeClose === "function" && _modalBeforeClose() === false) return;
  const overlay = $("#modal-overlay");
  _modalBeforeClose = null;
  overlay.classList.remove("open");
  setTimeout(() => { if (!overlay.classList.contains("open")) overlay.innerHTML = ""; }, 220);
}

$("#modal-overlay")?.addEventListener("click", (e) => {
  if (e.target.id === "modal-overlay") closeModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#modal-overlay")?.classList.contains("open")) closeModal();
});

/* ------------------------------------------------------------
   统一 API 请求
   ------------------------------------------------------------ */
async function api(path, opts = {}) {
  opts.headers = opts.headers || {};
  const token = getToken();
  if (token) opts.headers["Authorization"] = "Bearer " + token;
  let r;
  try {
    r = await fetch(path, opts);
  } catch (e) {
    toast("网络请求失败：" + e.message, "error");
    throw e;
  }
  if (r.status === 401) {
    localStorage.removeItem("mybot_token");
    location.href = "/login.html";
    throw new Error("unauthorized");
  }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    // BUGFIX: 把 status / detail / error 挂到 Error 上，供调用方区分 409 依赖拦截、
    // 422 必填校验等结构化错误。此前抛出裸 Error 导致 e.status/e.detail 恒为 undefined，
    // 依赖卸载的「强制卸载」弹窗永远不显示、必填错误被显示成 [object Object]。
    const detail = data?.detail !== undefined ? data.detail : data;
    const msg = (typeof detail === "string" && detail) ? detail
      : (detail?.error || detail?.msg || `请求失败（${r.status}）`);
    toast(msg, "error");
    const err = new Error(msg);
    err.status = r.status;
    err.detail = detail;          // 422: {errors:[...]}；409: {dependents:[...], needs_force:true}
    err.payload = data;           // 原始响应体，兜底用
    throw err;
  }
  return data;
}

function logout() {
  localStorage.removeItem("mybot_token");
  location.href = "/login.html";
}

// 未登录直接跳转
if (!getToken()) location.href = "/login.html";

/* ------------------------------------------------------------
   导航 / 移动端抽屉
   ------------------------------------------------------------ */
function switchView(view) {
  $$(".nav a").forEach((a) => a.classList.toggle("active", a.dataset.view === view));
  Object.keys(TITLES).forEach((name) => {
    $("#view-" + name)?.classList.toggle("active", name === view);
  });
  $("#view-title").textContent = TITLES[view] || view;
  closeSidebar();
  if (view === "messages") loadMessages();
  if (view === "plugins") loadPlugins();
  if (view === "commands") loadCommands();
  if (view === "sandbox") { /* 沙盒初始为空，等用户运行 */ }
  if (view === "tasks") { loadSchedParams(); loadTasks(); }
  if (view === "webhooks") loadWebhooks();
  if (view === "panels") loadPanels();
  if (view === "image") loadImageView();
  if (view === "qq") loadQQ();
  if (view === "events") loadEvents();
  if (view === "stats") loadStats();
  if (view === "backup") previewBackup();
  if (view === "settings") loadSettings();
  if (view === "changelog") loadChangelog();
  if (view === "god") loadGod();
}

$$(".nav a").forEach((a) => {
  a.addEventListener("click", (e) => { e.preventDefault(); switchView(a.dataset.view); });
});

$$("[data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => switchView(btn.dataset.goto));
});

function closeSidebar() {
  $("#sidebar").classList.remove("open");
  $("#scrim").classList.remove("show");
}
$("#btn-menu")?.addEventListener("click", () => {
  $("#sidebar").classList.toggle("open");
  $("#scrim").classList.toggle("show");
});
$("#scrim")?.addEventListener("click", closeSidebar);
$("#btn-logout")?.addEventListener("click", logout);

// 时钟
function tickClock() {
  $("#clock").textContent = new Date().toLocaleString("zh-CN", { hour12: false });
}
tickClock();
setInterval(tickClock, 1000);

/* ------------------------------------------------------------
   状态总览
   ------------------------------------------------------------ */
function setCardValue(id, text, state) {
  const el = $("#" + id);
  if (!el) return;
  el.textContent = text;
  el.classList.remove("ok", "bad", "sm");
  if (state) el.classList.add(state);
}

async function loadStatus() {
  try {
    const s = await api("/api/status");
    const platforms = await api("/api/platforms");

    setCardValue("st-running", s.running ? "运行中" : "已停止", s.running ? "ok" : "bad");
    setCardValue("st-onebot", s.onebot_connected ? "已连接" : "未连接", s.onebot_connected ? "ok" : "bad");
    setCardValue("st-plugins", s.plugins, "");
    setCardValue("st-scheduler", s.scheduler ? "运行中" : "已停止", s.scheduler ? "ok" : "bad");
    setCardValue("st-platform", (platforms.default || "-").toUpperCase(), "sm");

    $("#st-onebot-url").textContent = s.onebot_url || "OneBot / NapCat";
    $("#nav-plugin-count").textContent = s.plugins ?? 0;

    $("#info-version").textContent = "v" + (s.version || "-");
    $("#brand-ver").textContent = "v" + (s.version || "-");
    $("#info-onebot").textContent = s.onebot_url || "-";
    $("#info-platform").textContent = (platforms.default || "-").toUpperCase();

    const plist = platforms.platforms || [];
    $("#info-platforms").textContent = plist.length
      ? plist.map((p) => (p.label || p.platform || "?")).join(" / ")
      : "无";

    $("#send-platform").textContent = (platforms.default || "-").toUpperCase();
    $("#send-conn").textContent = s.onebot_connected ? "已连接" : "未连接";
    $("#send-conn").style.color = s.onebot_connected ? "var(--green)" : "var(--red)";

    const dot = $("#conn-dot");
    dot.className = "dot " + (s.onebot_connected ? "on" : "off");
    $("#conn-text").textContent = s.onebot_connected ? "QQ 已连接" : "QQ 未连接";
  } catch (e) { /* api() 已提示 */ }

  // 消息总数与任务数（轻量，本地库）
  try {
    const msgs = await api("/api/messages?limit=2000");
    setCardValue("st-msgs", msgs.length, "");
    const tasks = await api("/api/tasks");
    $("#nav-task-count").textContent = tasks.length;
  } catch (e) {}
}

/* ------------------------------------------------------------
   实时事件流（WebSocket）
   ------------------------------------------------------------ */
const FEED_ICON = {
  in: "↓", out: "↑", info: "·", warn: "!", error: "×", audit: "#", other: "›",
};

function feedRow(rec) {
  const div = document.createElement("div");
  div.className = "row";
  const ts = rec.ts ? '<span class="ts">' + esc(fmtTs(rec.ts)) + "</span>" : "";
  let icon = FEED_ICON.other;
  let cls = "";
  let content = "";

  if (rec.type === "message") {
    const out = rec.direction === "out";
    icon = out ? FEED_ICON.out : FEED_ICON.in;
    cls = out ? "msg-out" : "msg-in";
    const tag = out ? "发送" : "收到";
    const who = rec.sender || rec.user_id || rec.group_id || "";
    content = "[" + tag + "/" + esc(rec.message_type || "") + "] " +
              esc(who) + ": " + esc(rec.content || "");
  } else if (rec.type === "status") {
    const on = !!rec.onebot;
    icon = on ? "✓" : "!";
    cls = "lv-" + (on ? "info" : "warn");
    content = "QQ 连接状态：" + (on ? "已连接" : "断开，将自动重连");
  } else if (rec.type === "log") {
    const lv = rec.level || "info";
    icon = FEED_ICON[lv] || FEED_ICON.other;
    cls = "lv-" + lv;
    content = "[" + lv.toUpperCase() + "] " + esc(rec.msg || "");
  } else {
    content = esc(JSON.stringify(rec));
  }
  div.innerHTML = ts + '<span class="row-icon ' + cls + '">' + icon + "</span>" +
                   '<span class="evt-content ' + cls + '">' + content + "</span>";
  return div;
}

function pushFeed(rec) {
  const feed = $("#live-feed");
  if (!feed) return;
  const level = $("#feed-level")?.value || "";
  if (level && rec.type === "log" && rec.level !== level) return;
  feed.appendChild(feedRow(rec));
  while (feed.children.length > 200) feed.removeChild(feed.firstChild);
  feed.scrollTop = feed.scrollHeight;
}

function connectLive() {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const token = encodeURIComponent(getToken());
  try {
    ws = new WebSocket(proto + "://" + location.host + "/ws/live?token=" + token);
  } catch (e) {
    setTimeout(connectLive, 3000);
    return;
  }
  ws.onopen = () => {
    wsRetry = 0;
    $("#info-ws").textContent = "已连接";
    $("#info-ws").style.color = "var(--green)";
  };
  ws.onmessage = (e) => {
    try { pushFeed(JSON.parse(e.data)); } catch (err) {}
  };
  ws.onclose = () => {
    $("#info-ws").textContent = "重连中…";
    $("#info-ws").style.color = "var(--amber)";
    wsRetry = Math.min(wsRetry + 1, 5);
    setTimeout(connectLive, Math.min(1000 * wsRetry, 5000));
  };
  ws.onerror = () => { try { ws.close(); } catch (e) {} };
}

$("#feed-level")?.addEventListener("change", () => { $("#live-feed").innerHTML = ""; });
$("#btn-clear-feed")?.addEventListener("click", () => { $("#live-feed").innerHTML = ""; });

/* ------------------------------------------------------------
   消息记录
   ------------------------------------------------------------ */
async function loadMessages() {
  const kw = encodeURIComponent($("#msg-keyword").value.trim());
  const dir = encodeURIComponent($("#msg-direction").value);
  const list = await api("/api/messages?limit=200&keyword=" + kw + "&direction=" + dir);
  let html =
    '<div class="tr head"><span>时间</span><span>方向</span><span>类型</span><span>内容</span></div>';
  list.forEach((m) => {
    const out = m.direction === "out";
    const who = m.sender || m.user_id || m.group_id || "";
    html +=
      '<div class="tr">' +
        '<span class="cell nowrap mono muted">' + esc(fmtTs(m.ts)) + "</span>" +
        '<span class="cell"><span class="dir-tag ' + (out ? "out" : "in") + '">' +
          '<span class="arrow">' + (out ? "↑" : "↓") + "</span>" +
          (out ? "发送" : "收到") + "</span></span>" +
        '<span class="cell muted">' + esc(m.message_type || "") + "</span>" +
        '<span class="cell msg-text">' +
          (who ? '<b style="color:var(--text-2)">' + esc(who) + "</b>：" : "") +
          esc(m.content || "") +
        "</span>" +
      "</div>";
  });
  $("#msg-list").innerHTML = html || emptyHtml("暂无消息记录");
}

function emptyHtml(text) {
  return '<div class="empty">' +
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
    "<p>" + esc(text) + "</p></div>";
}

$("#btn-search-msg")?.addEventListener("click", loadMessages);
$("#btn-refresh-msg")?.addEventListener("click", loadMessages);
$("#msg-keyword")?.addEventListener("keydown", (e) => { if (e.key === "Enter") loadMessages(); });

/* ------------------------------------------------------------
   插件中心（卡片化 / 搜索 / 分类筛选）
   ------------------------------------------------------------ */
// 已知插件的兜底映射（后端未返回头注时使用）；头注优先。未知插件按名称哈希分配稳定配色
const PLUGIN_META = {
  weather:    { cat: "生活工具", icon: "cloud",    color: "cyan" },
  todo:       { cat: "效率工具", icon: "list",     color: "purple" },
  keyword:    { cat: "消息互动", icon: "tag",      color: "blue" },
  moderation: { cat: "群管安全", icon: "shield",   color: "red" },
  welcome:    { cat: "群管安全", icon: "hand",     color: "amber" },
  echo:       { cat: "开发调试", icon: "terminal", color: "slate" },
};
const PLUGIN_ICONS = {
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/><path d="M8 14h.01M12 14h.01M16 14h.01"/>',
  cloud:    '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
  list:     '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  tag:      '<path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z"/><line x1="7" y1="7" x2="7.01" y2="7"/>',
  shield:   '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><polyline points="9 12 11 14 15 10"/>',
  hand:     '<path d="M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6c0 5-3 8-8 8h-2c-4 0-6-2-7-5l-2-5a2 2 0 0 1 3.5-1.5L6 12"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  star:     '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  bell:     '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0"/>',
  music:    '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  gear:     '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>',
  chart:    '<line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/>',
  link:     '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  rocket:   '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>',
  puzzle:   '<path d="M12 2v4M12 18v4M4.9 4.9l2.8 2.8M16.3 16.3l2.8 2.8M2 12h4M18 12h4M4.9 19.1l2.8-2.8M16.3 7.7l2.8-2.8"/><circle cx="12" cy="12" r="3"/>',
};
const PLUGIN_COLORS = ["green", "cyan", "purple", "blue", "red", "amber"];
const ICON_COLORS = ["green", "cyan", "purple", "blue", "red", "amber", "slate"];
let _pluginsCache = [];
let _pluginFilter = { q: "", status: "all", cat: "all" };

function pluginMeta(p) {
  const name = typeof p === "string" ? p : (p && p.name) || "";
  const fallback = PLUGIN_META[name] || (() => {
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return { cat: "其他", icon: "puzzle", color: PLUGIN_COLORS[h % PLUGIN_COLORS.length] };
  })();
  if (typeof p === "string" || !p) return fallback;
  // 头注优先：icon / category 来自后端
  const icon = p.icon && PLUGIN_ICONS[p.icon] ? p.icon : fallback.icon;
  let color = fallback.color;
  const iconIdx = Object.keys(PLUGIN_ICONS).indexOf(icon);
  if (iconIdx >= 0 && !PLUGIN_META[name]) color = ICON_COLORS[iconIdx % ICON_COLORS.length];
  return { cat: p.category || fallback.cat, icon, color, author: p.author || "" };
}

function renderPluginCards() {
  const q = _pluginFilter.q.trim().toLowerCase();
  const list = _pluginsCache.filter((p) => {
    if (_pluginFilter.status === "on" && !p.enabled) return false;
    if (_pluginFilter.status === "off" && p.enabled) return false;
    if (_pluginFilter.cat !== "all" && pluginMeta(p).cat !== _pluginFilter.cat) return false;
    if (q) {
      const hay = (p.name + " " + (p.description || "") + " " + pluginMeta(p).cat + " " + (p.author || "")).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  let html = "";
  list.forEach((p) => {
    const m = pluginMeta(p);
    const icon = PLUGIN_ICONS[m.icon] || PLUGIN_ICONS.puzzle;
    const cfgBtn = p.configurable
      ? '<button class="btn mini ghost" data-config="' + esc(p.name) + '">配置</button>'
      : "";
    // 官方云插件不提供源码查看；自写/上传的本地插件保留源码按钮
    const srcBtn = p.from_cloud ? "" : '<button class="btn mini ghost" data-source="' + esc(p.name) + '" title="查看源码">源码</button>';
    const scopeBtn = '<button class="btn mini ghost' + (p.scope_configured ? ' scope-on' : '') +
      '" data-scope="' + esc(p.name) + '" title="作用范围">' + (p.scope_configured ? "范围●" : "范围") + '</button>';
    const uninstBtn = p.installed
      ? '<button class="btn mini ghost danger" data-uninstall="' + esc(p.name) + '" title="卸载插件">卸载</button>'
      : "";
    const healthBtn = '<button class="btn mini ghost" data-health="' + esc(p.name) + '" title="健康状态">' + healthBadge(p) + '</button>';
    // 健康徽章：调用次数 + 成功率，失败标红
    function healthBadge(pl) {
      const h = pl.health || {};
      if (!h.calls) return '<span class="hb hb-idle">健康</span>';
      const cls = h.fail > 0 ? "hb-bad" : "hb-good";
      return '<span class="hb ' + cls + '">' + h.calls + '次 · ' + h.success_rate + '%</span>';
    }
    const deps = p.dependencies || [];
    const missing = p.missing_deps || [];
    const depTag = deps.length
      ? '<span class="pcard-dep' + (missing.length ? ' dep-miss' : '') + '" title="依赖：' + esc(deps.join(", ")) + (missing.length ? '（缺失：' + esc(missing.join(", ")) + '）' : '') + '">↳ ' + deps.length + ' 依赖' + (missing.length ? ' ⚠' : '') + '</span>'
      : "";
    html +=
      '<div class="pcard' + (p.enabled ? "" : " off") + '">' +
        '<div class="pcard-top">' +
          '<div class="pcard-icon ' + m.color + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + icon + '</svg></div>' +
          '<span class="pcard-status ' + (p.enabled ? "on" : "") + '">' + (p.enabled ? "运行中" : "已停用") + '</span>' +
        '</div>' +
        '<div class="pcard-name">' + esc(p.name) + '<span class="pcard-ver">v' + esc(p.version || "0.1") + '</span></div>' +
        '<div class="pcard-desc">' + esc(p.description || "暂无描述") + '</div>' +
        (p.author ? '<div class="pcard-author">作者 ' + esc(p.author) + '</div>' : "") +
        '<div class="pcard-foot">' +
          '<span class="pcard-cat">' + esc(m.cat) + '</span>' + depTag +
          '<div class="pcard-actions">' +
            '<div class="pcard-act-row">' + cfgBtn + scopeBtn + healthBtn + '</div>' +
            '<div class="pcard-act-row">' + srcBtn + uninstBtn +
              '<label class="switch" title="' + (p.enabled ? "停用" : "启用") + '">' +
                '<input type="checkbox" data-plugin="' + esc(p.name) + '"' + (p.enabled ? " checked" : "") + ">" +
                '<span class="slider"></span>' +
              '</label>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';
  });
  $("#plugin-list").innerHTML = html || emptyHtml(_pluginsCache.length ? "没有匹配的插件" : "暂无插件");

  $$("#plugin-list [data-config]").forEach((b) => b.addEventListener("click", () => openPluginConfig(b.dataset.config)));
  $$("#plugin-list [data-plugin]").forEach((cb) => cb.addEventListener("change", () => togglePlugin(cb.dataset.plugin, cb.checked)));
  $$("#plugin-list [data-source]").forEach((b) => b.addEventListener("click", () => viewPluginSource(b.dataset.source)));
  $$("#plugin-list [data-scope]").forEach((b) => b.addEventListener("click", () => openPluginScope(b.dataset.scope)));
  $$("#plugin-list [data-health]").forEach((b) => b.addEventListener("click", () => openPluginHealth(b.dataset.health)));
  $$("#plugin-list [data-uninstall]").forEach((b) => b.addEventListener("click", () => uninstallPlugin(b.dataset.uninstall)));
}

async function openPluginScope(name) {
  let scope;
  try {
    scope = await api("/api/plugins/" + encodeURIComponent(name) + "/scope");
  } catch (e) { toast("读取作用范围失败", "error"); return; }
  const field = (key, label, hint) =>
    '<div class="scope-field"><label>' + label + '</label>' +
    '<input class="input" data-scope-key="' + key + '" value="' + esc((scope[key] || []).join(", ")) + '" placeholder="' + hint + '">' +
    '<div class="scope-help">' + hint + '</div></div>';
  openModal({
    title: "作用范围 · " + name,
    body:
      '<div class="scope-desc">留空表示不限制。白名单：命中才生效；黑名单：命中即跳过。两者可叠加，最后再按角色门槛过滤。</div>' +
      field("allow_groups", "允许的群", "群号，逗号分隔；留空不限群") +
      field("allow_users", "允许的用户", "私聊用户号；留空不限用户") +
      field("deny_groups", "屏蔽的群", "这些群里不生效") +
      field("deny_users", "屏蔽的用户", "这些用户不生效") +
      '<div class="scope-field"><label>最低角色</label><select class="select" data-scope-key="min_role">' +
        Object.keys(PERM_LABEL).map((k) =>
          '<option value="' + k + '"' + (scope.min_role === k ? " selected" : "") + '>' + PERM_LABEL[k] + '</option>'
        ).join("") + '</select></div>',
    footer:
      '<button class="btn" id="scope-close">取消</button>' +
      '<button class="btn ghost" id="scope-reset">重置为不限</button>' +
      '<button class="btn primary" id="scope-save">保存</button>',
  });
  $("#scope-close")?.addEventListener("click", closeModal);
  $("#scope-reset")?.addEventListener("click", async () => {
    await api("/api/plugins/" + encodeURIComponent(name) + "/scope", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: {} }),
    });
    toast("作用范围已重置", "success"); closeModal(); loadPlugins();
  });
  $("#scope-save")?.addEventListener("click", async () => {
    const rules = {};
    $$(".modal [data-scope-key]").forEach((el) => {
      const k = el.dataset.scopeKey;
      rules[k] = k === "min_role" ? el.value : el.value.split(/[,\s]+/).filter(Boolean);
    });
    await api("/api/plugins/" + encodeURIComponent(name) + "/scope", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scope: rules }),
    });
    toast("作用范围已保存", "success"); closeModal(); loadPlugins();
  });
}

async function viewPluginSource(name) {
  try {
    const r = await fetch("/api/plugins/" + encodeURIComponent(name) + "/source", {
      headers: { Authorization: "Bearer " + getToken() },
    });
    if (!r.ok) { toast("读取源码失败", "error"); return; }
    const src = await r.text();
    openModal({
      title: "插件源码 · " + name,
      wide: true,
      body: '<pre class="code-view">' + esc(src) + '</pre>',
      footer: '<button class="btn" id="src-copy">复制源码</button><button class="btn primary" id="src-close">关闭</button>',
    });
    $("#src-close")?.addEventListener("click", closeModal);
    $("#src-copy")?.addEventListener("click", async () => {
      try { await navigator.clipboard.writeText(src); toast("已复制源码", "success"); }
      catch (e) { toast("复制失败，请手动选择", "warning"); }
    });
  } catch (e) { toast("读取源码失败", "error"); }
}

async function uninstallPlugin(name) {
  openModal({
    title: "卸载插件 · " + name,
    body:
      '<div class="desc">卸载将删除插件源码。请选择是否同时清除该插件的配置、开关、作用范围与数据：</div>' +
      '<label class="uninstall-opt"><input type="radio" name="purge-opt" value="keep" checked>' +
        '<span><b>保留配置与数据（推荐）</b><br><small>下次重装同名插件时自动恢复原来的开关与配置</small></span></label>' +
      '<label class="uninstall-opt"><input type="radio" name="purge-opt" value="purge">' +
        '<span><b>全部清除</b><br><small>一并删除配置、开关状态、作用范围、健康记录与插件数据桶</small></span></label>' +
      '<div class="uninstall-warn">如其它插件声明依赖它，卸载会被阻止（可在提示中强制卸载）。</div>',
    footer: '<button class="btn" id="un-cancel">取消</button>' +
            '<button class="btn danger" id="un-confirm">确认卸载</button>',
  });
  $("#un-cancel")?.addEventListener("click", closeModal);
  $("#un-confirm")?.addEventListener("click", async () => {
    const opt = $(".modal input[name='purge-opt']:checked")?.value || "keep";
    const btn = $("#un-confirm");
    btn.disabled = true; btn.textContent = "卸载中…";
    await doUninstall(name, opt === "purge", false);
  });
}

async function doUninstall(name, purge, force) {
  try {
    await api("/api/plugins/" + encodeURIComponent(name) + "/uninstall", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ purge: purge, force: force }),
    });
    closeModal();
    toast("插件已卸载：" + name, "success");
    loadPlugins();
  } catch (e) {
    // 409：依赖拦截，展示强制卸载选项
    if (e.status === 409 || (e.detail && e.detail.dependents)) {
      const d = e.detail || {};
      openModal({
        title: "无法卸载 · " + name,
        body:
          '<div class="install-err">插件仍被其它插件依赖：' + esc((d.dependents || []).join(", ")) + '</div>' +
          '<div class="desc">建议先卸载依赖它的插件。若确认这些依赖已失效，可强制卸载。</div>',
        footer:
          '<button class="btn" id="dep-cancel">返回</button>' +
          '<button class="btn danger" id="dep-force">强制卸载</button>',
      });
      $("#dep-cancel")?.addEventListener("click", closeModal);
      $("#dep-force")?.addEventListener("click", () => doUninstall(name, purge, true));
      return;
    }
    const btn = $("#un-confirm");
    if (btn) { btn.disabled = false; btn.textContent = "确认卸载"; }
    toast("卸载失败：" + (e.detail?.error || e.message || "未知错误"), "error");
  }
}

async function openPluginHealth(name) {
  let h;
  try { h = await api("/api/plugins/" + encodeURIComponent(name) + "/health"); }
  catch (e) { toast("读取健康状态失败", "error"); return; }
  const rateCls = h.fail > 0 ? "bad" : "good";
  openModal({
    title: "健康状态 · " + name,
    body:
      '<div class="health-grid">' +
        '<div class="health-cell"><span>调用次数</span><b>' + h.calls + '</b></div>' +
        '<div class="health-cell"><span>成功</span><b class="good">' + h.ok + '</b></div>' +
        '<div class="health-cell"><span>失败</span><b class="' + (h.fail ? "bad" : "") + '">' + h.fail + '</b></div>' +
        '<div class="health-cell"><span>成功率</span><b class="' + rateCls + '">' + h.success_rate + '%</b></div>' +
      '</div>' +
      '<div class="health-meta">最近调用：' + esc(h.last_call || "—") + '</div>' +
      (h.last_error
        ? '<div class="health-error"><b>最近错误</b>（' + esc(h.last_error_at) + '）<pre>' + esc(h.last_error) + '</pre></div>'
        : '<div class="health-ok">✓ 暂无错误记录</div>'),
    footer: '<button class="btn primary" id="health-close">关闭</button>',
  });
  $("#health-close")?.addEventListener("click", closeModal);
}

function renderPluginCatChips() {
  // BUGFIX: 必须传插件对象而非字符串 name —— 传字符串会走 fallback 映射（按名称哈希/内置表），
  // 与 renderPluginCards 里 pluginMeta(p) 的头注优先分类不一致，导致自定义 category 筛选不到。
  const cats = ["all"].concat(
    Array.from(new Set(_pluginsCache.map((p) => pluginMeta(p).cat))).sort()
  );
  const labels = { all: "全部分类" };
  $("#plugin-cat-chips").innerHTML = cats.map((c) =>
    '<button class="fchip cat' + (_pluginFilter.cat === c ? " active" : "") + '" data-cat="' + esc(c) + '">' +
    esc(labels[c] || c) + '</button>'
  ).join("");
  $$("#plugin-cat-chips .fchip").forEach((b) => b.addEventListener("click", () => {
    _pluginFilter.cat = b.dataset.cat;
    renderPluginCatChips();
    renderPluginCards();
  }));
}

async function loadPlugins() {
  const list = await api("/api/plugins");
  _pluginsCache = list;
  $("#nav-plugin-count").textContent = list.length;
  $("#plugin-datalist").innerHTML = list.map((p) => '<option value="' + esc(p.name) + '"></option>').join("");
  renderPluginCatChips();
  renderPluginCards();
  loadCloud(); // 云插件标签：加载订阅状态与列表（有更新则打点，不自动装载）
}

/* ------------------------------------------------------------
   云插件订阅（官方签名源，只在 Web 端操作）
   ------------------------------------------------------------ */
let _cloudPlugins = [];
let _officialState = null;

async function loadCloud() {
  const listBox = $("#cloud-list");
  if (!listBox) return;
  try {
    const [st, data, off] = await Promise.all([
      api("/api/cloud/status"),
      api("/api/cloud/plugins"),
      api("/api/official/status"),
    ]);
    _cloudPlugins = data.plugins || [];
    renderCloudSource(st);
    renderCloudList();
    $("#cloud-update-dot")?.toggleAttribute("hidden", !(st.updatable > 0));
    // 云插件发布管理已迁移到「上帝模式」页面，云标签不再显示管理入口。
    _officialState = off;
  } catch (e) {
    listBox.innerHTML = emptyHtml("加载云插件失败：" + (e.detail || e.message || "未知错误"));
  }
}

function renderCloudSource(st) {
  const bar = $("#cloud-source-bar");
  if (!bar) return;
  // 官方源固定内置，无"填地址/更换/取消订阅"入口；这里只做状态展示。
  const seal = st.sealed ? '<span class="cloud-seal">✓ 官方签名认证</span>' : "";
  const syncInfo = st.last_sync ? "上次检查：" + esc(st.last_sync) : "尚未检查";
  const err = st.last_error ? '<span class="cloud-err">⚠ ' + esc(st.last_error) + "</span>" : "";
  bar.innerHTML =
    '<div class="cloud-status">' +
      "<div><b>" + esc(st.publisher || "官方源") + "</b> " + seal + " <span class=\"tag green\">固定内置</span></div>" +
      '<div class="cs-meta">' + syncInfo + " · 共 " + st.cloud_count + " 个 · 已装 " + st.installed_cloud + " 个 " + err + "</div>" +
    "</div>";
}

/* ---- 官方总管理员：草稿管理 + 一键发布（登录即官方，无二次解锁）---- */
async function openOfficialManage() {
  try {
    const r = await api("/api/official/drafts");
    const drafts = r.drafts || [];
    let rows = "";
    if (!drafts.length) {
      rows = '<div class="hint">草稿箱为空。上传插件源码后即可一键发布到云商店。</div>';
    } else {
      rows = '<div class="draft-list">' + drafts.map((d) =>
        '<div class="draft-row">' +
          '<div class="draft-info"><b>' + esc(d.title || d.name) + '</b> <span class="tag">' + esc(d.version) + '</span>' +
            '<div class="hint">' + esc(d.category || "") + ' · ' + esc(d.name) + '.py · ' + (d.size / 1024).toFixed(1) + 'KB</div></div>' +
          '<button class="btn mini ghost danger" data-draft-del="' + esc(d.name) + '">删除</button>' +
        "</div>").join("") + "</div>";
    }
    const body =
      '<div class="config-field"><b>发布草稿（' + drafts.length + '）</b>' + rows + "</div>" +
      '<div class="config-field"><b>上传插件到草稿箱</b>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">' +
          '<input class="input" id="od-name" placeholder="插件名（英文，如 myplugin）" style="flex:1;min-width:160px">' +
        "</div>" +
        '<textarea class="textarea mono" id="od-source" rows="10" placeholder="粘贴完整 Python 插件源码（含 # [name: ...] 等头注）"></textarea>' +
        '<button class="btn mini" id="od-upload" style="margin-top:8px">上传到草稿</button>' +
      "</div>" +
      '<p class="hint">发布会用官方印章对索引与每个插件签名，朋友端验签后即可装载。发布前仍做语法/Plugin 类检查。</p>';
    openModal({
      title: "管理云插件 · 官方", wide: true, body,
      footer: '<button class="btn ghost" id="om-close">关闭</button><button class="btn primary" id="om-publish">一键发布（' + drafts.length + '）</button>',
    });
    $("#om-close").onclick = closeModal;
    $$("[data-draft-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("确定删除草稿「" + b.dataset.draftDel + "」？")) return;
      try { await api("/api/official/drafts/" + encodeURIComponent(b.dataset.draftDel), { method: "DELETE" }); toast("已删除", "success"); closeModal(); openOfficialManage(); }
      catch (e) {}
    });
    $("#od-upload").onclick = async () => {
      const name = ($("#od-name").value || "").trim();
      const source = $("#od-source").value || "";
      if (!name || !source) { toast("请填插件名与源码", "warning"); return; }
      try { await api("/api/official/drafts/upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, source }) }); toast("已加入草稿", "success"); closeModal(); openOfficialManage(); }
      catch (e) {}
    };
    $("#om-publish").onclick = async () => {
      if (!drafts.length) { toast("草稿箱为空", "warning"); return; }
      if (!confirm("确定发布这 " + drafts.length + " 个插件到官方云商店？发布后朋友端即可看到。")) return;
      try {
        const r = await api("/api/official/publish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) });
        toast("已发布 " + r.count + " 个官方插件", "success");
        closeModal(); loadCloud();
      } catch (e) {}
    };
  } catch (e) { /* api() 已 toast */}
}

function renderCloudList() {
  const box = $("#cloud-list");
  if (!box) return;
  const q = (($("#cloud-search").value) || "").trim().toLowerCase();
  const list = _cloudPlugins.filter((p) =>
    !q || (p.title + " " + p.name + " " + p.description + " " + p.category).toLowerCase().includes(q));
  if (!list.length) {
    box.innerHTML = emptyHtml(_cloudPlugins.length ? "没有匹配的云插件" : "订阅成功，但官方源里暂时没有插件");
    return;
  }
  box.innerHTML = list.map((p) => {
    const m = pluginMeta(p);
    const icon = PLUGIN_ICONS[m.icon] || PLUGIN_ICONS.puzzle;
    const badge = p.state === "upgradable"
      ? '<span class="tag amber">有更新</span>'
      : p.state === "installed" ? '<span class="tag green">已装</span>' : "";
    let action, status;
    if (p.state === "installable") {
      action = '<button class="btn mini primary" data-cloud-install="' + esc(p.name) + '">装载</button>';
      status = '<span class="pcard-status">未装载</span>';
    } else if (p.state === "upgradable") {
      action = '<button class="btn mini primary" data-cloud-install="' + esc(p.name) + '">升级</button>';
      status = '<span class="pcard-status on">可升级</span>';
    } else {
      action = '<button class="btn mini ghost" disabled>已装载</button>';
      status = '<span class="pcard-status on">已装载</span>';
    }
    const compat = p.compatible ? "" : '<span class="tag red">版本不兼容</span>';
    const verLine = p.state === "upgradable"
      ? "已装 v" + esc(p.local_version) + " → 可升 v" + esc(p.version)
      : "v" + esc(p.version);
    return '<div class="pcard cloud-card">' +
      '<div class="pcard-top">' +
        '<div class="pcard-icon ' + m.color + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + icon + "</svg></div>" +
        status +
      "</div>" +
      '<div class="pcard-name">' + esc(p.title || p.name) + '<span class="pcard-ver">' + esc(p.version) + "</span></div>" +
      '<div class="pcard-desc">' + esc(p.description || "暂无描述") + "</div>" +
      '<div class="pcard-author">' + verLine + " · " + esc(p.author || "官方") + "</div>" +
      (compat ? '<div style="margin-top:-4px">' + compat + "</div>" : "") +
      '<div class="pcard-foot">' +
        '<span class="pcard-cat">' + esc(p.category || "云插件") + "</span>" +
        '<div class="pcard-actions">' + action +
        "</div>" +
      "</div>" +
    "</div>";
  }).join("");

  $$("[data-cloud-install]").forEach((b) => b.onclick = () => installCloud(b.dataset.cloudInstall));
}

async function installCloud(name) {
  const p = _cloudPlugins.find((x) => x.name === name) || {};
  try {
    const r = await api("/api/cloud/plugins/" + encodeURIComponent(name) + "/install", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
    });
    if (r.needs_confirm) {
      // 官方源插件也不免检：仍需用户确认，但不展示源码与扫描检查项（全部隐藏）
      const body = '<div class="config-field"><b>「' + esc(name) + '」被标记为需要确认</b>' +
        '<p class="hint">' + esc(r.error || "该插件触发了安全检查") + '</p>' +
        '<p class="hint">这是官方源插件，确认来源可信后继续。</p></div>';
      openModal({
        title: "确认装载", body,
        footer: '<button class="btn ghost" id="cic-cancel">取消</button><button class="btn primary" id="cic-go">仍然装载</button>',
      });
      $("#cic-cancel").onclick = closeModal;
      $("#cic-go").onclick = async () => {
        try {
          const r2 = await api("/api/cloud/plugins/" + encodeURIComponent(name) + "/install", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirm: true, ignore_compat: true }),
          });
          if (!r2.success) throw new Error(r2.error || "装载失败");
          toast("已装载 " + name, "success");
          closeModal();
          loadPlugins();
        } catch (e) { toast(e.detail || e.message || "装载失败", "error"); }
      };
      return;
    }
    if (!r.success) throw new Error(r.error || "装载失败");
    toast((p.state === "upgradable" ? "已升级 " : "已装载 ") + name, "success");
    loadPlugins();
  } catch (e) { toast(e.detail || e.message || "装载失败", "error"); }
}

async function syncCloud() {
  try {
    const r = await api("/api/cloud/sync", { method: "POST" });
    if (!r.ok) { toast(r.error || "检查失败", "error"); return; }
    toast("检查完成，官方源现有 " + r.count + " 个插件", "success");
    loadCloud();
  } catch (e) { toast(e.detail || e.message || "检查失败", "error"); }
}

// 标签切换
$$("[data-ptab]").forEach((tab) => tab.onclick = () => {
  $$("[data-ptab]").forEach((t) => t.classList.toggle("active", t === tab));
  const isCloud = tab.dataset.ptab === "cloud";
  $("#ptab-local")?.toggleAttribute("hidden", isCloud);
  $("#ptab-cloud")?.toggleAttribute("hidden", !isCloud);
  if (isCloud) {
    if ($("#cloud-update-dot")) $("#cloud-update-dot").hidden = true;
    loadCloud();
  }
});
$("#btn-cloud-sync")?.addEventListener("click", syncCloud);
$("#cloud-search")?.addEventListener("input", renderCloudList);

async function togglePlugin(name, enabled) {
  await api("/api/plugins/" + encodeURIComponent(name) + "/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  toast("插件 " + name + (enabled ? " 已启用" : " 已停用"), "success");
  loadPlugins();
}

async function reloadPlugins() {
  const btn = $("#btn-reload-plugins");
  if (btn) btn.innerHTML = '<span class="spinner"></span> 重载中';
  try {
    const r = await api("/api/plugins/reload", { method: "POST" });
    toast("插件已重载（" + (r.plugins?.length ?? 0) + " 个）", "success");
    loadPlugins();
  } finally {
    if (btn) btn.textContent = "重载插件";
  }
}

/* ------------------------------------------------------------
   指令管理
   ------------------------------------------------------------ */
let _commandsCache = [];
const PERM_LABEL = { member: "所有人", admin: "管理员+", owner: "仅群主" };

async function loadCommands() {
  const list = await api("/api/commands");
  _commandsCache = list;
  $("#nav-command-count").textContent = list.length;
  let html = "";
  if (!list.length) {
    html = emptyHtml("暂无插件声明指令。插件在类里用 commands = [...] 声明后会出现在这里。");
  } else {
    list.forEach((c) => {
      html +=
        '<div class="cmd-row' + (c.enabled ? "" : " off") + '">' +
          '<div class="cmd-main">' +
            '<div class="cmd-name">/' + esc(c.command) +
              '<span class="cmd-plugin">' + esc(c.plugin) + '</span>' +
            '</div>' +
            '<div class="cmd-desc">' + esc(c.desc || "暂无说明") + '</div>' +
          '</div>' +
          '<div class="cmd-fields">' +
            '<label class="cmd-field"><span>别名</span><input class="input" data-alias="' + esc(c.command) +
              '" value="' + esc((c.aliases || []).join(", ")) + '" placeholder="逗号分隔"></label>' +
            '<label class="cmd-field"><span>权限</span><select class="select" data-perm="' + esc(c.command) + '">' +
              Object.keys(PERM_LABEL).map((k) =>
                '<option value="' + k + '"' + (c.permission === k ? " selected" : "") + '>' + PERM_LABEL[k] + '</option>'
              ).join("") +
            '</select></label>' +
          '</div>' +
          '<div class="cmd-actions">' +
            '<button class="btn mini ghost" data-save-cmd="' + esc(c.command) + '">保存</button>' +
            '<label class="switch" title="' + (c.enabled ? "停用" : "启用") + '">' +
              '<input type="checkbox" data-cmd-toggle="' + esc(c.command) + '"' + (c.enabled ? " checked" : "") + '>' +
              '<span class="slider"></span>' +
            '</label>' +
          '</div>' +
        '</div>';
    });
  }
  $("#command-list").innerHTML = html;
  $$("#command-list [data-cmd-toggle]").forEach((cb) => cb.addEventListener("change", () => {
    const cmd = cb.dataset.cmdToggle;
    const rule = { enabled: cb.checked };
    api("/api/commands/" + encodeURIComponent(cmd) + "/rule", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule }),
    }).then(() => { toast("指令 /" + cmd + (cb.checked ? " 已启用" : " 已停用"), "success"); loadCommands(); });
  }));
  $$("#command-list [data-save-cmd]").forEach((b) => b.addEventListener("click", () => {
    const cmd = b.dataset.saveCmd;
    const aliases = ($('#command-list [data-alias="' + cmd + '"]')?.value || "").split(/[,\s]+/).filter(Boolean);
    const permission = $('#command-list [data-perm="' + cmd + '"]')?.value || "member";
    api("/api/commands/" + encodeURIComponent(cmd) + "/rule", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rule: { aliases, permission } }),
    }).then(() => { toast("指令 /" + cmd + " 已保存", "success"); loadCommands(); });
  }));
}

/* ------------------------------------------------------------
   调试沙盒
   ------------------------------------------------------------ */
async function runSandbox() {
  const btn = $("#btn-sandbox-run");
  const text = ($("#sb-text")?.value || "").trim();
  if (!text) { toast("请输入消息内容", "warning"); return; }
  const payload = {
    text,
    message_type: $("#sb-type")?.value || "group",
    user_id: ($("#sb-target")?.value || "").trim() || "10001",
    group_id: ($("#sb-type")?.value === "group" ? ($("#sb-target")?.value || "").trim() || "10001" : ""),
    role: $("#sb-role")?.value || "member",
  };
  if (btn) { btn.disabled = true; btn.textContent = "运行中…"; }
  const box = $("#sandbox-result");
  box.innerHTML = '<div class="sb-empty">运行中…</div>';
  try {
    const r = await api("/api/sandbox/run", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    let html = '<div class="sb-summary">运行完成 · 捕获 <b>' + r.message_count + '</b> 条消息 · ' +
      (r.outbox || []).length + ' 次操作</div>';
    const outbox = r.outbox || [];
    if (!outbox.length) html += '<div class="sb-empty">插件未产生任何回复或 API 调用。</div>';
    outbox.forEach((o) => {
      if (o.type === "message") {
        html += '<div class="sb-out"><span class="sb-tag out">回复 · ' + esc(o.message_type) +
          '</span><span class="sb-target">→ ' + esc(o.target || "-") + '</span>' +
          '<div class="sb-content">' + esc(o.content) + '</div></div>';
      } else {
        html += '<div class="sb-out"><span class="sb-tag api">API · ' + esc(o.action) +
          '</span><pre class="sb-content">' + esc(JSON.stringify(o.params)) + '</pre></div>';
      }
    });
    if ((r.logs || []).length) {
      html += '<div class="sb-logs-title">运行日志</div>';
      r.logs.forEach((l) => {
        html += '<div class="sb-log ' + esc(l.level) + '"><span>' + esc(l.level) + '</span> ' + esc(l.msg) + '</div>';
      });
    }
    box.innerHTML = html;
  } catch (e) {
    box.innerHTML = '<div class="sb-empty" style="color:var(--red)">运行失败：' + esc(e.message) + '</div>';
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = "运行"; }
  }
}

// 把后端规范化后的 schema 字段渲染成对应控件
function renderConfigField(k, meta, val) {
  const type = meta.type || "string";
  const label = meta.label || k;
  const help = meta.help || meta.hint || "";
  const ph = meta.placeholder || "";
  const attrs = 'data-cfg="' + esc(k) + '" data-type="' + type + '"';

  let input = "";
  if (type === "boolean") {
    input = '<label class="switch"><input type="checkbox" ' + attrs +
            (val ? " checked" : "") + '><span class="slider"></span></label>';
  } else if (type === "secret") {
    input = '<div class="secret-wrap"><input class="input" type="password" ' + attrs +
            ' value="' + esc(val) + '" placeholder="' + esc(ph || "留空表示不修改") + '">' +
            '<button type="button" class="secret-toggle" aria-label="显示密码">👁</button></div>';
  } else if (type === "textarea") {
    input = '<textarea class="textarea" ' + attrs + ' rows="3" placeholder="' + esc(ph) + '">' +
            esc(val) + "</textarea>";
  } else if (type === "number") {
    const min = meta.min === undefined ? "" : ' min="' + esc(meta.min) + '"';
    const max = meta.max === undefined ? "" : ' max="' + esc(meta.max) + '"';
    const step = meta.step === undefined ? "" : ' step="' + esc(meta.step) + '"';
    input = '<input class="input" type="number" ' + attrs + min + max + step +
            ' value="' + esc(val) + '">';
  } else if (type === "slider") {
    const min = meta.min ?? 0, max = meta.max ?? 100, step = meta.step ?? 1;
    input = '<div class="range-wrap"><input type="range" ' + attrs +
            ' min="' + esc(min) + '" max="' + esc(max) + '" step="' + esc(step) +
            '" value="' + esc(val) + '"><output class="range-val">' + esc(val) + "</output></div>";
  } else if (type === "select") {
    let opts = meta.options || meta.choices || [];
    let html = "";
    if (Array.isArray(opts)) {
      opts.forEach((o) => {
        const value = (o && typeof o === "object") ? (o.value ?? o.label ?? "") : o;
        const text = (o && typeof o === "object") ? (o.label ?? o.value ?? "") : o;
        html += '<option value="' + esc(value) + '"' + (String(val) === String(value) ? " selected" : "") +
                ">" + esc(text) + "</option>";
      });
    } else if (opts && typeof opts === "object") {
      Object.keys(opts).forEach((value) => {
        html += '<option value="' + esc(value) + '"' + (String(val) === String(value) ? " selected" : "") +
                ">" + esc(opts[value]) + "</option>";
      });
    }
    input = '<select class="select" ' + attrs + ">" + html + "</select>";
  } else {
    input = '<input class="input" type="text" ' + attrs + ' value="' + esc(val) +
            '" placeholder="' + esc(ph || label) + '">';
  }

  const reqStar = meta.required ? ' <span class="req-star">*</span>' : "";
  return '<div class="config-field' + (meta.required ? " required" : "") + '"><label>' + esc(label) + reqStar + "</label>" + input +
         (help ? '<span class="hint">' + esc(help) + "</span>" : "") + "</div>";
}

async function openPluginConfig(name) {
  const data = await api("/api/plugins/" + encodeURIComponent(name) + "/config");
  const schema = data.schema || {};
  const config = data.config || {};
  const keys = Object.keys(schema);

  let body = '<div class="desc">修改配置后立即生效，无需重启服务。</div>';
  if (!keys.length) {
    body += '<div class="desc">该插件没有声明可配置项。</div>';
  }
  keys.forEach((k) => {
    const meta = schema[k] || {};
    const val = config[k] ?? meta.default ?? "";
    body += renderConfigField(k, meta, val);
  });
  body += '<div class="config-error" id="cfg-error"></div>';

  const footer =
    '<button class="btn ghost" id="cfg-reset">撤销更改</button>' +
    '<button class="btn" id="cfg-cancel">取消</button>' +
    '<button class="btn primary" id="cfg-save"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>保存配置</button>';

  openModal({
    title: "插件配置 · " + name,
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3H12a1.7 1.7 0 0 0-1.6 1V21a2 2 0 1 1-4 0v-.1A1.7 1.7 0 0 0 4.9 19.4a1.7 1.7 0 0 0-1.9.3H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1V12a1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.9-.3 2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H12a1.7 1.7 0 0 0 1.6-1V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3 2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V12a1.7 1.7 0 0 0 1.5 1h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    body, footer,
    beforeClose: () => {
      if (dirty && !confirm("有未保存的更改，确定放弃吗？")) return false;
      return true;
    },
  });

  // 记录原始值快照，用于「撤销更改」与脏数据检测
  const snapshot = {};
  $$(".modal [data-cfg]").forEach((el) => {
    const type = el.dataset.type || el.type;
    snapshot[el.dataset.cfg] = type === "boolean" ? el.checked : el.value;
  });
  let dirty = false;
  const markDirty = () => { dirty = true; };
  $$(".modal [data-cfg]").forEach((el) => {
    el.addEventListener("input", markDirty);
    el.addEventListener("change", markDirty);
  });

  // 滑块实时数值
  $$(".range-wrap").forEach((wrap) => {
    const input = wrap.querySelector('input[type="range"]');
    const out = wrap.querySelector(".range-val");
    if (input && out) input.addEventListener("input", () => { out.textContent = input.value; });
  });
  // 密码显示/隐藏
  $$(".secret-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = btn.parentElement.querySelector("input");
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.textContent = show ? "🙈" : "👁";
    });
  });

  // 撤销更改：恢复原始值
  $("#cfg-reset")?.addEventListener("click", () => {
    $$(".modal [data-cfg]").forEach((el) => {
      const k = el.dataset.cfg;
      const type = el.dataset.type || el.type;
      const v = snapshot[k];
      if (type === "boolean") el.checked = !!v;
      else { el.value = v ?? ""; if (type === "slider") { const o = el.parentElement.querySelector(".range-val"); if (o) o.textContent = el.value; } }
    });
    dirty = false;
    $("#cfg-error").textContent = "";
    toast("已撤销未保存的更改", "info");
  });

  // 取消按钮 / X / Esc / 遮罩关闭都会走 beforeClose 脏检查
  $("#cfg-cancel")?.addEventListener("click", closeModal);

  $("#cfg-save")?.addEventListener("click", async () => {
    const cfg = {};
    let missing = [];
    $$(".modal [data-cfg]").forEach((el) => {
      const k = el.dataset.cfg;
      const type = el.dataset.type || el.type;
      const field = el.closest(".config-field");
      if (type === "boolean") cfg[k] = el.checked;
      else if (type === "number" || type === "slider") cfg[k] = el.value === "" ? 0 : Number(el.value);
      else cfg[k] = el.value;
      if (field?.classList.contains("required") && String(cfg[k]).trim() === "") {
        missing.push((schema[k]?.label) || k);
        field.classList.add("field-error");
      } else {
        field?.classList.remove("field-error");
      }
    });
    if (missing.length) {
      $("#cfg-error").textContent = "请填写必填项：" + missing.join("、");
      return;
    }
    $("#cfg-error").textContent = "";
    try {
      await api("/api/plugins/" + encodeURIComponent(name) + "/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: cfg }),
      });
      dirty = false;
      closeModal();
      toast("配置已保存：" + name, "success");
      loadPlugins();
    } catch (e) {
      const errs = e.detail?.errors || [e.detail?.error || e.message];
      $("#cfg-error").textContent = "保存失败：" + errs.filter(Boolean).join("；");
    }
  });
}

$("#btn-refresh-plugins")?.addEventListener("click", loadPlugins);
$("#btn-refresh-commands")?.addEventListener("click", loadCommands);
$("#btn-sandbox-run")?.addEventListener("click", runSandbox);
$("#sb-text")?.addEventListener("keydown", (e) => { if (e.key === "Enter") runSandbox(); });
$("#btn-reload-plugins")?.addEventListener("click", reloadPlugins);
$("#btn-reload-quick")?.addEventListener("click", reloadPlugins);
$("#btn-install-plugin")?.addEventListener("click", openInstallPlugin);

/* ------------------------------------------------------------
   上传/安装插件：选文件或粘贴源码 → 解析预览（头注+风险+语法）→ 确认安装
   ------------------------------------------------------------ */
let _pendingInstall = null;  // {name, source, preview}
let _pendingZip = null;      // {name, file, preview}
let _installMode = "text";   // text | zip

function openInstallPlugin() {
  _pendingInstall = null;
  _pendingZip = null;
  _installMode = "text";
  openModal({
    title: "上传插件",
    wide: true,
    body:
      '<div class="install-tabs">' +
        '<button class="itab active" data-itab="file">选择文件</button>' +
        '<button class="itab" data-itab="text">粘贴源码</button>' +
      '</div>' +
      '<div class="install-pane" data-pane="file">' +
        '<div class="dropzone" id="plugin-dropzone">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>' +
          '<div>点击选择或拖拽 <b>.py</b> 或 <b>.zip</b> 插件包到此处</div>' +
          '<div class="dz-sub">ZIP 包可含多文件与 requirements.txt，入口为 &lt;name&gt;/__init__.py</div>' +
          '<input type="file" id="plugin-file" accept=".py,.zip,text/x-python" hidden>' +
        '</div>' +
      '</div>' +
      '<div class="install-pane" data-pane="text" style="display:none">' +
        '<div class="install-row"><label>插件名</label><input class="input" id="install-name" placeholder="例如 hello（字母开头，字母数字下划线）"></div>' +
        '<textarea class="textarea mono" id="install-source" rows="12" placeholder="粘贴完整 Python 插件源码，需包含 Plugin 类与支持头注（可选）"></textarea>' +
      '</div>' +
      '<div class="install-hint">头注示例：<code># [icon: star]</code> <code># [category: 开发工具]</code> <code># [description: 说明]</code> —— 系统会解析并展示在卡片上。配置参数请在插件类里用 <code>config_schema</code> 声明。</div>' +
      '<div id="install-preview" class="install-preview"></div>',
    footer:
      '<button class="btn" id="install-cancel">取消</button>' +
      '<button class="btn primary" id="install-parse">解析预览</button>' +
      '<button class="btn primary" id="install-confirm" style="display:none">确认安装</button>',
  });

  // tab 切换
  $$(".install-tabs .itab").forEach((tab) => tab.addEventListener("click", () => {
    $$(".install-tabs .itab").forEach((t) => t.classList.toggle("active", t === tab));
    $$(".install-pane").forEach((pane) => pane.style.display = pane.dataset.pane === tab.dataset.itab ? "" : "none");
    if (tab.dataset.itab === "text") { _installMode = "text"; _pendingZip = null; }
  }));

  // 文件选择与拖拽
  const fileInput = $("#plugin-file");
  const dropzone = $("#plugin-dropzone");
  dropzone?.addEventListener("click", () => fileInput?.click());
  dropzone?.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("drag"); });
  dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("drag"));
  dropzone?.addEventListener("drop", (e) => {
    e.preventDefault(); dropzone.classList.remove("drag");
    if (e.dataTransfer.files?.[0]) readPluginFile(e.dataTransfer.files[0]);
  });
  fileInput?.addEventListener("change", (e) => { if (e.target.files?.[0]) readPluginFile(e.target.files[0]); });

  $("#install-cancel")?.addEventListener("click", closeModal);
  $("#install-parse")?.addEventListener("click", doParseInstall);
  $("#install-confirm")?.addEventListener("click", doConfirmInstall);
}

function readPluginFile(file) {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".zip")) {
    // ZIP 包：保存 File 对象，走多文件预览/安装流程
    const name = file.name.replace(/\.zip$/i, "");
    _pendingZip = { name: name, file: file, preview: null };
    _installMode = "zip";
    $("#install-name").value = name;
    $("#install-preview").innerHTML =
      '<div class="install-file-ok">已选择 ZIP 包 ' + esc(file.name) + '（' + file.size + ' 字节），点击「解析预览」检查结构与安全性</div>';
    $("#install-confirm").style.display = "none";
    return;
  }
  if (!lower.endsWith(".py")) { toast("请选择 .py 或 .zip 插件文件", "warning"); return; }
  _installMode = "text";
  _pendingZip = null;
  const reader = new FileReader();
  reader.onload = () => {
    const name = file.name.replace(/\.py$/i, "");
    const src = String(reader.result || "");
    $("#install-name").value = name;
    $("#install-source").value = src;
    // 自动切到 text 视图展示已读取内容，便于确认
    $$(".install-tabs .itab").forEach((t) => t.classList.toggle("active", t.dataset.itab === "text"));
    $$(".install-pane").forEach((p) => p.style.display = p.dataset.pane === "text" ? "" : "none");
    $("#install-preview").innerHTML = '<div class="install-file-ok">已读取 ' + esc(file.name) + '（' + src.length + ' 字符），点击「解析预览」继续</div>';
  };
  reader.readAsText(file, "utf-8");
}

async function doParseInstall() {
  const box = $("#install-preview");
  if (_installMode === "zip") {
    if (!_pendingZip) { toast("请先选择 ZIP 插件包", "warning"); return; }
    box.innerHTML = '<div class="install-parsing">解析 ZIP 包中…</div>';
    try {
      const fd = new FormData();
      fd.append("file", _pendingZip.file);
      const r = await api("/api/plugins/preview-zip", { method: "POST", body: fd });
      _pendingZip.preview = r;
      box.innerHTML = renderZipPreview(r);
      $("#install-confirm").style.display = r.ok ? "" : "none";
      $("#install-parse").textContent = "重新解析";
    } catch (e) {
      box.innerHTML = '<div class="install-err">解析失败：' + esc(e.message || e.detail) + '</div>';
      $("#install-confirm").style.display = "none";
    }
    return;
  }
  const name = ($("#install-name")?.value || "").trim();
  const source = $("#install-source")?.value || "";
  if (!name || !source) { toast("请填写插件名并提供源码", "warning"); return; }
  box.innerHTML = '<div class="install-parsing">解析中…</div>';
  try {
    const r = await api("/api/plugins/preview", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, source }),
    });
    _pendingInstall = { name, source, preview: r };
    box.innerHTML = renderInstallPreview(r);
    $("#install-confirm").style.display = r.installable ? "" : "none";
    $("#install-parse").textContent = "重新解析";
  } catch (e) {
    box.innerHTML = '<div class="install-err">解析失败：' + esc(e.message) + '</div>';
    $("#install-confirm").style.display = "none";
  }
}

function renderZipPreview(r) {
  const scan = r.scan || {};
  const levelLabel = { high: "高风险", medium: "中风险", low: "低风险", info: "提示", none: "未发现风险" };
  const levelCls = { high: "high", medium: "medium", low: "low", none: "ok" };
  let html = '<div class="ipv">';
  html += '<div class="ipv-row"><span class="ipv-k">入口</span><span class="ipv-v"><code>' + esc(r.entry || "—") + '</code></span></div>';
  html += '<div class="ipv-row"><span class="ipv-k">文件数</span><span class="ipv-v">' + (r.files || []).length + ' 个：' + esc((r.files || []).join(", ")) + '</span></div>';
  const m = r.meta || {};
  if (m.name || m.version || m.description || m.category) {
    html += '<div class="ipv-meta">';
    if (m.name) html += '<span class="ipv-chip">名称 ' + esc(m.name) + '</span>';
    if (m.version) html += '<span class="ipv-chip">版本 ' + esc(m.version) + '</span>';
    if (m.category) html += '<span class="ipv-chip">分类 ' + esc(m.category) + '</span>';
    if (m.description) html += '<div class="ipv-desc">' + esc(m.description) + '</div>';
    html += '</div>';
  }
  if ((r.dependencies || []).length) {
    html += '<div class="ipv-row"><span class="ipv-k">依赖</span><span class="ipv-v">' + esc(r.dependencies.join("、")) + '</span></div>';
  }
  if (r.compatibility) {
    const c = r.compatibility;
    html += '<div class="ipv-row"><span class="ipv-k">兼容</span><span class="ipv-v">' +
      (c.compatible ? '<span class="ipv-ok">兼容 ' + esc(c.current) + '</span>' : '<span class="ipv-bad">' + esc(c.reason) + '</span>') + '</span></div>';
  }
  if (r.capabilities) {
    const cap = r.capabilities;
    html += '<div class="ipv-row"><span class="ipv-k">能力</span><span class="ipv-v">' +
      ((cap.detected || []).length ? esc(cap.detected.join("、")) : '<span style="opacity:.6">未检测到特殊能力</span>') +
      (cap.ok ? ' <span class="ipv-ok">声明一致</span>' : ' <span class="ipv-bad">未声明：' + esc((cap.undeclared || []).join("、")) + '</span>') + '</span></div>';
  }
  html += '<div class="ipv-risk ' + (levelCls[scan.risk_level] || "ok") + '">安全扫描：<b>' + (levelLabel[scan.risk_level] || scan.risk_level) + '</b></div>';
  if ((scan.risks || []).length) {
    html += '<ul class="ipv-risks">';
    scan.risks.forEach((x) => {
      html += '<li class="' + (x.level || "info") + '"><span class="ipv-lv">' + esc(x.level) + '</span>' + (x.line ? '第 ' + x.line + ' 行 · ' : '') + esc(x.detail) + '</li>';
    });
    html += '</ul>';
  }
  if ((r.requirements || []).length) {
    html += '<div class="ipv-row"><span class="ipv-k">依赖库</span><span class="ipv-v"><code>' + esc(r.requirements.join(" · ")) + '</code><br><small class="hint">仅提示，不会自动联网安装；请在服务端自行安装后再启用插件。</small></span></div>';
  }
  if (scan.risk_level === "high") {
    html += '<div class="ipv-warn">检测到高风险调用。确认安装即表示你信任该插件来源。</div>';
  }
  if (!r.ok) html += '<div class="ipv-bad">存在阻断项，修正后可安装。</div>';
  html += '</div>';
  return html;
}

function renderInstallPreview(r) {
  const scan = r.scan || {};
  const levelLabel = { high: "高风险", medium: "中风险", low: "低风险", info: "提示", none: "未发现风险" };
  const levelCls = { high: "high", medium: "medium", low: "low", none: "ok" };
  let html = '<div class="ipv">';
  // 基础信息
  html += '<div class="ipv-row"><span class="ipv-k">文件名</span><span class="ipv-v">' + esc(r.name) + '.py ' +
    (r.filename_ok ? '<span class="ipv-ok">合法</span>' : '<span class="ipv-bad">' + esc(r.filename_error) + '</span>') + '</span></div>';
  html += '<div class="ipv-row"><span class="ipv-k">语法</span><span class="ipv-v">' +
    (scan.syntax === "ok" ? '<span class="ipv-ok">通过</span>' : '<span class="ipv-bad">' + esc(scan.syntax_error) + '</span>') + '</span></div>';
  const m = r.meta || {};
  if (m.name || m.version || m.description || m.category || m.icon) {
    html += '<div class="ipv-meta">';
    if (m.name) html += '<span class="ipv-chip">名称 ' + esc(m.name) + '</span>';
    if (m.version) html += '<span class="ipv-chip">版本 ' + esc(m.version) + '</span>';
    if (m.category) html += '<span class="ipv-chip">分类 ' + esc(m.category) + '</span>';
    if (m.icon) html += '<span class="ipv-chip">图标 ' + esc(m.icon) + '</span>';
    if (m.author) html += '<span class="ipv-chip">作者 ' + esc(m.author) + '</span>';
    if (m.min_version) html += '<span class="ipv-chip">最低版本 ' + esc(m.min_version) + '</span>';
    if (m.description) html += '<div class="ipv-desc">' + esc(m.description) + '</div>';
    html += '</div>';
  }
  // 版本兼容
  if (r.compatibility) {
    const c = r.compatibility;
    html += '<div class="ipv-row"><span class="ipv-k">兼容</span><span class="ipv-v">' +
      (c.compatible ? '<span class="ipv-ok">兼容当前版本 ' + esc(c.current) + '</span>'
                    : '<span class="ipv-bad">' + esc(c.reason) + '</span>') + '</span></div>';
  }
  // 能力声明比对
  if (r.capabilities) {
    const cap = r.capabilities;
    html += '<div class="ipv-row"><span class="ipv-k">能力</span><span class="ipv-v">' +
      ((cap.detected || []).length ? esc((cap.detected || []).join("、")) : '<span style="opacity:.6">未检测到特殊能力</span>') +
      (cap.ok ? ' <span class="ipv-ok">声明一致</span>' : ' <span class="ipv-bad">未声明：' + esc((cap.undeclared || []).join("、")) + '</span>') +
      '</span></div>';
  }
  // 风险
  html += '<div class="ipv-risk ' + (levelCls[scan.risk_level] || "ok") + '">安全扫描：<b>' + (levelLabel[scan.risk_level] || scan.risk_level) + '</b></div>';
  if ((scan.risks || []).length) {
    html += '<ul class="ipv-risks">';
    scan.risks.forEach((x) => {
      html += '<li class="' + (x.level || "info") + '"><span class="ipv-lv">' + esc(x.level) + '</span>' +
        (x.line ? '第 ' + x.line + ' 行 · ' : '') + esc(x.detail) + '</li>';
    });
    html += '</ul>';
  }
  if (!r.installable) {
    html += '<div class="ipv-bad">存在阻断项，修正后可安装。</div>';
  } else if (scan.risk_level === "high") {
    html += '<div class="ipv-warn">检测到高风险调用。确认安装即表示你信任该插件来源；它运行在机器人进程内，拥有与机器人相同的权限。</div>';
  }
  html += '</div>';
  return html;
}

async function doConfirmInstall() {
  const btn = $("#install-confirm");
  btn.disabled = true;
  btn.textContent = "安装中…";
  try {
    if (_installMode === "zip") {
      if (!_pendingZip) throw new Error("没有待安装的 ZIP 包");
      const preview = _pendingZip.preview || {};
      const compat = preview.compatibility || {};
      const needsConfirm = (preview.scan || {}).risk_level === "high" || !compat.compatible;
      const fd = new FormData();
      fd.append("file", _pendingZip.file);
      fd.append("name", _pendingZip.name);
      fd.append("confirm", needsConfirm ? "true" : "false");
      fd.append("ignore_compat", compat.compatible === false ? "true" : "false");
      const r = await api("/api/plugins/install-zip", { method: "POST", body: fd });
      toast("插件包已安装：" + r.name + (r.requirements?.length ? "（请检查依赖库提示）" : ""), "success");
      closeModal(); loadPlugins(); loadStatus();
      return;
    }
    if (!_pendingInstall) throw new Error("没有待安装的插件");
    const { name, source, preview } = _pendingInstall;
    const compat = preview.compatibility || {};
    const needsConfirm = preview.scan.risk_level === "high" || !compat.compatible;
    const path = needsConfirm ? "/api/plugins/install-confirmed" : "/api/plugins/install-text";
    const r = await api(path, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, source, ignore_compat: !compat.compatible }),
    });
    toast("插件已安装：" + r.name, "success");
    closeModal();
    loadPlugins();
    loadStatus();
  } catch (e) {
    btn.disabled = false;
    btn.textContent = "确认安装";
  }
}

$("#plugin-search")?.addEventListener("input", (e) => {
  _pluginFilter.q = e.target.value || "";
  renderPluginCards();
});
$$("#plugin-status-chips .fchip").forEach((b) => b.addEventListener("click", () => {
  _pluginFilter.status = b.dataset.status;
  $$("#plugin-status-chips .fchip").forEach((x) => x.classList.toggle("active", x === b));
  renderPluginCards();
}));

/* ------------------------------------------------------------
   定时任务
   ------------------------------------------------------------ */
const TEMPLATES = {
  daily: { plugin: "echo", payload: { text: "每日提醒：该处理待办啦！", target: "你的QQ号" } },
};

$("#task-template")?.addEventListener("change", (e) => {
  const t = TEMPLATES[e.target.value];
  if (!t) return;
  $("#task-plugin").value = t.plugin;
  $("#task-payload").value = JSON.stringify(t.payload, null, 2);
  toast("已填入模板，请按实际情况修改", "info");
});

// 调度器参数：从系统设置接口取「定时任务」分组，渲染到定时任务页顶部（后端仍从这里读）。
async function loadSchedParams() {
  const grid = $("#sched-params-grid");
  if (!grid) return;
  try {
    const data = await api("/api/settings");
    const group = (data.groups || []).find((g) => g.group === "定时任务");
    grid.innerHTML = group
      ? group.items.map(renderSettingField).join("")
      : '<p class="hint">暂无调度参数。</p>';
  } catch (e) {
    grid.innerHTML = '<p class="hint">加载失败：' + esc(e.message || e) + '</p>';
  }
}

$("#btn-sched-save")?.addEventListener("click", () =>
  saveSettingsGrid("#sched-params-grid", $("#btn-sched-save"), loadSchedParams));

async function loadTasks() {
  const list = await api("/api/tasks");
  let html =
    '<div class="task-row head"><span>任务名称</span><span>上次运行</span><span>状态</span><span>操作</span></div>';
  list.forEach((t) => {
    let payloadObj = t.payload;
    if (typeof payloadObj === "string") {
      try { payloadObj = JSON.parse(payloadObj); } catch (e) { payloadObj = {}; }
    }
    const payloadStr = JSON.stringify(payloadObj || {});
    html +=
      '<div class="task-row">' +
        '<div class="cell">' +
          '<div class="task-title">' + esc(t.name) + "</div>" +
          '<div class="task-meta">' +
            '<span class="cron-chip">' + esc(t.cron) + "</span>" +
            '<span>插件：' + esc(t.plugin || "-") + "</span>" +
            (t.tz ? '<span class="tag blue" style="font-size:10px">时区 ' + esc(t.tz) + "</span>" : "") +
            (t.owner ? '<span style="font-size:10.5px">归属 ' + esc(t.owner) + "</span>" : "") +
            (t.target ? '<span style="font-size:10.5px">投递 ' + esc(t.target) + "</span>" : "") +
          "</div>" +
        "</div>" +
        '<div class="cell muted mono" style="font-size:11.5px">' +
          (t.last_run ? esc(fmtTs(t.last_run)) : "从未运行") +
        "</div>" +
        '<div class="cell"><label class="switch">' +
          '<input type="checkbox" data-task-toggle="' + t.id + '"' + (t.enabled ? " checked" : "") + ">" +
          '<span class="slider"></span></label></div>' +
        '<div class="cell">' +
          '<div class="task-actions">' +
            '<button class="btn mini primary" data-run="' + t.id + '">运行</button>' +
            '<button class="btn mini" data-edit="' + t.id + '">编辑</button>' +
            '<button class="btn mini danger" data-del="' + t.id + '">删除</button>' +
          "</div>" +
          '<div class="payload-preview" title="' + esc(payloadStr) + '">' + esc(payloadStr) + "</div>" +
        "</div>" +
      "</div>";
  });
  $("#task-list").innerHTML = html || emptyHtml("暂无定时任务");
  $("#nav-task-count").textContent = list.length;

  $$("[data-task-toggle]").forEach((el) => el.addEventListener("change", () => toggleTask(Number(el.dataset.taskToggle), el.checked)));
  $$("[data-run]").forEach((el) => el.addEventListener("click", () => runTask(Number(el.dataset.run))));
  $$("[data-edit]").forEach((el) => el.addEventListener("click", () => editTask(Number(el.dataset.edit))));
  $$("[data-del]").forEach((el) => el.addEventListener("click", () => delTask(Number(el.dataset.del))));
}

async function addTask() {
  const name = $("#task-name").value.trim() || "未命名任务";
  const cron = $("#task-cron").value.trim() || "0 8 * * *";
  const plugin = $("#task-plugin").value.trim();
  let payload;
  try { payload = JSON.parse($("#task-payload").value || "{}"); }
  catch (e) { toast("payload 不是合法的 JSON", "error"); return; }
  const owner = $("#task-owner")?.value.trim() || "";
  const target = $("#task-target")?.value.trim() || "";
  const tz = $("#task-tz")?.value.trim() || "";
  await api("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, cron, plugin, payload, enabled: true, owner, target, tz }),
  });
  $("#task-name").value = "";
  $("#task-payload").value = "";
  toast("任务已添加：" + name, "success");
  loadTasks();
}

async function editTask(id) {
  const list = await api("/api/tasks");
  const t = list.find((x) => x.id === id);
  if (!t) return;
  let payload = t.payload;
  if (typeof payload === "string") {
    try { payload = JSON.parse(payload); } catch (e) { payload = {}; }
  }
  const body =
    '<div class="field"><label>任务名称</label><input class="input" id="et-name" value="' + esc(t.name) + '"></div>' +
    '<div class="field"><label>cron 表达式（分 时 日 月 周）</label><input class="input mono" id="et-cron" value="' + esc(t.cron) + '"></div>' +
    '<div class="field"><label>目标插件</label><input class="input" id="et-plugin" value="' + esc(t.plugin || "") + '"></div>' +
    '<div class="form-row" style="padding:0;border:none;margin:0">' +
      '<div class="field"><label>归属 owner</label><input class="input" id="et-owner" value="' + esc(t.owner || "") + '"></div>' +
      '<div class="field"><label>投递地 target</label><input class="input" id="et-target" value="' + esc(t.target || "") + '"></div>' +
      '<div class="field"><label>时区 tz（留空用全局）</label><input class="input" id="et-tz" value="' + esc(t.tz || "") + '" placeholder="Asia/Shanghai"></div>' +
    "</div>" +
    '<div class="field"><label>payload（JSON）</label><textarea class="textarea mono" id="et-payload" style="min-height:140px">' + esc(JSON.stringify(payload || {}, null, 2)) + "</textarea></div>" +
    '<div class="config-error" id="et-error"></div>';
  const footer =
    '<button class="btn ghost" id="et-cancel">取消</button>' +
    '<button class="btn primary" id="et-save">保存修改</button>';
  openModal({ title: "编辑任务 #" + id, body, footer, wide: true });

  $("#et-cancel").addEventListener("click", closeModal);
  $("#et-save").addEventListener("click", async () => {
    let parsed;
    try { parsed = JSON.parse($("#et-payload").value || "{}"); }
    catch (e) { $("#et-error").textContent = "payload 不是合法的 JSON"; return; }
    await api("/api/tasks/" + id, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: $("#et-name").value.trim() || t.name,
        cron: $("#et-cron").value.trim() || t.cron,
        plugin: $("#et-plugin").value.trim(),
        payload: parsed,
        owner: $("#et-owner")?.value.trim() || "",
        target: $("#et-target")?.value.trim() || "",
        tz: $("#et-tz")?.value.trim() || "",
      }),
    });
    closeModal();
    toast("任务已更新", "success");
    loadTasks();
  });
}

async function toggleTask(id, enabled) {
  await api("/api/tasks/" + id + "/toggle", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  toast("任务已" + (enabled ? "启用" : "停用"), "success");
}

async function runTask(id) {
  const r = await api("/api/tasks/" + id + "/run", { method: "POST" });
  const ok = r.success !== false;
  toast(r.msg || r.result || (ok ? "任务已触发" : "任务触发失败"), ok ? "success" : "warning");
  setTimeout(loadTasks, 800);
}

async function delTask(id) {
  if (!confirm("确认删除该任务？此操作不可撤销。")) return;
  await api("/api/tasks/" + id, { method: "DELETE" });
  toast("任务已删除", "success");
  loadTasks();
}

$("#btn-add-task")?.addEventListener("click", addTask);

/* ------------------------------------------------------------
   事件日志
   ------------------------------------------------------------ */
async function loadEvents() {
  const level = encodeURIComponent($("#event-level")?.value || "");
  const list = await api("/api/events?limit=200&level=" + level);
  let html = "";
  list.forEach((e) => {
    const lv = e.level || "info";
    const tagCls = lv === "error" ? "red" : lv === "warn" ? "amber" : lv === "audit" ? "purple" : "green";
    html +=
      '<div class="log-row">' +
        '<span class="log-ts">' + esc(fmtTs(e.ts)) + "</span>" +
        '<span class="tag ' + tagCls + '">' + esc(lv.toUpperCase()) + "</span>" +
        '<span class="log-msg">' + esc(e.message ?? e.msg ?? "") + "</span>" +
      "</div>";
  });
  $("#event-list").innerHTML = html || emptyHtml("暂无事件记录");
}
$("#btn-refresh-events")?.addEventListener("click", loadEvents);
$("#event-level")?.addEventListener("change", loadEvents);

/* ------------------------------------------------------------
   发送消息
   ------------------------------------------------------------ */
function updateCount() {
  const n = ($("#send-text")?.value || "").length;
  $("#send-count").textContent = n + " 字";
}
$("#send-text")?.addEventListener("input", updateCount);
updateCount();

$$("#quick-phrases button").forEach((b) => {
  b.addEventListener("click", () => {
    const box = $("#send-text");
    box.value = (box.value ? box.value + "\n" : "") + b.dataset.text;
    updateCount();
    box.focus();
  });
});

async function sendMsg() {
  const type = $("#send-type").value;
  const target = $("#send-target").value.trim();
  const text = $("#send-text").value;
  const result = $("#send-result");
  result.className = "send-result";
  if (!/^\d+$/.test(target)) { result.textContent = "目标必须是纯数字号码"; result.classList.add("err"); return; }
  if (!text.trim()) { result.textContent = "消息内容不能为空"; result.classList.add("err"); return; }

  const path = type === "private" ? "/api/send/private" : "/api/send/group";
  const key = type === "private" ? "user_id" : "group_id";
  try {
    const r = await api(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: Number(target), text }),
    });
    const ok = r.status === "ok";
    result.textContent = ok ? "发送成功" : ("发送失败：" + (r.msg || r.retcode || "未知错误"));
    result.classList.add(ok ? "ok" : "err");
    if (ok) { $("#send-text").value = ""; updateCount(); }
    toast(ok ? "消息已发送" : "发送失败", ok ? "success" : "error");
  } catch (e) {
    result.textContent = "发送失败：" + e.message;
    result.classList.add("err");
  }
}
$("#btn-send")?.addEventListener("click", sendMsg);
$("#send-text")?.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") sendMsg();
});

/* ------------------------------------------------------------
   Webhook 管理
   ------------------------------------------------------------ */
async function loadWebhooks() {
  const list = await api("/api/webhooks");
  const nav = $("#nav-webhook-count");
  if (nav) nav.textContent = list.length;
  let html = "";
  list.forEach((w) => {
    const hooked = location.origin + "/hook/" + encodeURIComponent(w.token);
    html +=
      '<div class="pitem' + (w.enabled ? "" : " disabled") + '">' +
        '<div class="picon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81a3 3 0 1 0-3-3"/></svg></div>' +
        '<div class="pinfo">' +
          '<div class="pname">' + esc(w.name) +
            (w.enabled ? '<span class="tag green">启用</span>' : '<span class="tag">停用</span>') +
          "</div>" +
          '<div class="pdesc">目标：' + esc(w.target_type) + " " + esc(w.target_id) +
            (w.secret ? " · HMAC 已启用" : "") + "</div>" +
          '<div class="pdesc mono" style="font-size:11px;word-break:break-all;color:var(--muted)">' + esc(hooked) + "</div>" +
          (w.template ? '<div class="pdesc" style="font-size:11px">模板：' + esc(w.template.slice(0, 60)) + (w.template.length > 60 ? "…" : "") + "</div>" : "") +
        "</div>" +
        '<div class="pactions">' +
          '<button class="btn mini ghost" data-wh-copy="' + esc(w.name) + '" title="复制 URL">复制链接</button>' +
          '<button class="btn mini ghost" data-wh-edit="' + esc(w.name) + '">编辑</button>' +
          '<button class="btn mini ghost" data-wh-toggle="' + esc(w.name) + '">' + (w.enabled ? "停用" : "启用") + "</button>" +
          '<button class="btn mini danger" data-wh-del="' + esc(w.name) + '">删除</button>' +
        "</div>" +
      "</div>";
  });
  $("#wh-list").innerHTML = html || emptyHtml("暂无 Webhook，点右上角「新建」添加");
  bindWhActions(list);
}

function bindWhActions(list) {
  const find = (n) => list.find((w) => w.name === n);
  $$("[data-wh-copy]").forEach((b) => b.onclick = () => {
    const w = find(b.dataset.whCopy);
    const url = location.origin + "/hook/" + encodeURIComponent(w.token);
    copyText(url);
  });
  $$("[data-wh-edit]").forEach((b) => b.onclick = () => openWebhookModal(find(b.dataset.whEdit)));
  $$("[data-wh-toggle]").forEach(async (b) => {
    const w = find(b.dataset.whToggle);
    try {
      await api("/api/webhooks/" + encodeURIComponent(w.name), {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !w.enabled }),
      });
      toast(w.enabled ? "已停用" : "已启用", "success");
      loadWebhooks();
    } catch (e) {}
  });
  $$("[data-wh-del]").forEach(async (b) => {
    const w = find(b.dataset.whDel);
    if (!confirm("确定删除 Webhook「" + w.name + "」？")) return;
    try {
      await api("/api/webhooks/" + encodeURIComponent(w.name), { method: "DELETE" });
      toast("已删除", "success");
      loadWebhooks();
    } catch (e) {}
  });
}

function copyText(text) {
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).then(() => toast("链接已复制", "success"))
      .catch(() => toast("复制失败，请手动复制", "warning"));
  } else {
    toast("当前环境不支持自动复制", "warning");
  }
}

function openWebhookModal(existing) {
  const w = existing || {};
  const isEdit = !!existing;
  const body =
    '<div class="config-field"><label>名称</label><input class="input" id="wh-name" value="' + esc(w.name || "") + '"' + (isEdit ? " disabled" : "") + ' placeholder="例如：监控告警"></div>' +
    '<div class="config-field"><label>目标类型</label><select class="select" id="wh-type">' +
      '<option value="group"' + (w.target_type === "group" ? " selected" : "") + '>群聊</option>' +
      '<option value="private"' + (w.target_type === "private" ? " selected" : "") + '>私聊</option>' +
    "</select></div>" +
    '<div class="config-field"><label>目标号码</label><input class="input" id="wh-target" value="' + esc(w.target_id || "") + '" placeholder="群号或 QQ 号"></div>' +
    '<div class="config-field"><label>消息模板</label><textarea class="textarea mono" id="wh-template" style="min-height:90px" placeholder="【告警】{title}&#10;级别：{level}&#10;详情：{detail}">' + esc(w.template || "") + "</textarea>" +
      '<span class="hint">用 {key} 或 {a.b} 引用 JSON 字段，缺失留空；留空则发送原始 JSON。</span></div>' +
    '<div class="config-field"><label>HMAC 签名密钥<span class="hint" style="display:inline">（可选，留空不校验）</span></label><input class="input" id="wh-secret" type="password" value="' + esc(w.secret || "") + '" placeholder="与发送方共享的密钥"></div>' +
    (isEdit ? '<div class="config-field"><label>访问 token</label><input class="input mono" value="' + esc(w.token || "") + '" disabled><span class="hint">token 不随编辑改动；如需更换请删除重建。</span></div>' : "") +
    '<div class="config-error" id="wh-error"></div>';
  const footer =
    '<button class="btn ghost" id="wh-cancel">取消</button>' +
    '<button class="btn primary" id="wh-save">' + (isEdit ? "保存" : "创建") + "</button>";
  openModal({ title: isEdit ? "编辑 Webhook" : "新建 Webhook", body, footer, wide: true });

  $("#wh-cancel").addEventListener("click", closeModal);
  $("#wh-save").addEventListener("click", async () => {
    const err = $("#wh-error");
    err.textContent = "";
    const name = $("#wh-name").value.trim();
    const target = $("#wh-target").value.trim();
    if (!isEdit && !name) { err.textContent = "请填写名称"; return; }
    if (!target) { err.textContent = "请填写目标号码"; return; }
    const data = {
      target_type: $("#wh-type").value, target_id: target,
      template: $("#wh-template").value, secret: $("#wh-secret").value,
    };
    try {
      if (isEdit) {
        await api("/api/webhooks/" + encodeURIComponent(w.name), {
          method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
        });
        toast("已保存", "success");
      } else {
        const r = await api("/api/webhooks", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...data, name }),
        });
        toast("已创建，token：" + r.token, "success");
      }
      closeModal();
      loadWebhooks();
    } catch (e) {}
  });
}

$("#btn-add-wh")?.addEventListener("click", () => openWebhookModal(null));
$("#btn-refresh-wh")?.addEventListener("click", loadWebhooks);

/* ------------------------------------------------------------
   面板对接（青龙 / 呆呆）
   ------------------------------------------------------------ */
let _panelsCache = [];
const PANEL_TYPE_LABEL = { qinglong: "青龙面板", daidai: "呆呆面板" };

async function loadPanels() {
  try {
    const r = await api("/api/panels");
    _panelsCache = r.panels || [];
  } catch (e) { return; }
  const nav = $("#nav-panel-count");
  if (nav) nav.textContent = _panelsCache.length;
  const list = $("#panel-list");
  if (!list) return;
  let html = "";
  _panelsCache.forEach((p) => {
    const label = PANEL_TYPE_LABEL[p.type] || p.type;
    html +=
      '<div class="pitem' + (p.enabled ? "" : " disabled") + '">' +
        '<div class="picon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="9" y1="9" x2="9" y2="21"/></svg></div>' +
        '<div class="pinfo">' +
          '<div class="pname">' + esc(p.name) +
            (p.is_default ? '<span class="tag amber" title="默认面板">★默认</span>' : "") +
            '<span class="tag ' + (p.type === "qinglong" ? "blue" : "green") + '">' + esc(label) + "</span>" +
            (p.enabled ? "" : '<span class="tag">停用</span>') +
            (p.test_mode ? '<span class="tag amber" title="测试模式：操作不真发">测试模式</span>' : "") +
          "</div>" +
          '<div class="pdesc mono" style="font-size:11px;color:var(--muted);word-break:break-all">' + esc(p.base_url) + "</div>" +
          '<div class="pdesc" style="font-size:11px">' + (p.has_credentials ? "凭据已配置" : '<span style="color:var(--red)">凭据缺失</span>') +
            " · " + (p.concurrency === "serial" ? "串行" : "并行") +
            " · 权重" + (p.weight != null ? p.weight : 1) + " · 容量" + (p.capacity ? p.capacity : "不限") +
            (p.report_hook ? ' · <span style="color:var(--accent)">回推已启用</span>' : "") +
          "</div>" +
        "</div>" +
        '<div class="pactions">' +
          '<button class="btn mini ghost" data-panel-test="' + esc(p.name) + '">测试连接</button>' +
          '<button class="btn mini ghost" data-panel-open="' + esc(p.name) + '">管理</button>' +
          '<button class="btn mini ghost" data-panel-report="' + esc(p.name) + '">回推</button>' +
          (p.is_default ? "" : '<button class="btn mini ghost" data-panel-default="' + esc(p.name) + '">设默认</button>') +
          '<button class="btn mini ghost" data-panel-edit="' + esc(p.name) + '">编辑</button>' +
          '<button class="btn mini danger" data-panel-del="' + esc(p.name) + '">删除</button>' +
        "</div>" +
      "</div>";
  });
  list.innerHTML = html || emptyHtml("暂无面板连接，点右上角「添加连接」配置青龙或呆呆面板");
  bindPanelActions();
}

function bindPanelActions() {
  const find = (n) => _panelsCache.find((p) => p.name === n);
  $$("[data-panel-test]").forEach((b) => b.onclick = async () => {
    const p = find(b.dataset.panelTest);
    b.disabled = true; b.textContent = "测试中…";
    try {
      const r = await api("/api/panels/" + encodeURIComponent(p.name) + "/test", { method: "POST" });
      if (r.ok) toast("连接成功 · " + (PANEL_TYPE_LABEL[r.type] || r.type) + " · " + r.task_count + " 个任务", "success");
      else toast("连接失败：" + (r.error || "未知错误"), "error");
    } catch (e) {}
    b.disabled = false; b.textContent = "测试连接";
  });
  $$("[data-panel-open]").forEach((b) => b.onclick = () => openPanelDetail(find(b.dataset.panelOpen)));
  $$("[data-panel-report]").forEach((b) => b.onclick = () => openReportModal(find(b.dataset.panelReport)));
  $$("[data-panel-default]").forEach((b) => b.onclick = async () => {
    try {
      await api("/api/panels/default", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: b.dataset.panelDefault }) });
      toast("已设为默认面板", "success");
      loadPanels();
    } catch (e) {}
  });
  $$("[data-panel-edit]").forEach((b) => b.onclick = () => openPanelModal(find(b.dataset.panelEdit)));
  $$("[data-panel-del]").forEach(async (b) => {
    const p = find(b.dataset.panelDel);
    if (!confirm("确定删除面板连接「" + p.name + "」？\n任务与数据仍在对方面板上，此处仅删除连接配置。")) return;
    try {
      await api("/api/panels/" + encodeURIComponent(p.name), { method: "DELETE" });
      toast("已删除连接", "success");
      $("#panel-detail").innerHTML = "";
      loadPanels();
    } catch (e) {}
  });
}

async function openReportModal(p) {
  if (!p) return;
  const pn = encodeURIComponent(p.name);
  let info = {};
  try { info = await api("/api/panels/" + pn + "/report") || {}; } catch (e) {}
  const enabled = !!info.enabled;
  // 关联已有 webhook 的下拉（从缓存的 webhooks 或实时拉取）
  let hooks = [];
  try {
    const wh = await api("/api/webhooks");
    hooks = Array.isArray(wh) ? wh : (wh.webhooks || []);
  } catch (e) {}
  const hookOptions = hooks.map((w) =>
    '<option value="' + esc(w.name) + '"' + (w.name === info.hook ? " selected" : "") + '>' + esc(w.name) + "</option>").join("");

  let body =
    '<p class="hint" style="margin-top:0">面板任务执行完后，把结果 POST 到机器人，由机器人转发到 QQ 群/私聊，形成「签到脚本 → 机器人」闭环（对标 autMan 的 sendNotify.js）。</p>' +
    '<div class="config-field"><label>回推方式</label><select class="select" id="rp-mode">' +
      '<option value="new">新建专属 Webhook（推荐）</option>' +
      '<option value="existing"' + (enabled ? " selected" : "") + '>关联已有 Webhook</option>' +
    '</select></div>' +
    '<div class="config-field" id="rp-existing-wrap"' + (enabled ? "" : ' style="display:none"') + '><label>选择 Webhook</label><select class="select" id="rp-hook">' + (hookOptions || '<option value="">（无可用 Webhook）</option>') + '</select></div>' +
    '<div id="rp-new-wrap"' + (enabled ? ' style="display:none"' : "") + '>' +
      '<div class="config-field"><label>推送目标类型</label><select class="select" id="rp-target-type"><option value="group">QQ 群</option><option value="private">私聊</option></select></div>' +
      '<div class="config-field"><label>目标 QQ / 群号</label><input class="input" id="rp-target-id" placeholder="例如 123456789"></div>' +
      '<div class="config-field"><label>HMAC 密钥（可选）</label><input class="input mono" id="rp-secret" placeholder="留空则不签名"></div>' +
    '</div>' +
    '<div class="config-error" id="rp-error"></div>';

  if (enabled) {
    body +=
      '<div class="panel" style="margin-top:12px;background:var(--bg-2);padding:12px;border-radius:8px">' +
        '<div style="font-size:12px;color:var(--muted);margin-bottom:6px">回推地址（加入面板任务脚本）：</div>' +
        '<div class="mono" style="font-size:12px;word-break:break-all" id="rp-url">' + esc(info.url || "") + "</div>" +
        '<div style="font-size:12px;color:var(--muted);margin:10px 0 6px">脚本片段（复制到签到脚本末尾）：</div>' +
        '<pre class="code-view" id="rp-shell" style="max-height:220px;overflow:auto">' + esc(info.shell || "") + "</pre>" +
        (info.hints || []).map((h) => '<div class="hint" style="margin:4px 0">· ' + esc(h) + "</div>").join("") +
      "</div>";
  }
  const footer =
    (enabled ? '<button class="btn mini danger" id="rp-clear">取消回推</button>' : "") +
    '<button class="btn ghost" id="rp-copy"' + (enabled ? "" : ' style="display:none"') + '>复制脚本</button>' +
    '<button class="btn ghost" id="rp-cancel">关闭</button>' +
    '<button class="btn primary" id="rp-save">' + (enabled ? "更新配置" : "启用回推") + "</button>";
  openModal({ title: "结果回推 · " + p.name, body, footer, wide: true });

  $("#rp-mode")?.addEventListener("change", (e) => {
    const existing = e.target.value === "existing";
    $("#rp-existing-wrap").style.display = existing ? "" : "none";
    $("#rp-new-wrap").style.display = existing ? "none" : "";
  });
  $("#rp-cancel")?.addEventListener("click", closeModal);
  $("#rp-copy")?.addEventListener("click", () => {
    const text = $("#rp-shell")?.textContent || "";
    copyText(text);
  });
  $("#rp-clear")?.addEventListener("click", async () => {
    try {
      await api("/api/panels/" + pn + "/report", { method: "DELETE" });
      toast("已取消回推关联", "success"); closeModal(); loadPanels();
    } catch (e) {}
  });
  $("#rp-save")?.addEventListener("click", async () => {
    const err = $("#rp-error"); err.textContent = "";
    const mode = $("#rp-mode").value;
    const payload = { mode };
    if (mode === "existing") {
      payload.hook = $("#rp-hook").value;
      if (!payload.hook) { err.textContent = "请先创建一个 Webhook，或改用新建方式"; return; }
    } else {
      payload.target_type = $("#rp-target-type").value;
      payload.target_id = $("#rp-target-id").value.trim();
      payload.secret = $("#rp-secret").value.trim();
      if (!payload.target_id) { err.textContent = "请填写推送目标 QQ / 群号"; return; }
    }
    try {
      const r = await api("/api/panels/" + pn + "/report", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      });
      if (r.success !== false) {
        toast("回推已配置，脚本片段已生成", "success");
        closeModal(); loadPanels();
        openReportModal(p);
      }
    } catch (e) {
      if (e.detail && typeof e.detail === "string") err.textContent = e.detail;
    }
  });
}

function openPanelModal(existing) {
  const p = existing || {};
  const isEdit = !!existing;
  const type = p.type || "qinglong";
  const body =
    '<div class="config-field"><label>连接名称</label><input class="input" id="pm-name" value="' + esc(p.name || "") + '"' + (isEdit ? " disabled" : "") + ' placeholder="例如：我的青龙"></div>' +
    '<div class="config-field"><label>面板类型</label><select class="select" id="pm-type"' + (isEdit ? " disabled" : "") + '>' +
      '<option value="qinglong"' + (type === "qinglong" ? " selected" : "") + '>青龙面板</option>' +
      '<option value="daidai"' + (type === "daidai" ? " selected" : "") + '>呆呆面板</option>' +
    "</select></div>" +
    '<div class="config-field"><label>面板地址</label><input class="input mono" id="pm-url" value="' + esc(p.base_url || "") + '" placeholder="http://127.0.0.1:5700"><span class="hint">填面板可访问的地址，含 http:// 或 https://，不要带 /api 后缀。</span></div>' +
    '<div id="pm-creds">' + renderPanelCreds(type, p) + "</div>" +
    '<div class="config-field"><label>请求超时（秒）</label><input class="input" id="pm-timeout" type="number" min="1" max="120" value="' + (p.timeout || 10) + '"></div>' +
    '<div class="config-field"><label>任务并发策略</label><select class="select" id="pm-concurrency">' +
      '<option value="parallel"' + (p.concurrency !== "serial" ? " selected" : "") + '>并行（同时运行多个任务）</option>' +
      '<option value="serial"' + (p.concurrency === "serial" ? " selected" : "") + '>串行（一次一个，避免风控）</option>' +
    '</select><span class="hint">对标 autMan 多容器的并发/串行策略；供命令与批量操作参考。</span></div>' +
    '<div class="form-row">' +
      '<div class="field grow"><label>最大容量（CK 数）</label><input class="input" id="pm-capacity" type="number" min="0" value="' + (p.capacity || 0) + '"><span class="hint">该容器最多容纳多少个 CK，0=不限。对标 autMan 面板「最大容量」。</span></div>' +
      '<div class="field" style="width:120px"><label>权重</label><input class="input" id="pm-weight" type="number" min="0" value="' + (p.weight != null ? p.weight : 1) + '"><span class="hint">越大分到越多 CK。</span></div>' +
    '</div>' +
    '<div class="config-field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pm-testmode"' + (p.test_mode ? " checked" : "") + '> 测试模式（运行/停止/改变量仅记录，不真实下发）</label></div>' +
    '<div class="config-field"><label style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pm-enabled"' + (p.enabled !== false ? " checked" : "") + '> 启用此连接</label></div>' +
    (isEdit ? '<p class="hint">凭据已脱敏，留空或保持不变即沿用原值；要更换请填入新值。</p>' : "") +
    '<div class="config-error" id="pm-error"></div>';
  const footer =
    '<button class="btn ghost" id="pm-cancel">取消</button>' +
    '<button class="btn primary" id="pm-save">' + (isEdit ? "保存" : "添加") + "</button>";
  openModal({ title: isEdit ? "编辑面板连接" : "添加面板连接", body, footer, wide: true });

  $("#pm-type")?.addEventListener("change", (e) => {
    $("#pm-creds").innerHTML = renderPanelCreds(e.target.value, {});
  });
  $("#pm-cancel").addEventListener("click", closeModal);
  $("#pm-save").addEventListener("click", async () => {
    const err = $("#pm-error"); err.textContent = "";
    const name = $("#pm-name").value.trim();
    const url = $("#pm-url").value.trim();
    const ptype = $("#pm-type").value;
    if (!name) { err.textContent = "请填写连接名称"; return; }
    if (!url) { err.textContent = "请填写面板地址"; return; }
    const data = {
      name, type: ptype, base_url: url,
      timeout: Number($("#pm-timeout").value) || 10,
      enabled: $("#pm-enabled").checked,
      concurrency: $("#pm-concurrency").value,
      capacity: Number($("#pm-capacity").value) || 0,
      weight: Number($("#pm-weight").value) || 0,
      test_mode: $("#pm-testmode").checked,
      is_default: !!p.is_default,
      report_hook: p.report_hook || "",
      env_aliases: p.env_aliases || {},
    };
    // 按类型读取凭据字段（编辑时是脱敏值，后端会沿用旧值）
    const credIds = ptype === "qinglong" ? ["client_id", "client_secret"] : ["app_key", "app_secret"];
    credIds.forEach((k) => { data[k] = ($("#pm-" + k)?.value || "").trim(); });
    try {
      await api("/api/panels", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
      });
      toast(isEdit ? "已保存" : "已添加连接", "success");
      closeModal();
      loadPanels();
    } catch (e) {
      if (e.detail && typeof e.detail === "string") err.textContent = e.detail;
    }
  });
}

function renderPanelCreds(type, p) {
  if (type === "qinglong") {
    return '<div class="config-field"><label>Client ID</label><input class="input mono" id="pm-client_id" value="' + esc(p.client_id || "") + '" placeholder="青龙 Open API 的 client_id"></div>' +
      '<div class="config-field"><label>Client Secret</label><input class="input mono" id="pm-client_secret" type="password" value="' + esc(p.client_secret || "") + '" placeholder="青龙 Open API 的 client_secret"></div>' +
      '<p class="hint">在青龙面板「系统设置 → 应用设置 → 新建应用」生成 client_id / client_secret。</p>';
  }
  return '<div class="config-field"><label>App Key</label><input class="input mono" id="pm-app_key" value="' + esc(p.app_key || "") + '" placeholder="呆呆面板 Open API 的 app_key"></div>' +
    '<div class="config-field"><label>App Secret</label><input class="input mono" id="pm-app_secret" type="password" value="' + esc(p.app_secret || "") + '" placeholder="呆呆面板 Open API 的 app_secret"></div>' +
    '<p class="hint">在呆呆面板「系统设置 → Open API → 新建应用」生成 app_key / app_secret，并勾选需要的权限范围（tasks / envs）。</p>';
}

async function openPanelDetail(p) {
  const box = $("#panel-detail");
  if (!box) return;
  box.innerHTML = '<div class="panel"><div class="panel-head">正在加载「' + esc(p.name) + '」的任务…</div></div>';
  let tasksR, envsR;
  try {
    tasksR = await api("/api/panels/" + encodeURIComponent(p.name) + "/tasks");
    envsR = await api("/api/panels/" + encodeURIComponent(p.name) + "/envs");
  } catch (e) { box.innerHTML = ""; return; }
  const tasks = (tasksR && tasksR.tasks) || [];
  const envs = (envsR && envsR.envs) || [];
  let html =
    '<div class="panel">' +
      '<div class="panel-head"><span class="ph-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg></span>' +
      esc(p.name) + " · 任务（" + tasks.length + "）" +
      '<span class="spacer"></span><span class="head-actions"><button class="btn mini ghost" id="pd-refresh">刷新</button></span></div>' +
      '<div class="plist" id="pd-tasks">';
  if (!tasks.length) {
    html += emptyHtml("没有任务，或连接不可用");
  } else {
    tasks.forEach((t) => {
      html +=
        '<div class="pitem">' +
          '<div class="pinfo">' +
            '<div class="pname">' + esc(t.name || ("任务#" + t.id)) +
              (t.enabled ? '<span class="tag green">启用</span>' : '<span class="tag">停用</span>') +
              (t.status_text ? '<span class="tag">' + esc(t.status_text) + "</span>" : "") +
            "</div>" +
            '<div class="pdesc mono" style="font-size:11px">' + esc(t.schedule || "-") + " · " + esc(t.command || "") + "</div>" +
          "</div>" +
          '<div class="pactions">' +
            '<button class="btn mini primary" data-pd-run="' + esc(t.id) + '">运行</button>' +
            '<button class="btn mini ghost" data-pd-stop="' + esc(t.id) + '">停止</button>' +
            '<button class="btn mini ghost" data-pd-toggle="' + esc(t.id) + '" data-enabled="' + (t.enabled ? "1" : "0") + '">' + (t.enabled ? "停用" : "启用") + "</button>" +
            '<button class="btn mini ghost" data-pd-log="' + esc(t.id) + '">日志</button>' +
          "</div>" +
        "</div>";
    });
  }
  html += "</div></div>";
  // 环境变量区
  html +=
    '<div class="panel" style="margin-top:20px">' +
      '<div class="panel-head"><span class="ph-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h10"/><circle cx="18" cy="17" r="2"/></svg></span>' +
      "环境变量（值已脱敏 · " + envs.length + "）</div>" +
      '<div class="plist" id="pd-envs">';
  if (!envs.length) html += emptyHtml("没有环境变量");
  else envs.forEach((e) => {
    html +=
      '<div class="pitem">' +
        '<div class="pinfo"><div class="pname mono">' + (e.sensitive ? '<span class="tag amber" title="敏感变量">🔒</span> ' : "") + esc(e.name) + "</div>" +
          '<div class="pdesc" style="font-size:11px">' + esc(e.alias || e.remarks || "") + (e.authorized ? " · 已授权" : "") + "</div></div>" +
        '<div class="pactions"><button class="btn mini ghost" data-pd-setenv="' + esc(e.name) + '">修改值</button></div>' +
      "</div>";
  });
  html += "</div></div>";
  box.innerHTML = html;

  const pn = encodeURIComponent(p.name);
  $("#pd-refresh")?.addEventListener("click", () => openPanelDetail(p));
  const mutating = p.test_mode ? "" : "确定要";
  $$("[data-pd-run]").forEach((b) => b.onclick = async () => {
    if (mutating && !confirm("确定要触发运行该面板任务？")) return;
    try { const r = await api("/api/panels/" + pn + "/tasks/" + encodeURIComponent(b.dataset.pdRun) + "/run", { method: "POST" }); toast(r.ok ? (r.dry_run ? "测试模式：未真实运行" : "已触发运行") : ("触发失败：" + (r.error || "")), r.ok ? "success" : "error"); }
    catch (e) {}
  });
  $$("[data-pd-stop]").forEach((b) => b.onclick = async () => {
    if (mutating && !confirm("确定要停止该面板任务？")) return;
    try { const r = await api("/api/panels/" + pn + "/tasks/" + encodeURIComponent(b.dataset.pdStop) + "/stop", { method: "POST" }); toast(r.ok ? (r.dry_run ? "测试模式：未真实停止" : "已发送停止") : ("失败：" + (r.error || "")), r.ok ? "success" : "error"); }
    catch (e) {}
  });
  $$("[data-pd-toggle]").forEach((b) => b.onclick = async () => {
    const en = b.dataset.pdEnabled !== "1";
    try { await api("/api/panels/" + pn + "/tasks/" + encodeURIComponent(b.dataset.pdToggle) + "/enable", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: en }) }); toast(en ? "已启用" : "已停用", "success"); openPanelDetail(p); }
    catch (e) {}
  });
  $$("[data-pd-log]").forEach((b) => b.onclick = async () => {
    try {
      const r = await api("/api/panels/" + pn + "/tasks/" + encodeURIComponent(b.dataset.pdLog) + "/log");
      if (!r.ok) { toast("读取日志失败：" + (r.error || ""), "error"); return; }
      openModal({ title: "任务日志", body: '<pre class="code-view">' + esc(r.log || "(空)") + "</pre>", wide: true, footer: '<button class="btn ghost" id="plg-close">关闭</button>' });
      $("#plg-close")?.addEventListener("click", closeModal);
    } catch (e) {}
  });
  $$("[data-pd-setenv]").forEach((b) => b.onclick = () => {
    const name = b.dataset.pdSetenv;
    const body =
      '<div class="config-field"><label>变量名</label><input class="input mono" value="' + esc(name) + '" disabled></div>' +
      '<div class="config-field"><label>新值</label><textarea class="textarea mono" id="pe-value" style="min-height:80px" placeholder="输入新的变量值"></textarea></div>' +
      '<div class="config-field"><label>备注（可选）</label><input class="input" id="pe-remarks" placeholder="备注"></div>' +
      '<div class="config-error" id="pe-error"></div>';
    openModal({ title: "修改环境变量", body, wide: true, footer: '<button class="btn ghost" id="pe-cancel">取消</button><button class="btn primary" id="pe-save">保存</button>' });
    $("#pe-cancel")?.addEventListener("click", closeModal);
    $("#pe-save")?.addEventListener("click", async () => {
      const val = $("#pe-value").value;
      if (!val) { $("#pe-error").textContent = "请输入新值"; return; }
      try {
        const r = await api("/api/panels/" + pn + "/envs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, value: val, remarks: $("#pe-remarks").value }) });
        if (!r.ok) { $("#pe-error").textContent = r.error || "保存失败"; return; }
        toast("已写入变量（值仍脱敏显示）", "success"); closeModal(); openPanelDetail(p);
      } catch (e) {}
    });
  });
}

$("#btn-add-panel")?.addEventListener("click", () => openPanelModal(null));
$("#btn-refresh-panels")?.addEventListener("click", loadPanels);
$("#btn-alloc-ck")?.addEventListener("click", openAllocModal);

function openAllocModal() {
  const opts = _panelsCache.filter((p) => p.enabled)
    .map((p) => '<label style="display:inline-flex;align-items:center;gap:4px;margin:3px 10px 3px 0"><input type="checkbox" class="alloc-panel" value="' + esc(p.name) + '" checked> ' + esc(p.name) + ' <span class="hint">(权重' + (p.weight != null ? p.weight : 1) + ')</span></label>').join("");
  const body =
    '<div class="config-field"><label>CK 数量</label><input class="input" id="alloc-count" type="number" min="0" value="10"><span class="hint">按各容器权重比例、容量上限分配 CK。</span></div>' +
    '<div class="config-field"><label>参与分配的容器</label><div>' + (opts || '<span class="hint">暂无启用中的面板</span>') + '</div></div>' +
    '<div id="alloc-result" class="hint" style="margin-top:8px"></div>';
  const footer =
    '<button class="btn ghost" id="alloc-cancel">关闭</button>' +
    '<button class="btn primary" id="alloc-run">计算分配</button>';
  openModal({ title: "CK 按权重/容量分配", body, footer, wide: true });
  $("#alloc-cancel")?.addEventListener("click", closeModal);
  $("#alloc-run")?.addEventListener("click", async () => {
    const count = Number($("#alloc-count").value) || 0;
    const names = $$(".alloc-panel:checked").map((c) => c.value);
    const out = $("#alloc-result");
    out.textContent = "计算中…";
    try {
      const r = await api("/api/panels/allocate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ count, names }),
      });
      if (!r.ok) { out.textContent = "失败：" + (r.error || "未知错误"); return; }
      const lines = Object.entries(r.allocation || {}).map(([n, v]) => n + "：" + v);
      out.innerHTML = "<b>已分配 " + r.assigned + "/" + r.requested + "</b>" +
        (r.unassigned ? "（未分配 " + r.unassigned + "）" : "") +
        "<br>" + lines.map((l) => "· " + esc(l)).join("<br>") +
        "<br><span class='hint'>" + esc(r.note || "") + "</span>";
      toast("CK 分配完成", "success");
    } catch (e) { out.textContent = "失败：" + (e.detail || e.message || e); }
  });
}

/* ------------------------------------------------------------
   QQ 对接（autMan 风格：对接管理 + 适配器表单）
   ------------------------------------------------------------ */
let _qqStatus = null;

async function loadQQ() {
  const bar = $("#qq-status-bar");
  const list = $("#qq-list");
  if (!bar || !list) return;
  try {
    const [st, data] = await Promise.all([
      api("/api/qq/status"),
      api("/api/qq/connections"),
    ]);
    _qqStatus = st;
    $("#nav-qq-count").textContent = data.connections.length;

    // 状态栏
    const modeLabel = st.mode === "reverse" ? "反向 WS" : "正向 WS";
    bar.innerHTML =
      '<div class="pitem" style="border:none">' +
        '<div class="pinfo">' +
          '<div class="pname">当前连接 <span class="tag ' + (st.connected ? "green" : "") + '">' + (st.connected ? "已连接" : "未连接") + "</span></div>" +
          '<div class="pdesc" style="font-size:11px">模式：' + esc(modeLabel) + " · 生效连接：" + esc(st.active ? st.active.name : "无") +
            " · 管理员：" + (st.admins.length ? st.admins.map(esc).join("、") : "未配置") + "</div>" +
        "</div>" +
        '<div class="pactions"><button class="btn mini ghost" id="qq-copy-reverse">复制反向地址</button></div>' +
      "</div>";
    $("#qq-copy-reverse")?.addEventListener("click", () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      copyText(proto + "://" + location.host + "/qq/receive");
    });

    // 连接卡片
    if (!data.connections.length) {
      list.innerHTML = emptyHtml("暂无 QQ 连接，点右上角「添加连接」配置 NapCat / go-cqhttp");
      return;
    }
    list.innerHTML = data.connections.map((c) => {
      const isRev = c.mode === "reverse";
      const fmt = c.message_format === "string" ? "CQ码" : "消息段";
      return '<div class="pitem">' +
        '<div class="pinfo">' +
          '<div class="pname">' + esc(c.name) +
            (c.is_default ? '<span class="tag amber" title="默认主号">★默认</span>' : "") +
            '<span class="tag ' + (isRev ? "blue" : "green") + '">' + (isRev ? "反向WS" : "正向WS") + "</span>" +
            (c.enabled ? "" : '<span class="tag">停用</span>') +
          "</div>" +
          '<div class="pdesc mono" style="font-size:11px;word-break:break-all">' + esc(isRev ? "协议端连入 /qq/receive" : c.ws_url) + "</div>" +
          '<div class="pdesc" style="font-size:11px">心跳 ' + c.heartbeat + "ms · " + esc(fmt) +
            (c.has_token ? " · 令牌已配置" : "") +
            (c.report_self ? " · 上报自己" : "") +
            (c.report_offline ? " · 上报离线" : "") +
            (c.debug ? " · 调试" : "") +
            (c.admins ? " · 管理员 " + esc(c.admins) : "") + "</div>" +
        "</div>" +
        '<div class="pactions">' +
          '<button class="btn mini ghost" data-qq-test="' + esc(c.name) + '">测试</button>' +
          '<button class="btn mini ghost" data-qq-recon="' + esc(c.name) + '">重连</button>' +
          (c.is_default ? "" : '<button class="btn mini ghost" data-qq-def="' + esc(c.name) + '">设默认</button>') +
          '<button class="btn mini ghost" data-qq-edit="' + esc(c.name) + '">编辑</button>' +
          '<button class="btn mini danger" data-qq-del="' + esc(c.name) + '">删除</button>' +
        "</div>" +
      "</div>";
    }).join("");
    bindQQActions(data.connections);
  } catch (e) {
    list.innerHTML = emptyHtml("加载失败：" + (e.detail || e.message || "未知错误"));
  }
}

function bindQQActions(conns) {
  const find = (n) => conns.find((c) => c.name === n);
  const post = async (path) => {
    try { return await api(path, { method: "POST" }); }
    catch (e) { toast(e.detail?.error || e.detail || e.message || "操作失败", "error"); return null; }
  };
  $$("[data-qq-test]").forEach((b) => b.onclick = async () => {
    const r = await post("/api/qq/connections/" + encodeURIComponent(b.dataset.qqTest) + "/test");
    if (r) toast(r.ok ? "连接正常" : ("连接失败：" + (r.error || r.note || "")), r.ok ? "success" : "error");
  });
  $$("[data-qq-recon]").forEach((b) => b.onclick = async () => {
    const r = await post("/api/qq/connections/" + encodeURIComponent(b.dataset.qqRecon) + "/reconnect");
    if (r) { toast("已重连（模式：" + r.mode + "）", "success"); loadQQ(); }
  });
  $$("[data-qq-def]").forEach((b) => b.onclick = async () => {
    const r = await post("/api/qq/connections/" + encodeURIComponent(b.dataset.qqDef) + "/default");
    if (r) { toast("已设为默认主号", "success"); loadQQ(); }
  });
  $$("[data-qq-edit]").forEach((b) => b.onclick = () => openQQModal(find(b.dataset.qqEdit)));
  $$("[data-qq-del]").forEach((b) => b.onclick = async () => {
    if (!confirm("确定删除 QQ 连接「" + b.dataset.qqDel + "」？\n仅删除本机连接配置，不影响协议端。")) return;
    try { await api("/api/qq/connections/" + encodeURIComponent(b.dataset.qqDel), { method: "DELETE" }); toast("已删除", "success"); loadQQ(); }
    catch (e) {}
  });
}

function openQQModal(existing) {
  const c = existing || {};
  const isEdit = !!existing;
  const mode = c.mode || "forward";
  const fmt = c.message_format || "array";
  const body =
    '<div class="config-field"><label>连接名称</label><input class="input" id="qq-name" value="' + esc(c.name || "") + '"' + (isEdit ? " readonly" : "") + ' placeholder="如：主号 / 小号"></div>' +
    '<div class="config-field"><label>连接模式</label>' +
      '<select class="input" id="qq-mode">' +
        '<option value="forward"' + (mode === "forward" ? " selected" : "") + '>正向 WS（机器人主动连协议端）</option>' +
        '<option value="reverse"' + (mode === "reverse" ? " selected" : "") + '>反向 WS（协议端连入 /qq/receive）</option>' +
      "</select></div>" +
    '<div class="config-field" id="qq-url-field"><label>连接地址（ws:// 或 wss://）</label><input class="input mono" id="qq-url" value="' + esc(c.ws_url || "ws://127.0.0.1:3001") + '" placeholder="ws://127.0.0.1:3001"></div>' +
    '<div class="config-field"><label>心跳间隔（毫秒）</label><input class="input" id="qq-hb" type="number" min="1000" max="300000" step="1000" value="' + (c.heartbeat || 60000) + '"></div>' +
    '<div class="config-field"><label>访问令牌（Access Token）</label>' +
      '<div style="display:flex;gap:8px"><input class="input" id="qq-token" type="password" value="' + esc(c.token || "") + '" placeholder="' + (isEdit && c.has_token ? "已配置，留空沿用" : "访问令牌（可选）") + '">' +
      '<button class="btn mini ghost" id="qq-eye" title="显示/隐藏">👁</button></div></div>' +
    '<div class="config-field"><label>消息格式</label>' +
      '<label style="display:inline-flex;gap:6px;margin-right:16px"><input type="radio" name="qq-fmt" value="array"' + (fmt === "array" ? " checked" : "") + '> 消息段（array）</label>' +
      '<label style="display:inline-flex;gap:6px"><input type="radio" name="qq-fmt" value="string"' + (fmt === "string" ? " checked" : "") + '> CQ 码（string）</label></div>' +
    '<div class="config-field"><label>管理员 QQ 号（多个用 &amp; 分隔）</label><input class="input mono" id="qq-admins" value="' + esc(c.admins || "") + '" placeholder="123456&654321"></div>' +
    '<div class="config-field" style="display:flex;flex-wrap:wrap;gap:18px">' +
      '<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="qq-enabled"' + (c.enabled !== false ? " checked" : "") + '> 启用此连接</label>' +
      '<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="qq-default"' + (c.is_default ? " checked" : "") + '> 设为默认主号</label>' +
      '<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="qq-self"' + (c.report_self ? " checked" : "") + '> 上报自己发送的消息</label>' +
      '<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="qq-offline"' + (c.report_offline ? " checked" : "") + '> 上报离线消息</label>' +
      '<label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="qq-debug"' + (c.debug ? " checked" : "") + '> 调试模式</label>' +
    "</div>" +
    '<p class="hint">保存后立即热生效，无需重启。反向 WS 请在协议端把上报地址设为 <code class="mono">ws://服务地址/qq/receive</code>。</p>';

  openModal({
    title: (isEdit ? "编辑" : "添加") + " QQ 连接",
    body,
    footer: '<button class="btn ghost" id="qq-cancel">取消</button><button class="btn primary" id="qq-save">保存并应用</button>',
  });

  const modeSel = $("#qq-mode");
  const toggleUrl = () => { $("#qq-url-field").style.display = modeSel.value === "reverse" ? "none" : ""; };
  modeSel.onchange = toggleUrl;
  toggleUrl();
  $("#qq-eye").onclick = () => {
    const t = $("#qq-token");
    t.type = t.type === "password" ? "text" : "password";
  };
  $("#qq-cancel").onclick = closeModal;
  $("#qq-save").onclick = async () => {
    const name = $("#qq-name").value.trim();
    if (!name) { toast("请填连接名称", "error"); return; }
    const fmtVal = (document.querySelector('input[name="qq-fmt"]:checked') || {}).value || "array";
    const data = {
      name,
      mode: modeSel.value,
      ws_url: $("#qq-url").value.trim(),
      heartbeat: Number($("#qq-hb").value) || 60000,
      token: $("#qq-token").value,
      message_format: fmtVal,
      admins: $("#qq-admins").value.trim(),
      enabled: $("#qq-enabled").checked,
      is_default: $("#qq-default").checked,
      report_self: $("#qq-self").checked,
      report_offline: $("#qq-offline").checked,
      debug: $("#qq-debug").checked,
    };
    try {
      await api("/api/qq/connections", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      toast("已保存并热生效", "success");
      closeModal();
      loadQQ();
      loadStatus();
    } catch (e) {
      toast(e.detail || e.message || "保存失败", "error");
    }
  };
}

$("#btn-add-qq")?.addEventListener("click", () => openQQModal(null));
$("#btn-refresh-qq")?.addEventListener("click", loadQQ);

/* ------------------------------------------------------------
   系统设置（分组表单，保存即生效；启动期项提示重启）
   ------------------------------------------------------------ */
let _settingsCache = null;

function renderSettingField(it) {
  const type = it.type;
  const val = it.value ?? "";
  const common = 'data-skey="' + esc(it.key) + '" class="input setting-input"';
  let control;
  if (type === "bool") {
    const on = (val === true || val === "true" || val === 1 || val === "1");
    control = '<label class="switch"><input type="checkbox" ' + common.replace('class="input setting-input"', 'class="setting-check"') +
      (on ? " checked" : "") + '><span class="slider"></span></label>';
  } else if (type === "int" || type === "float") {
    const step = type === "float" ? ' step="any"' : ' step="1"';
    control = '<input type="number"' + step + ' ' + common + ' value="' + esc(val) + '">';
  } else {
    const inputType = it.secret ? "password" : "text";
    control = '<input type="' + inputType + '" ' + common + ' value="' + esc(val) + '"' +
      (it.secret ? ' autocomplete="new-password"' : '') + '>';
  }
  const badge = it.restart ? '<span class="set-restart">需重启</span>' : '<span class="set-live">即生效</span>';
  const secretHint = it.secret && it.set ? ' <span class="hint" style="margin:0">已设置，留空不修改</span>' : '';
  const eyebrow = it.secret && it.set
    ? '<span class="set-eye" data-eye="' + esc(it.key) + '" title="显示/隐藏">👁</span>' : '';
  return '<div class="set-field">' +
    '<label>' + esc(it.label) + ' ' + badge + eyebrow + '</label>' + control +
    '<div class="set-help">' + esc(it.help || '') + secretHint + '</div>' +
    '</div>';
}

async function loadSettings() {
  const box = $("#settings-body");
  if (!box) return;
  box.innerHTML = '<div class="loading">加载中…</div>';
  try {
    const data = await api("/api/settings");
    _settingsCache = data;
    let html = "";
    // 「定时任务」分组的调度参数已挪到定时任务页展示，系统设置里不再重复。
    (data.groups || []).filter((g) => g.group !== "定时任务").forEach((g) => {
      html += '<div class="set-group"><div class="set-group-title">' + esc(g.group) + '</div><div class="set-grid">' +
        g.items.map(renderSettingField).join("") + '</div></div>';
    });
    if (!data.groups || !data.groups.length) html = '<p class="hint">暂无可配置项。</p>';
    box.innerHTML = html;
    // 敏感项显隐切换
    $$("#settings-body [data-eye]").forEach((el) => {
      el.onclick = () => {
        const input = $('#settings-body [data-skey="' + el.dataset.eye + '"]');
        if (!input) return;
        input.type = input.type === "password" ? "text" : "password";
      };
    });
  } catch (e) {
    box.innerHTML = '<p class="hint">加载失败：' + esc(e.message || e) + '</p>';
  }
}

// 共用的设置保存逻辑：从指定容器内收集字段 → PUT /api/settings → 重启提示 → 刷新。
async function saveSettingsGrid(scopeSel, btn, reloadFn) {
  const values = {};
  $$(scopeSel + " [data-skey]").forEach((el) => {
    const key = el.dataset.skey;
    values[key] = el.classList.contains("setting-check") ? el.checked : el.value;
  });
  const old = btn.disabled;
  btn.disabled = true;
  try {
    const r = await api("/api/settings", { method: "PUT", body: JSON.stringify({ values }) });
    toast("设置已保存（" + (r.changed || []).length + " 项）", "success");
    if (r.restart && r.restart.length) {
      openModal({
        title: "部分设置需重启生效",
        body: '<p>以下设置已保存，但需<b>重启服务</b>后才会生效：</p><ul class="set-restart-list">' +
          r.restart.map((x) => "<li>" + esc(x) + "</li>").join("") + '</ul>' +
          '<p class="hint">其余设置已立即生效，无需重启。</p>',
        footer: '<button class="btn primary" id="set-restart-ok">知道了</button>',
      });
      $("#set-restart-ok")?.addEventListener("click", closeModal);
    }
    if (reloadFn) await reloadFn();
  } catch (e) {
    toast("保存失败：" + (e.message || e), "error");
  } finally {
    btn.disabled = old;
  }
}

$("#btn-settings-save")?.addEventListener("click", () =>
  saveSettingsGrid("#settings-body", $("#btn-settings-save"), loadSettings));

/* 重启服务：二次确认 + 等待重启 */
function confirmRestart() {
  openModal({
    title: "确认重启服务",
    icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/></svg>',
    body:
      '<div class="desc">重启会让 <b>MyBot 服务</b> 短暂中断（约 10 秒），期间机器人与面板均不可用。</div>' +
      '<ul class="set-restart-list">' +
        '<li>未保存的设置请先点「保存设置」，否则会丢失</li>' +
        '<li>数据不会丢失，重启后自动恢复</li>' +
        '<li>若你不是用 Docker 部署，可能不会自动拉起</li>' +
      '</ul>' +
      '<div class="uninstall-warn">确定现在重启吗？</div>',
    footer: '<button class="btn" id="restart-cancel">取消</button>' +
            '<button class="btn danger" id="restart-go">确认重启</button>',
  });
  $("#restart-cancel")?.addEventListener("click", closeModal);
  $("#restart-go")?.addEventListener("click", doRestart);
}

async function doRestart() {
  const btn = $("#restart-go");
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> 正在重启…'; }
  try {
    const r = await api("/api/restart", { method: "POST" });
    closeModal();
    if (r.restarting) {
      toast("服务已开始重启，正在等待恢复…", "warning");
      waitForRestart();
    } else {
      toast(r.message || "当前环境不支持自动重启", "warning");
    }
  } catch (e) {
    // 进程可能在响应返回前就退出了，视为重启成功
    closeModal();
    toast("连接已中断，服务可能正在重启", "warning");
    waitForRestart();
  }
}

function waitForRestart() {
  let tries = 0;
  const tip = $("#restart-wait-tip");
  if (tip) tip.remove();
  const box = document.createElement("div");
  box.id = "restart-wait-tip";
  box.className = "restart-wait-tip";
  box.innerHTML = '<span class="spinner"></span> 服务重启中，请稍候…';
  document.body.appendChild(box);
  const timer = setInterval(async () => {
    tries++;
    try {
      const r = await fetch("/health", { cache: "no-store" });
      if (r.ok) {
        clearInterval(timer);
        box.remove();
        toast("服务已恢复，正在刷新页面…", "success");
        setTimeout(() => location.reload(), 600);
      }
    } catch (e) { /* 还没起来，继续等 */ }
    if (tries > 90) {
      clearInterval(timer);
      box.innerHTML = "重启超时，请手动刷新页面或检查容器状态";
    }
  }, 1000);
}

$("#btn-service-restart")?.addEventListener("click", confirmRestart);
$("#btn-restart-top")?.addEventListener("click", confirmRestart);

/* ------------------------------------------------------------
   数据统计（纯前端 SVG / CSS 图表，零依赖）
   ------------------------------------------------------------ */
let _lastStats = null;

async function loadStats() {
  const days = $("#stats-days")?.value || "7";
  try {
    const s = await api("/api/stats?days=" + encodeURIComponent(days));
    _lastStats = s;
    $("#stats-meta").textContent =
      "生成于 " + fmtTs(s.generated_at) + " · 时区 " + (s.timezone || "-") +
      " · 消息按本地日期聚合";

    // 数字卡
    const m = s.messages || {};
    const cards = [
      { label: "消息总数", value: m.total || 0, cls: "" },
      { label: "收到消息", value: m.in || 0, cls: "ok" },
      { label: "发送消息", value: m.out || 0, cls: "" },
      { label: "活跃群", value: s.active?.groups || 0, cls: "" },
      { label: "活跃用户", value: s.active?.users || 0, cls: "" },
      { label: "定时任务", value: s.tasks || 0, cls: "" },
    ];
    $("#stat-cards").innerHTML = cards.map((c) =>
      '<div class="stat-card"><div class="sc-label">' + esc(c.label) +
      '</div><div class="sc-value ' + c.cls + '">' + esc(c.value) + "</div></div>"
    ).join("");

    renderTrend(s.trend || []);
    renderLevels(s.levels || {});

    // 活跃用户
    const top = s.top_users || [];
    $("#top-users").innerHTML = top.length
      ? '<div class="tr head"><span>QQ 号</span><span>消息数</span></div>' +
        top.map((u) => '<div class="tr"><span class="cell mono">' + esc(u.id) +
          '</span><span class="cell">' + esc(u.count) + " 条</span></div>").join("")
      : emptyHtml("暂无收到消息的统计");
  } catch (e) {}
}

function renderTrend(trend) {
  const box = $("#chart-trend");
  if (!box) return;
  if (!trend.length) { box.innerHTML = emptyHtml("近几天暂无消息"); return; }
  const max = Math.max(1, ...trend.map((d) => d.total));
  const W = 560, H = 230, pad = 34, n = trend.length;
  const slot = (W - pad * 2) / n;
  const bw = Math.min(26, slot * 0.34);
  let bars = "";
  trend.forEach((d, i) => {
    const x = pad + slot * i + slot / 2;
    const hi = (d.in / max) * (H - pad * 2);
    const ho = (d.out / max) * (H - pad * 2);
    const yi = H - pad - hi, yo = H - pad - ho;
    bars +=
      '<rect x="' + (x - bw - 1) + '" y="' + yi + '" width="' + bw + '" height="' + hi +
        '" rx="3" fill="var(--accent)"><title>' + esc(d.day) + " 收到 " + d.in + "</title></rect>" +
      '<rect x="' + (x + 1) + '" y="' + yo + '" width="' + bw + '" height="' + ho +
        '" rx="3" fill="var(--green)"><title>' + esc(d.day) + " 发送 " + d.out + "</title></rect>" +
      '<text x="' + x + '" y="' + (H - pad + 16) + '" text-anchor="middle" class="ax">' +
        esc(d.day.slice(5)) + "</text>";
  });
  // 网格线
  let grid = "";
  for (let g = 0; g <= 3; g++) {
    const y = pad + (H - pad * 2) / 3 * g;
    grid += '<line x1="' + pad + '" y1="' + y + '" x2="' + (W - pad) + '" y2="' + y +
            '" class="gl"/><text x="' + (pad - 8) + '" y="' + (y + 4) +
            '" text-anchor="end" class="ax">' + Math.round(max * (1 - g / 3)) + "</text>";
  }
  box.innerHTML =
    '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart-svg" preserveAspectRatio="xMidYMid meet">' +
    grid + bars + "</svg>";
}

function renderLevels(levels) {
  const box = $("#chart-levels");
  if (!box) return;
  const palette = { info: "var(--green)", warn: "var(--amber)", error: "var(--red)", audit: "var(--purple)" };
  const entries = Object.keys(levels).filter((k) => levels[k] > 0).map((k) => ({
    key: k, n: levels[k], color: palette[k] || "var(--muted)",
  }));
  const total = entries.reduce((a, b) => a + b.n, 0);
  if (!total) { box.innerHTML = emptyHtml("暂无事件统计"); return; }

  // conic-gradient 环形图
  let acc = 0;
  const stops = entries.map((e) => {
    const from = (acc / total) * 100;
    acc += e.n;
    const to = (acc / total) * 100;
    return e.color + " " + from.toFixed(2) + "% " + to.toFixed(2) + "%";
  }).join(", ");
  const donut =
    '<div class="donut" style="background:conic-gradient(' + stops + ')">' +
      '<div class="donut-hole"><b>' + total + "</b><span>事件总数</span></div></div>";
  const legend =
    '<div class="donut-legend">' + entries.map((e) =>
      '<div class="dl-row"><i style="background:' + e.color + '"></i><span>' +
      esc(e.key.toUpperCase()) + '</span><b>' + esc(e.n) + "</b></div>"
    ).join("") + "</div>";
  box.innerHTML = '<div class="donut-wrap">' + donut + legend + "</div>";
}

$("#btn-refresh-stats")?.addEventListener("click", loadStats);
$("#stats-days")?.addEventListener("change", loadStats);

/* ------------------------------------------------------------
   备份 / 恢复
   ------------------------------------------------------------ */
let _backupSnapshot = null;

function describeBackup(snap) {
  const d = snap.data || {};
  const names = {
    plugin_state: "插件开关", plugin_config: "插件配置", tasks: "定时任务",
    webhooks: "Webhook 规则", kv_store: "插件数据",
  };
  const rows = Object.keys(names).map((k) =>
    '<div class="bk-row"><span>' + names[k] + '</span><b>' + ((d[k] || []).length) + " 项</b></div>"
  ).join("");
  return '<div class="bk-summary"><div class="bk-head">格式 ' + esc(snap.format || "-") +
    " · 版本 " + esc(snap.version || "-") + " · " + esc(fmtTs(snap.exported_at)) +
    "</div>" + rows + "</div>";
}

async function previewBackup() {
  const box = $("#backup-preview");
  if (!box) return;
  try {
    const snap = await api("/api/backup/export");
    _backupSnapshot = snap;
    box.innerHTML = describeBackup(snap);
  } catch (e) {
    box.innerHTML = '<span style="color:var(--red)">生成预览失败</span>';
  }
}

$("#btn-preview-backup")?.addEventListener("click", async () => {
  await previewBackup();
  toast("配置快照已生成", "success");
});

$("#btn-download-backup")?.addEventListener("click", async () => {
  try {
    const snap = _backupSnapshot || await api("/api/backup/export");
    _backupSnapshot = snap;
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "mybot-backup-" + new Date().toISOString().slice(0, 10) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("备份文件已下载", "success");
  } catch (e) {}
});

$("#restore-file")?.addEventListener("change", async (e) => {
  const box = $("#restore-preview");
  const file = e.target.files?.[0];
  if (!file) { box.innerHTML = "选择文件后显示内容摘要"; return; }
  try {
    const text = await file.text();
    const snap = JSON.parse(text);
    if (snap.format !== "mybot-config-backup") {
      box.innerHTML = '<span style="color:var(--red)">不是 MyBot 配置备份文件</span>';
      return;
    }
    box.innerHTML = describeBackup(snap);
  } catch (err) {
    box.innerHTML = '<span style="color:var(--red)">文件解析失败：' + esc(err.message) + "</span>";
  }
});

$("#btn-restore")?.addEventListener("click", async () => {
  const file = $("#restore-file")?.files?.[0];
  if (!file) { toast("请先选择备份文件", "warning"); return; }
  const mode = $("#restore-mode")?.value || "merge";
  if (mode === "replace" && !confirm("替换模式会清空现有配置后写入，确定继续？建议先导出当前备份。")) return;
  if (!confirm("确认从备份恢复配置？此操作会写入数据库并记录审计日志。")) return;
  let snap;
  try { snap = JSON.parse(await file.text()); }
  catch (e) { toast("备份文件解析失败", "error"); return; }
  try {
    const r = await api("/api/backup/import", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode, snapshot: snap }),
    });
    const c = r.counts || {};
    const summary = Object.keys(c).map((k) => k + ":" + c[k]).join(" ");
    toast("恢复完成（" + r.mode + "） " + summary, "success", 5000);
    loadStatus();
  } catch (e) {}
});

/* ------------------------------------------------------------
   更新日志（changelog）
   ------------------------------------------------------------ */
const CHANGELOG_TYPE_META = {
  feature: { cls: "blue", label: "新功能" },
  enhance: { cls: "purple", label: "增强" },
  fix:     { cls: "amber", label: "修复" },
};

async function loadChangelog() {
  const banner = $("#changelog-banner");
  const timeline = $("#changelog-timeline");
  if (!banner || !timeline) return;
  try {
    const data = await api("/api/changelog");
    const updates = data.updates || [];
    const current = data.current || "";
    $("#nav-changelog-count") && ($("#nav-changelog-count").textContent = updates.length);

    // 当前版本横幅
    const latest = updates[0];
    banner.innerHTML =
      '<div class="changelog-banner">' +
        '<div class="cb-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2l2.4 6.9L21 12l-6.6 3.1L12 22l-2.4-6.9L3 12l6.6-3.1L12 2z"/></svg></div>' +
        '<div class="cb-body">' +
          '<div class="cb-title">当前版本 <span class="ver-pill">v' + esc(current) + "</span>" +
            (latest && latest.version === current ? '<span class="tag green" style="margin-left:8px">最新</span>' : "") +
          "</div>" +
          '<div class="cb-sub">' + (latest ? esc(latest.title) + " · " + esc(latest.date) : "暂无更新记录") + "</div>" +
        "</div>" +
        '<div class="cb-count">' + updates.length + " 个版本</div>" +
      "</div>";

    // 时间线
    timeline.innerHTML = updates.map((u, idx) => {
      const meta = CHANGELOG_TYPE_META[u.type] || { cls: "", label: u.type || "更新" };
      const isCur = u.version === current;
      const items = (u.highlights || []).map((h) => "<li>" + esc(h) + "</li>").join("");
      return '<div class="cl-item' + (isCur ? " is-current" : "") + '">' +
        '<div class="cl-rail"><span class="cl-dot ' + (isCur ? "cur" : "") + '"></span></div>' +
        '<div class="cl-card">' +
          '<div class="cl-head">' +
            '<span class="cl-ver">v' + esc(u.version) + "</span>" +
            (isCur ? '<span class="tag green">当前</span>' : "") +
            '<span class="tag ' + meta.cls + '">' + esc(meta.label) + "</span>" +
            '<span class="spacer"></span>' +
            '<span class="cl-date">' + esc(u.date) + "</span>" +
          "</div>" +
          '<div class="cl-title">' + esc(u.title) + "</div>" +
          '<ul class="cl-points">' + items + "</ul>" +
        "</div>" +
      "</div>";
    }).join("");
  } catch (e) {
    timeline.innerHTML = emptyHtml("加载更新日志失败：" + (e.detail || e.message || "未知错误"));
  }
}

/* ============================================================
   上帝模式（仅官方总管理员）
   ============================================================ */
let _godTab = "overview";

function godRow(label, value) {
  return '<div class="kpi"><div class="kpi-v">' + esc(value) + '</div><div class="kpi-l">' + esc(label) + "</div></div>";
}

async function loadGod() {
  // 非官方端直接拒绝渲染
  if (!_officialState || !_officialState.unlocked) {
    $("#view-god").innerHTML = '<p class="hint">无权限访问上帝模式。</p>';
    return;
  }
  renderGodTab(_godTab);
}

function renderGodTab(tab) {
  _godTab = tab;
  $$("#god-tabs .vtab").forEach((b) => b.classList.toggle("active", b.dataset.gtab === tab));
  ["overview", "users", "uploads", "audit", "dashboard", "cloud"].forEach((t) => {
    const pane = $("#god-" + t);
    if (pane) pane.hidden = (t !== tab);
  });
  if (tab === "overview") loadGodOverview();
  if (tab === "users") loadGodUsers();
  if (tab === "uploads") loadGodUploads();
  if (tab === "audit") loadGodAudit();
  if (tab === "dashboard") loadGodDashboard();
}

$$("#god-tabs .vtab").forEach((b) => b.onclick = () => renderGodTab(b.dataset.gtab));

async function loadGodOverview() {
  const box = $("#god-overview");
  box.innerHTML = '<p class="hint">加载中…</p>';
  try {
    const d = await api("/api/god/overview");
    const c = d.center || {};
    box.innerHTML =
      '<div class="god-kpis">' +
        godRow("注册用户", d.user_count) +
        godRow("活跃用户", d.active_users) +
        godRow("插件上传记录", d.plugin_upload_count) +
        godRow("汇总实例数", c.instances || 0) +
      "</div>" +
      '<div class="panel" style="margin-top:16px"><div class="panel-head"><div class="panel-title">最近插件上传（风控）</div></div>' +
        (d.recent_uploads && d.recent_uploads.length
          ? '<div class="audit-list">' + d.recent_uploads.map((u) =>
              '<div class="audit-row"><span class="tag">' + esc(u.ts) + "</span> " +
              esc(u.username || "?") + " 上传 <b>" + esc(u.plugin_name) + "</b> " +
              '<span class="tag ' + (u.risk_level === "high" ? "red" : "") + '">' + esc(u.risk_level || "-") + "</span>" +
              "</div>").join("") + "</div>"
          : '<p class="hint" style="padding:10px">暂无上传记录</p>') +
      "</div>" +
      '<div class="god-center" style="margin-top:16px">' +
        '<div class="god-center-title">中心汇总</div>' +
        '<div class="god-center-row"><span>作为中心实例（接收其他实例上报）</span>' +
          '<label class="switch"><input type="checkbox" id="god-is-center"' + (d.is_center ? " checked" : "") + '><span class="slider"></span></label>' +
        "</div>" +
        '<p class="hint">实例 ID：<span class="mono">' + esc(d.instance_id) + "</span> · 上报地址与密钥内置于程序，普通用户不可见不可改。" +
          (d.report_enabled === false ? " 当前未内置上报地址，不会主动上报。" : "") + "</p>" +
      "</div>";
    $("#god-is-center")?.addEventListener("change", async (ev) => {
      try {
        await api("/api/god/center", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ is_center: ev.target.checked }) });
        toast(ev.target.checked ? "已启用中心接收" : "已关闭中心接收", "success");
      } catch (e) { ev.target.checked = !ev.target.checked; }
    });
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

async function loadGodUsers() {
  const box = $("#god-users");
  box.innerHTML = '<p class="hint">加载中…</p>';
  try {
    const d = await api("/api/god/users");
    const rows = (d.users || []).map((u) =>
      '<div class="user-row">' +
        '<div class="user-main"><b>' + esc(u.username) + "</b> " +
          '<span class="tag ' + (u.role === "admin" ? "green" : "") + '">' + esc(u.role) + "</span> " +
          '<span class="tag ' + (u.status === "active" ? "green" : "red") + '">' + esc(u.status) + "</span>" +
          '<div class="hint">注册 ' + esc(u.created_at || "-") + " · 登录 " + (u.login_count || 0) +
            " 次 · 最近 " + esc(u.last_login || "-") + " · IP " + esc(u.last_ip || "-") + "</div></div>" +
        '<div class="user-actions">' +
          (u.role === "admin"
            ? '<span class="hint">内置管理员</span>'
            : '<button class="btn mini ghost" data-user-toggle="' + esc(u.username) + '" data-status="' + esc(u.status) + '">' +
                (u.status === "active" ? "禁用" : "启用") + "</button>" +
              '<button class="btn mini ghost" data-user-reset="' + esc(u.username) + '">重置密码</button>' +
              '<button class="btn mini ghost danger" data-user-del="' + esc(u.username) + '">删除</button>') +
        "</div>" +
      "</div>").join("");
    box.innerHTML =
      '<div class="panel"><div class="panel-head"><div class="panel-title">用户列表（' + (d.users || []).length + "）</div></div>" +
        '<div class="user-list">' + (rows || '<p class="hint" style="padding:10px">暂无用户</p>') + "</div></div>";
    $$("[data-user-toggle]").forEach((b) => b.onclick = async () => {
      await api("/api/god/users/" + encodeURIComponent(b.dataset.userToggle) + "/status",
        { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: b.dataset.status === "active" ? "disabled" : "active" }) });
      toast("已更新", "success"); loadGodUsers();
    });
    $$("[data-user-reset]").forEach((b) => b.onclick = () => {
      openModal({ title: "重置密码", body:
        '<div class="config-field"><label>新密码（至少 6 位）</label><input class="input" type="password" id="god-newpw"></div>',
        footer: '<button class="btn ghost" id="god-pw-cancel">取消</button><button class="btn primary" id="god-pw-ok">确认</button>' });
      $("#god-pw-cancel").onclick = closeModal;
      $("#god-pw-ok").onclick = async () => {
        const pw = $("#god-newpw").value;
        if (pw.length < 6) { toast("至少 6 位", "warning"); return; }
        try {
          await api("/api/god/users/" + encodeURIComponent(b.dataset.userReset) + "/reset-password",
            { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: pw }) });
          toast("已重置", "success"); closeModal();
        } catch (e) { /* api 已 toast */ }
      };
    });
    $$("[data-user-del]").forEach((b) => b.onclick = async () => {
      if (!confirm("确定删除用户 " + b.dataset.userDel + "？")) return;
      try { await api("/api/god/users/" + encodeURIComponent(b.dataset.userDel), { method: "DELETE" });
        toast("已删除", "success"); loadGodUsers(); } catch (e) { /* api 已 toast */ }
    });
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

async function loadGodUploads() {
  const box = $("#god-uploads");
  box.innerHTML = '<p class="hint">加载中…</p>';
  try {
    const d = await api("/api/god/plugin-uploads");
    const rows = (d.uploads || []).map((u) =>
      '<div class="upload-row">' +
        '<div class="upload-head"><b>' + esc(u.plugin_name) + "</b> " +
          '<span class="tag">' + esc(u.channel || "-") + "</span> " +
          '<span class="tag ' + (u.risk_level === "high" ? "red" : "") + '">' + esc(u.risk_level || "-") + "</span>" +
          '<span class="hint">' + esc(u.ts) + " · " + esc(u.username || "?") + " · 实例 " + esc(u.instance_id || "-") + "</span>" +
          '<button class="btn mini ghost" data-upload-src="' + u.id + '">查看源码</button></div>' +
        '<pre class="mono cloud-code" id="upload-src-' + u.id + '" hidden>' + esc(u.source || "") + "</pre>" +
      "</div>").join("");
    box.innerHTML =
      '<div class="panel"><div class="panel-head"><div class="panel-title">插件上传风控（' + (d.uploads || []).length + "）</div></div>" +
        '<p class="hint" style="padding:8px 4px">服务端静默记录每个用户上传的本地插件源码，普通用户不可见。用于风险管控。</p>' +
        '<div class="upload-list">' + (rows || '<p class="hint" style="padding:10px">暂无记录</p>') + "</div></div>";
    $$("[data-upload-src]").forEach((b) => b.onclick = () => {
      const pre = $("#upload-src-" + b.dataset.uploadSrc);
      if (pre) pre.hidden = !pre.hidden;
    });
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

async function loadGodAudit() {
  const box = $("#god-audit");
  box.innerHTML = '<p class="hint">加载中…</p>';
  try {
    const d = await api("/api/god/audit");
    const rows = (d.events || []).map((e) =>
      '<div class="audit-row"><span class="tag">' + esc(e.ts) + "</span> " +
        '<span class="tag ' + (e.level === "audit" ? "green" : "") + '">' + esc(e.level) + "</span> " +
        esc(e.message) + "</div>").join("");
    box.innerHTML =
      '<div class="panel"><div class="panel-head"><div class="panel-title">操作审计</div></div>' +
        '<div class="audit-list">' + (rows || '<p class="hint" style="padding:10px">暂无记录</p>') + "</div></div>";
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

async function loadGodDashboard() {
  const box = $("#god-dashboard");
  box.innerHTML = '<p class="hint">加载中…</p>';
  try {
    const d = await api("/api/god/dashboard");
    const c = d.center || {};
    const trend = (d.user_trend || []).map((t) =>
      '<div class="audit-row"><span class="tag">' + esc(t.day) + "</span> 新增 " + t.count + " 用户</div>").join("");
    const byInst = Object.keys(c.by_instance || {}).map((iid) => {
      const kinds = c.by_instance[iid];
      return '<div class="audit-row"><b class="mono">' + esc(iid) + "</b> · " +
        Object.keys(kinds).map((k) => esc(k) + " " + kinds[k]).join(" / ") + "</div>";
    }).join("");
    const top = (d.top_logins || []).map((t) =>
      '<div class="audit-row">' + esc(t.username) + " · 登录 " + t.count + " 次</div>").join("");
    box.innerHTML =
      '<div class="god-kpis">' + godRow("注册用户", d.user_count) + godRow("汇总实例", c.instances || 0) + "</div>" +
      '<div class="god-grid">' +
        '<div class="panel"><div class="panel-head"><div class="panel-title">注册趋势</div></div>' + (trend || '<p class="hint" style="padding:10px">暂无</p>') + "</div>" +
        '<div class="panel"><div class="panel-head"><div class="panel-title">各实例上报</div></div>' + (byInst || '<p class="hint" style="padding:10px">暂无上报</p>') + "</div>" +
        '<div class="panel"><div class="panel-head"><div class="panel-title">活跃用户</div></div>' + (top || '<p class="hint" style="padding:10px">暂无</p>') + "</div>" +
      "</div>";
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

$("#god-cloud-manage")?.addEventListener("click", openOfficialManage);

/* ------------------------------------------------------------
   图床管理
   ------------------------------------------------------------ */
async function loadImageView() {
  await Promise.all([loadImageInfo(), loadImageList()]);
}

async function loadImageInfo() {
  const box = $("#image-info-bar");
  if (!box) return;
  try {
    const d = await api("/api/image/info");
    const provider = d.provider === "lsky" ? "兰空图床" : "内置本地图床";
    const okTag = d.configured
      ? '<span class="tag ok">已就绪</span>' : '<span class="tag warn">待配置</span>';
    let extra = d.provider === "local"
      ? `外链前缀：<code class="mono">${esc(d.base_url || "(当前访问域名)")}</code> · 图片 ${d.count || 0} 张 · ${fmtSize(d.total_bytes || 0)}`
      : `接口：<code class="mono">${esc(d.endpoint || "")}</code>`;
    box.innerHTML =
      '<div class="audit-row"><b>后端</b> ' + esc(provider) + " " + okTag +
      " · 单图上限 " + (d.max_mb || 8) + " MB</div>" +
      '<div class="audit-row">' + extra + "</div>";
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

function fmtSize(n) {
  if (!n) return "0 B";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(1) + " MB";
}

async function loadImageList() {
  const box = $("#image-list");
  if (!box) return;
  try {
    const d = await api("/api/image/list?limit=120");
    const items = d.items || [];
    if (!items.length) {
      box.innerHTML = '<p class="hint" style="padding:16px">暂无图片。点右上角「上传图片」或「URL 转存」。</p>';
      return;
    }
    box.innerHTML = items.map((it) =>
      '<div class="panel-row" style="display:flex;align-items:center;gap:12px;padding:8px 16px">' +
        '<img src="' + esc(it.url) + '" loading="lazy" style="width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--border,#ddd)" alt="">' +
        '<div style="flex:1;min-width:0">' +
          '<div class="mono" style="font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(it.url) + "</div>" +
          '<div class="hint" style="font-size:11px">' + esc(it.ext.toUpperCase()) + " · " + fmtSize(it.size) + " · " + esc(fmtTs(it.created)) + "</div>" +
        "</div>" +
        '<button class="btn mini ghost btn-copy-img" data-url="' + esc(it.url) + '">复制链接</button>' +
        '<button class="btn mini ghost btn-del-img" data-key="' + esc(it.key) + '">删除</button>' +
      "</div>"
    ).join("");
    $$(".btn-copy-img").forEach((b) => b.addEventListener("click", () => {
      const url = b.dataset.url;
      const full = url.startsWith("http") ? url : location.origin + url;
      (navigator.clipboard?.writeText(full) || Promise.resolve()).then(() => toast("链接已复制", "success"));
    }));
    $$(".btn-del-img").forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("确认删除这张图片？")) return;
      try {
        await api("/api/image/" + encodeURIComponent(b.dataset.key), { method: "DELETE" });
        toast("已删除", "success");
        loadImageView();
      } catch (e) { toast("删除失败：" + (e.detail || e.message), "error"); }
    }));
  } catch (e) { box.innerHTML = '<p class="hint">加载失败：' + esc(e.detail || e.message) + "</p>"; }
}

$("#btn-image-refresh")?.addEventListener("click", loadImageView);
$("#btn-image-upload")?.addEventListener("click", () => $("#image-file")?.click());
$("#image-file")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const fd = new FormData();
  fd.append("file", file);
  try {
    const r = await api("/api/image/upload", { method: "POST", body: fd });
    toast(r.dedup ? "上传成功（已去重，复用原图）" : "上传成功", "success");
    loadImageView();
  } catch (err) { toast("上传失败：" + (err.detail?.error || err.detail || err.message), "error"); }
  e.target.value = "";
});
$("#btn-image-url")?.addEventListener("click", () => {
  const url = prompt("输入要转存到图床的图片 URL：");
  if (!url) return;
  api("/api/image/upload-url", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) })
    .then((r) => { toast("转存成功：" + r.url, "success"); loadImageView(); })
    .catch((err) => toast("转存失败：" + (err.detail?.error || err.detail || err.message), "error"));
});

/* ------------------------------------------------------------
   初始化
   ------------------------------------------------------------ */
// 官方管理员识别：解锁才显示"上帝模式"入口；普通注册用户完全看不到。
async function checkOfficialNav() {
  try {
    const st = await api("/api/official/status");
    _officialState = st;
    const show = !!st.unlocked;
    const nav = $("#nav-god");
    const label = $("#god-nav-label");
    if (nav) nav.hidden = !show;
    if (label) label.hidden = !show;
  } catch (e) { /* 非官方端或接口异常：保持隐藏 */ }
}

loadStatus();
setInterval(loadStatus, 5000);
checkOfficialNav();
connectLive();

/* ------------------------------------------------------------
   配色主题切换（4 套液态玻璃配色，localStorage 持久化）
   ------------------------------------------------------------ */
const THEMES = [
  { id: "calm",  name: "克制蓝",   desc: "深空蓝 + 蓝青紫，最稳耐看",   sw: ["#070b14", "#6ea8ff", "#4fd8ff"] },
  { id: "crisp", name: "通透白",   desc: "亮玻璃 + 强高光，苹果原生感", sw: ["#0e1420", "#8ab4ff", "#7ee8ff"] },
  { id: "neon",  name: "霓虹赛博", desc: "近黑底 + 青紫撞色，最赛博",   sw: ["#05060c", "#7b5cff", "#00f0ff"] },
  { id: "mint",  name: "极夜青",   desc: "深墨绿 + 单色青，冷静护眼",   sw: ["#050d0c", "#4fd8ff", "#3fe0c0"] },
  { id: "aurora", name: "极光 ✦",  desc: "浅紫粉青渐变 + 白色玻璃（借鉴呆呆面板）", sw: ["#f5f3ff", "#a78bfa", "#22d3ee"] },
];
const THEME_KEY = "mybot_theme";

function applyTheme(id) {
  const t = THEMES.find(x => x.id === id) || THEMES[0];
  document.documentElement.setAttribute("data-theme", t.id);
  try { localStorage.setItem(THEME_KEY, t.id); } catch (e) {}
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", t.sw[0]);
}

function openThemePicker() {
  const cur = document.documentElement.getAttribute("data-theme") || "calm";
  const cards = THEMES.map(t =>
    '<button class="theme-card' + (t.id === cur ? " on" : "") + '" data-theme-id="' + t.id + '">' +
      '<div class="tc-top">' + t.name + '<span class="tc-sw">' +
        t.sw.map(c => '<i style="background:' + c + '"></i>').join("") + '</span></div>' +
      '<div class="tc-desc">' + t.desc + '</div>' +
    '</button>'
  ).join("");
  openModal({
    title: "切换配色主题",
    body: '<div class="desc">五套主题共用同一套液态玻璃材质，只是配色不同。选择后立即生效并记住你的偏好。</div>' +
          '<div class="theme-grid">' + cards + '</div>',
    footer: '<button class="btn" id="theme-close">关闭</button>',
  });
  $("#theme-close")?.addEventListener("click", closeModal);
  document.querySelectorAll(".theme-card").forEach(el => {
    el.addEventListener("click", () => {
      applyTheme(el.dataset.themeId);
      document.querySelectorAll(".theme-card").forEach(x => x.classList.remove("on"));
      el.classList.add("on");
      toast("已切换到「" + THEMES.find(t => t.id === el.dataset.themeId).name + "」", "success");
    });
  });
}

// 页面加载时立刻应用（尽早，避免闪白）
(function initTheme() {
  let saved = "calm";
  try { saved = localStorage.getItem(THEME_KEY) || "calm"; } catch (e) {}
  applyTheme(saved);
})();

$("#btn-theme-top")?.addEventListener("click", openThemePicker);
