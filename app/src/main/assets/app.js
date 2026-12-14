(function () {
  'use strict';

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var Native = window.Android || null;

  function nGet(k) { try { return Native ? Native.get(k) : (localStorage.getItem(k) || ''); } catch (e) { return ''; } }
  function nSet(k, v) { try { if (Native) Native.set(k, v); else localStorage.setItem(k, v); } catch (e) {} }

  function loadJSON(k, d) {
    var raw = nGet(k);
    if (!raw) return d;
    try { return JSON.parse(raw); } catch (e) { return d; }
  }
  function saveJSON(k, v) { nSet(k, JSON.stringify(v)); }

  var K_CONV = 'wukong_convs', K_USER = 'wukong_user', K_MODEL = 'wukong_model', K_GROK = 'wukong_grok';

  // Pollinations 免费接口：两个“模式”共用一个免费模型，高级模式附带深度思考指令
  var MODELS = {
    'standard': { api: 'openai-fast', name: 'Pollinations 标准', mode: '标准', modeKey: 'standard' },
    'deep': { api: 'openai-fast', name: 'Pollinations 深度思考', mode: '高级', modeKey: 'pro' },
    'grok': { api: 'grok-4', name: 'Grok', mode: 'Grok', modeKey: 'standard' }
  };

  // Grok（xAI 官方或中转）：Key 只存在本机，不写进安装包
  var grokCfg = loadJSON(K_GROK, { url: 'https://api.x.ai/v1/chat/completions', key: '', model: 'grok-4' });

  var SYSTEM_PROMPT =
    '你是「悟空」，一个装在手机里的 AI 工作助手，擅长写作、分析、设计思路、财务与办公场景。' +
    '回答使用简体中文，结构清晰，必要时用 Markdown 小标题和列表，不要写多余的开场白。' +
    '不要自称是某个具体的大模型，除非用户直接询问底层模型。';

  var DEEP_PROMPT =
    '本次请先拆解问题：列出你考虑的关键点与判断依据，再给出结论和可执行建议。' +
    '分析过程要简洁，不要把思考过程写成大段独白。';

  var state = {
    convs: loadJSON(K_CONV, []),
    user: loadJSON(K_USER, null),
    model: MODELS[nGet(K_MODEL)] ? nGet(K_MODEL) : 'standard',
    activeId: null,
    view: 'home',
    attach: { home: '', chat: '' },
    streaming: false,
    loginPending: null,
    qrSeed: 0,
    qrTimers: []
  };

  var streams = {};
  var uidN = 0;
  function uid() { uidN++; return 'm' + Date.now().toString(36) + uidN.toString(36); }

  /* ------------------------------------------------------------------ */
  /* 工具                                                                */
  /* ------------------------------------------------------------------ */
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function mdToHtml(src) {
    var s = escapeHtml(src);
    var blocks = [];
    s = s.replace(/```([\s\S]*?)```/g, function (m, code) {
      blocks.push('<pre><code>' + code.replace(/^\n+|\n+$/g, '') + '</code></pre>');
      return '\u0000B' + (blocks.length - 1) + '\u0000';
    });
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.split('\n').map(function (line) {
      if (/^\s*#{1,6}\s+/.test(line)) {
        return '<h4>' + line.replace(/^\s*#{1,6}\s+/, '') + '</h4>';
      }
      if (/^\s*[-*•]\s+/.test(line)) {
        return '<li>' + line.replace(/^\s*[-*•]\s+/, '') + '</li>';
      }
      return line;
    }).join('\n');
    s = s.replace(/(?:<li>[\s\S]*?<\/li>\n?)+/g, function (m) { return '<ul>' + m.replace(/\n/g, '') + '</ul>'; });
    s = s.replace(/\n/g, '<br>');
    s = s.replace(/\u0000B(\d+)\u0000/g, function (m, i) { return blocks[+i]; });
    return s;
  }

  function fmtTime(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  function toast(msg) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._tm);
    t._tm = setTimeout(function () { t.classList.remove('show'); }, 1800);
  }

  function persist() {
    state.convs.forEach(function (c) {
      if (c.messages && c.messages.length > 60) c.messages = c.messages.slice(-60);
    });
    if (state.convs.length > 60) state.convs = state.convs.slice(0, 60);
    saveJSON(K_CONV, state.convs);
  }

  /* ------------------------------------------------------------------ */
  /* 视图切换                                                            */
  /* ------------------------------------------------------------------ */
  function switchView(name) {
    state.view = name;
    $$('.view').forEach(function (v) { v.classList.remove('active'); });
    $('#view-' + name).classList.add('active');
    if (name === 'chat') requestAnimationFrame(scrollToBottom);
  }

  function getConv(id) {
    for (var i = 0; i < state.convs.length; i++) if (state.convs[i].id === id) return state.convs[i];
    return null;
  }

  function createConv() {
    var c = { id: 'c' + Date.now().toString(36) + Math.floor(Math.random() * 999), title: '新对话', messages: [], createdAt: Date.now(), updatedAt: Date.now() };
    state.convs.unshift(c);
    state.activeId = c.id;
    persist();
    return c;
  }

  /* ------------------------------------------------------------------ */
  /* 消息渲染                                                            */
  /* ------------------------------------------------------------------ */
  function buildMsgEl(m, conv) {
    var wrap = document.createElement('div');
    wrap.className = 'msg ' + (m.role === 'user' ? 'user' : 'ai');
    wrap.dataset.id = m.id || '';

    var av = document.createElement('div');
    av.className = 'avatar';
    if (m.role === 'user') {
      av.textContent = '我';
    } else {
      var img = document.createElement('img');
      img.src = 'ai_avatar.png';
      img.alt = '悟空';
      av.appendChild(img);
    }

    var bubble = document.createElement('div');
    bubble.className = 'bubble';
    wrap.appendChild(av);
    wrap.appendChild(bubble);
    fillBubble(bubble, m, !!m._streaming);
    return wrap;
  }

  function fillBubble(bubble, m, streaming) {
    var html = '';
    if (m.role === 'user') {
      if (m.image) html += '<img class="pic" src="' + m.image + '" alt="图片">';
      html += '<div>' + (m.content ? escapeHtml(m.content).replace(/\n/g, '<br>') : '') + '</div>';
      bubble.innerHTML = html;
      return;
    }
    if (m.reasoning) {
      var live = streaming && !m.content;
      html += '<div class="think-head' + (live ? ' live' : '') + '"><span class="dot"></span>' +
        (live ? '深度思考中…' : '已完成深度思考') + '</div>';
      html += '<div class="think">' + escapeHtml(m.reasoning) + '</div>';
    }
    if (m.error) {
      html += '<div class="err">' + escapeHtml(m.error) + '</div>';
      if (m.canRetry) html += '<button class="retry-btn" data-msg="' + m.id + '">重试</button>';
    } else if (m.content) {
      html += '<div class="md">' + mdToHtml(m.content) + '</div>';
    } else if (streaming) {
      html += '<span class="typing"><i></i><i></i><i></i></span>';
    } else if (!m.reasoning) {
      html += '<span style="color:#9AA0AA">…</span>';
    }
    if (streaming && m.content) html += '<span class="cursor"></span>';
    bubble.innerHTML = html;
  }

  function appendMessageEl(m, conv) {
    var el = buildMsgEl(m, conv);
    $('#messages').appendChild(el);
    return el;
  }

  function renderMessages(conv) {
    var box = $('#messages');
    box.innerHTML = '';
    if (!conv) return;
    conv.messages.forEach(function (m) {
      if (m.role === 'assistant' && !m.content && !m.reasoning && !m.error) return;
      box.appendChild(buildMsgEl(m, conv));
    });
    requestAnimationFrame(function () { box.scrollTop = box.scrollHeight; });
  }

  function scrollToBottom(force) {
    var box = $('#messages');
    if (!box) return;
    var gap = box.scrollHeight - box.scrollTop - box.clientHeight;
    if (force || gap < 160) box.scrollTop = box.scrollHeight;
  }

  function openChat(id) {
    var conv = getConv(id);
    if (!conv) return;
    state.activeId = id;
    $('#chat-title').textContent = conv.title || '新对话';
    renderMessages(conv);
    switchView('chat');
  }

  function goHome() {
    state.activeId = null;
    switchView('home');
    setTimeout(function () { $('#view-home').scrollTop = 0; }, 10);
  }

  /* ------------------------------------------------------------------ */
  /* 发送 + 流式接收                                                      */
  /* ------------------------------------------------------------------ */
  function buildApiMessages(conv) {
    var out = [{ role: 'system', content: SYSTEM_PROMPT }];
    var list = conv.messages.filter(function (m) {
      return !(m.role === 'assistant' && !m.content);
    });
    list = list.slice(-24);
    list.forEach(function (m) {
      if (m.role === 'user') {
        out.push({ role: 'user', content: m.content || '（空消息）' });
      } else if (m.role === 'assistant') {
        out.push({ role: 'assistant', content: m.content });
      }
    });
    return out;
  }

  function setBusy(busy) {
    state.streaming = busy;
    ['home', 'chat'].forEach(function (v) {
      var b = $('#btn-send-' + v);
      if (b) b.classList.toggle('busy', busy);
    });
  }

  function submit(view) {
    var ta = $('#input-' + view);
    var text = (ta.value || '').trim();
    var img = state.attach[view] || '';
    if (!text && !img) return;
    if (state.streaming) { toast('悟空还在回答，稍等一下'); return; }

    var conv = state.activeId ? getConv(state.activeId) : null;
    if (!conv) conv = createConv();

    var msg = { id: uid(), role: 'user', content: text, image: img, ts: Date.now() };
    conv.messages.push(msg);
    if (!conv.title || conv.title === '新对话') conv.title = (text || '图片解读').slice(0, 20);
    conv.updatedAt = Date.now();
    persist();

    clearComposer(view, true);
    openChat(conv.id);
    requestAI(conv);
  }

  function requestAI(conv) {
    var assistant = { id: uid(), role: 'assistant', content: '', reasoning: '', ts: Date.now(), _streaming: true, canRetry: false };
    conv.messages.push(assistant);

    var el = appendMessageEl(assistant, conv);
    scrollToBottom(true);
    setBusy(true);

    var cfg = MODELS[state.model] || MODELS.standard;
    var apiMsgs = buildApiMessages(conv);
    var body = { model: cfg.api, messages: apiMsgs, stream: true, max_tokens: 4096 };
    if (state.model === 'deep') {
      apiMsgs[0].content = apiMsgs[0].content + DEEP_PROMPT;
      body.reasoning_effort = 'high';
    }

    streams[assistant.id] = { conv: conv, msg: assistant, el: el };

    if (Native && Native.chat) {
      try {
        var pkt = { id: assistant.id, body: body };
        if (state.model === 'grok') {
          body.model = grokCfg.model || 'grok-4';
          pkt.url = grokCfg.url;
          pkt.key = grokCfg.key;
        }
        Native.chat(JSON.stringify(pkt));
      } catch (e) {
        failStream(assistant.id, '调用本地接口失败：' + e.message);
      }
    } else {
      demoTick(assistant.id, textOf(conv));
    }
  }

  function textOf(conv) {
    for (var i = conv.messages.length - 1; i >= 0; i--) {
      if (conv.messages[i].role === 'user') return conv.messages[i].content || '（图片）';
    }
    return '';
  }

  function humanError(msg) {
    if (!msg) return '网络异常，请稍后再试';
    if (/FREE_LIMIT|Free limit reached/i.test(msg)) {
      var m = /Retry after (\d+)/.exec(msg);
      return '免费额度限速：每 45 秒可提问 1 次' + (m ? '，请等 ' + m[1] + ' 秒后点重试' : '，稍后点重试');
    }
    if (/413|PAYLOAD_TOO_LARGE|Prompt too long/i.test(msg)) return '这段话太长了，删减一些再发';
    if (/Failed to fetch|NetworkError|timed out|timeout/i.test(msg)) return '网络不太稳定，检查一下连接再点重试';
    if (/HTTP 5\d\d/.test(msg)) return '服务端开小差了，稍后点重试';
    return msg;
  }

  function failStream(id, msg) {
    var s = streams[id];
    if (!s) return;
    s.msg._streaming = false;
    s.msg.error = humanError(msg);
    s.msg.canRetry = true;
    fillBubble(s.el.querySelector('.bubble'), s.msg, false);
    setBusy(false);
    scrollToBottom();
    delete streams[id];
  }

  function finishStream(id) {
    var s = streams[id];
    if (!s) return;
    s.msg._streaming = false;
    s.msg.ts = Date.now();
    s.conv.updatedAt = Date.now();
    fillBubble(s.el.querySelector('.bubble'), s.msg, false);
    persist();
    setBusy(false);
    scrollToBottom();
    delete streams[id];
  }

  // 浏览器预览用的假流式
  function demoTick(id, q) {
    var s = streams[id];
    if (!s) return;
    var demo = '收到你的问题：**' + q.slice(0, 30) + '**\n\n当前运行在预览环境，安卓端会通过原生接口调用 Pollinations 免费模型实时返回。\n\n- 标准 / 高级两种模式\n- 无需 API Key\n- 对话自动保存在本机';
    var i = 0;
    var timer = setInterval(function () {
      if (!streams[id]) { clearInterval(timer); return; }
      s.msg.content += demo.slice(i, i + 3);
      i += 3;
      fillBubble(s.el.querySelector('.bubble'), s.msg, true);
      scrollToBottom();
      if (i >= demo.length) { clearInterval(timer); finishStream(id); }
    }, 16);
  }

  /* 失败重试 */
  document.getElementById('messages').addEventListener('click', function (e) {
    var b = e.target && e.target.closest ? e.target.closest('.retry-btn') : null;
    if (!b) return;
    var mid = b.getAttribute('data-msg');
    var conv = null, idx = -1;
    state.convs.forEach(function (c) {
      for (var i = 0; i < c.messages.length; i++) {
        if (c.messages[i].id === mid) { conv = c; idx = i; break; }
      }
    });
    if (!conv || idx < 0) return;
    if (state.streaming) { toast('悟空还在回答，稍等一下'); return; }
    conv.messages.splice(idx, 1);
    var el = b.closest('.msg');
    if (el) el.parentNode.removeChild(el);
    persist();
    requestAI(conv);
  });

  /* 原生回调 */
  window.__bridge = {
    onDelta: function (id, text) {
      var s = streams[id];
      if (!s) return;
      s.msg.content += text;
      fillBubble(s.el.querySelector('.bubble'), s.msg, true);
      scrollToBottom();
    },
    onReason: function (id, text) {
      var s = streams[id];
      if (!s) return;
      s.msg.reasoning += text;
      fillBubble(s.el.querySelector('.bubble'), s.msg, true);
      scrollToBottom();
    },
    onDone: function (id) { finishStream(id); },
    onError: function (id, msg) { failStream(id, msg); },
    onImage: function (dataUrl) {
      var v = state.view;
      state.attach[v] = dataUrl;
      var bar = $('#attach-' + v);
      if (bar) {
        bar.querySelector('.attach-thumb').src = dataUrl;
        bar.hidden = false;
      }
    },
    onImageError: function () { toast('读取图片失败，换一张试试'); }
  };

  /* ------------------------------------------------------------------ */
  /* 输入框                                                              */
  /* ------------------------------------------------------------------ */
  function autoGrow(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 132) + 'px';
  }

  function clearComposer(view, clearText) {
    if (clearText) {
      var ta = $('#input-' + view);
      ta.value = '';
      autoGrow(ta);
    }
    state.attach[view] = '';
    var bar = $('#attach-' + view);
    if (bar) { bar.hidden = true; bar.querySelector('.attach-thumb').src = ''; }
    updateSendState(view);
  }

  function updateSendState(view) {
    var ta = $('#input-' + view);
    var btn = $('#btn-send-' + view);
    var has = !!(ta.value || '').trim() || !!state.attach[view];
    btn.classList.toggle('ready', has);
  }

  function initComposer(view) {
    var ta = $('#input-' + view);
    var comp = $('#composer-' + view);

    ta.addEventListener('input', function () { autoGrow(ta); updateSendState(view); });
    ta.addEventListener('focus', function () { comp.classList.add('focused'); setTimeout(function(){ scrollToBottom(); }, 220); });
    ta.addEventListener('blur', function () { comp.classList.remove('focused'); });

    $('#btn-send-' + view).addEventListener('click', function () {
      if (state.streaming) { toast('悟空还在回答，稍等一下'); return; }
      submit(view);
    });
    $('#btn-plus-' + view).addEventListener('click', function () {
      toast('当前免费模型不支持看图，图片解读已关闭');
    });
    $('#btn-bolt-' + view).addEventListener('click', function () { openSheet('#sheet-model'); });
    $('#btn-mode-' + view).addEventListener('click', function () { openSheet('#sheet-mode'); });

    var del = $('#attach-' + view + ' .attach-del');
    if (del) del.addEventListener('click', function () { clearComposer(view, false); });
    updateSendState(view);
  }

  /* ------------------------------------------------------------------ */
  /* 弹层                                                                */
  /* ------------------------------------------------------------------ */
  function openSheet(sel) {
    var m = $(sel);
    m.classList.add('show');
    syncSheet();
  }
  function closeSheets() {
    $$('.sheet-mask').forEach(function (m) { m.classList.remove('show'); });
  }
  function syncSheet() {
    $$('#sheet-model .opt').forEach(function (o) {
      o.classList.toggle('selected', o.dataset.model === state.model);
    });
    var mk = MODELS[state.model].modeKey;
    $$('#sheet-mode .opt').forEach(function (o) {
      o.classList.toggle('selected', o.dataset.mode === mk);
    });
    $$('.mode-text').forEach(function (t) { t.textContent = MODELS[state.model].mode; });
  }

  function setModel(model) {
    if (!MODELS[model]) return;
    state.model = model;
    nSet(K_MODEL, model);
    syncSheet();
    closeSheets();
    var m = MODELS[model];
    toast(m.name === m.mode ? '已切换到 ' + m.name : '已切换到 ' + m.name + '（' + m.mode + '）');
  }

  $$('#sheet-model .opt').forEach(function (o) {
    o.addEventListener('click', function () {
      if (o.dataset.model === 'grok' && !grokCfg.key) { openGrokSheet(); return; }
      setModel(o.dataset.model);
    });
  });

  function openGrokSheet() {
    $('#grok-url').value = grokCfg.url || '';
    $('#grok-model').value = grokCfg.model || 'grok-4';
    $('#grok-key').value = grokCfg.key || '';
    openSheet('#sheet-grok');
  }

  function refreshGrokState() {
    var el = $('#grok-state');
    if (el) el.textContent = grokCfg.key ? '已配置 · ' + (grokCfg.model || 'grok-4') : '填写接口地址与 Key 后可直连 xAI';
  }
  refreshGrokState();

  $('#btn-grok-save').addEventListener('click', function () {
    var url = $('#grok-url').value.trim();
    var key = $('#grok-key').value.trim();
    var model = $('#grok-model').value.trim() || 'grok-4';
    if (!url || !key) { toast('接口地址和 Key 都要填写'); return; }
    grokCfg = { url: url, key: key, model: model };
    nSet(K_GROK, JSON.stringify(grokCfg));
    refreshGrokState();
    setModel('grok');
  });
  $$('#sheet-mode .opt').forEach(function (o) {
    o.addEventListener('click', function () {
      setModel(o.dataset.mode === 'pro' ? 'deep' : 'standard');
    });
  });
  $$('.sheet-mask').forEach(function (m) {
    m.addEventListener('click', function (e) { if (e.target === m) closeSheets(); });
  });

  /* ------------------------------------------------------------------ */
  /* 对话历史                                                            */
  /* ------------------------------------------------------------------ */
  function openDrawer() {
    $('#drawer').classList.add('show');
    $('#drawer-mask').classList.add('show');
    renderConvList();
    renderUser();
  }
  function closeDrawer() {
    $('#drawer').classList.remove('show');
    $('#drawer-mask').classList.remove('show');
  }

  function renderUser() {
    var u = state.user;
    $('.du-name').textContent = u ? (u.name || '悟空用户') : '未登录';
    $('.du-sub').textContent = u ? ('已登录 · ' + (u.type === 'ding' ? '钉钉扫码' : u.type === 'phone' ? '手机号' : '邮箱')) : '点击登录，同步你的对话';
    var b = $('#btn-login-entry');
    b.textContent = u ? '退出' : '登录';
    b.classList.toggle('out', !!u);
    $('.du-avatar').textContent = u ? (u.name || '悟').slice(0, 1).toUpperCase() : '悟';
  }

  function convTimeGroup(ts) {
    var d = new Date(ts), now = new Date();
    var s = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var t = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    if (t >= s) return '今天';
    if (t >= s - 86400000) return '昨天';
    if (t >= s - 86400000 * 7) return '最近 7 天';
    return '更早';
  }

  function renderConvList() {
    var box = $('#conv-list');
    box.innerHTML = '';
    if (!state.convs.length) {
      box.innerHTML = '<div class="empty-tip">还没有对话，去问悟空第一个问题吧</div>';
      return;
    }
    var list = state.convs.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    var lastGroup = '';
    list.forEach(function (c) {
      var g = convTimeGroup(c.updatedAt);
      if (g !== lastGroup) {
        lastGroup = g;
        var gd = document.createElement('div');
        gd.className = 'conv-group';
        gd.textContent = g;
        box.appendChild(gd);
      }
      var item = document.createElement('div');
      item.className = 'conv-item';
      var last = c.messages.filter(function (m) { return m.role === 'assistant' && m.content; }).pop();
      var rawSnip = last ? last.content : (c.messages[0] ? (c.messages[0].content || '图片解读') : '空对话');
      var snip = String(rawSnip).replace(/[*_`#>~]/g, '').replace(/\s+/g, ' ').slice(0, 26);
      item.innerHTML =
        '<div class="conv-ico"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11.8c0 3.7-3.6 6.7-8 6.7-1 0-1.9-.13-2.8-.38L5 20l1.2-3c-1.3-1.2-2.2-2.9-2.2-4.9C4 8.1 7.6 5 12 5s8 3.1 8 6.8z"/></svg></div>' +
        '<div class="conv-main"><div class="conv-name"></div><div class="conv-snip"></div></div>' +
        '<div class="conv-del">×</div>';
      item.querySelector('.conv-name').textContent = c.title || '新对话';
      item.querySelector('.conv-snip').textContent = snip + ' · ' + fmtTime(c.updatedAt);

      item.addEventListener('click', function (e) {
        if (e.target.classList.contains('conv-del')) return;
        if (!state.user) {
          openLogin(function () { closeDrawer(); openChat(c.id); });
          return;
        }
        closeDrawer();
        openChat(c.id);
      });
      item.querySelector('.conv-del').addEventListener('click', function (e) {
        e.stopPropagation();
        state.convs = state.convs.filter(function (x) { return x.id !== c.id; });
        persist();
        renderConvList();
        toast('已删除该对话');
      });
      box.appendChild(item);
    });
  }

  /* ------------------------------------------------------------------ */
  /* 登录                                                                */
  /* ------------------------------------------------------------------ */
  function openLogin(pending) {
    state.loginPending = pending || null;
    $('#login-mask').classList.add('show');
    if ($('.ltab.active').dataset.tab === 'ding') startQR();
  }
  function closeLogin() {
    $('#login-mask').classList.remove('show');
    clearQRTimers();
    state.loginPending = null;
  }

  $$('.ltab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      $$('.ltab').forEach(function (t) { t.classList.remove('active'); });
      tab.classList.add('active');
      $$('.ltab-panel').forEach(function (p) { p.classList.remove('active'); });
      $('.ltab-panel[data-panel="' + tab.dataset.tab + '"]').classList.add('active');
      if (tab.dataset.tab === 'ding') startQR(); else clearQRTimers();
    });
  });

  function doLogin(user) {
    state.user = user;
    saveJSON(K_USER, user);
    renderUser();
    var cb = state.loginPending;
    state.loginPending = null;
    $('#login-mask').classList.remove('show');
    clearQRTimers();
    toast('欢迎，' + user.name);
    if (cb) setTimeout(cb, 120);
  }

  $('#btn-email-login').addEventListener('click', function () {
    var email = ($('#li-email').value || '').trim();
    var pass = ($('#li-pass').value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast('请输入有效的邮箱地址'); return; }
    if (pass.length < 6) { toast('密码至少 6 位'); return; }
    doLogin({ name: email, type: 'email', ts: Date.now() });
  });

  var codeTimer = null;
  $('#btn-get-code').addEventListener('click', function () {
    var phone = ($('#li-phone').value || '').trim();
    if (!/^1\d{10}$/.test(phone)) { toast('请输入 11 位手机号'); return; }
    var btn = this;
    if (btn.disabled) return;
    btn.disabled = true;
    var left = 60;
    btn.textContent = left + 's 后重发';
    nSet('wukong_demo_code', String(Math.floor(100000 + Math.random() * 900000)));
    toast('验证码已发送（演示：任意 6 位）');
    codeTimer = setInterval(function () {
      left--;
      if (left <= 0) {
        clearInterval(codeTimer);
        btn.disabled = false;
        btn.textContent = '获取验证码';
      } else {
        btn.textContent = left + 's 后重发';
      }
    }, 1000);
  });

  $('#btn-phone-login').addEventListener('click', function () {
    var phone = ($('#li-phone').value || '').trim();
    var code = ($('#li-code').value || '').trim();
    if (!/^1\d{10}$/.test(phone)) { toast('请输入 11 位手机号'); return; }
    if (!/^\d{6}$/.test(code)) { toast('请输入 6 位验证码'); return; }
    doLogin({ name: phone.replace(/(\d{3})\d{4}(\d{4})/, '$1****$2'), type: 'phone', ts: Date.now() });
  });

  /* 二维码（本地生成，扫码通道为模拟） */
  var qrLogo = new Image();
  qrLogo.src = 'logo.png';
  qrLogo.onload = function () { if ($('#login-mask').classList.contains('show')) drawQR(); };

  function clearQRTimers() {
    state.qrTimers.forEach(function (t) { clearTimeout(t); });
    state.qrTimers = [];
  }

  function startQR() {
    clearQRTimers();
    state.qrSeed = Math.floor(Math.random() * 999999) + 7;
    $('#qr-loading').classList.remove('hide');
    $('#qr-status').textContent = '正在生成登录二维码…';
    $('#qr-status').classList.remove('ok');
    state.qrTimers.push(setTimeout(function () {
      $('#qr-loading').classList.add('hide');
      drawQR();
      $('#qr-status').textContent = '请使用钉钉 App 扫码登录（有效期 120 秒）';
    }, 550));
    state.qrTimers.push(setTimeout(function () {
      $('#qr-status').textContent = '扫描成功，请在手机上确认…';
    }, 4200));
    state.qrTimers.push(setTimeout(function () {
      $('#qr-status').textContent = '已确认，正在登录…';
      $('#qr-status').classList.add('ok');
    }, 6200));
    state.qrTimers.push(setTimeout(function () {
      doLogin({ name: '钉钉用户_8899', type: 'ding', ts: Date.now() });
    }, 7400));
  }

  function drawQR() {
    var c = $('#qr-canvas');
    if (!c) return;
    var ctx = c.getContext('2d');
    var size = 220, n = 29, cell = Math.floor(size / n), off = Math.floor((size - cell * n) / 2);
    ctx.clearRect(0, 0, size, size);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#111418';

    var seed = state.qrSeed || 12345;
    function rnd() { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }
    function inFinder(x, y) { return (x < 8 && y < 8) || (x >= n - 8 && y < 8) || (x < 8 && y >= n - 8); }

    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (inFinder(x, y)) continue;
        if (x === 6 || y === 6) {
          if ((x + y) % 2 === 0) ctx.fillRect(off + x * cell, off + y * cell, cell, cell);
          continue;
        }
        if (rnd() > 0.52) ctx.fillRect(off + x * cell, off + y * cell, cell, cell);
      }
    }
    function finder(fx, fy) {
      ctx.fillStyle = '#111418';
      ctx.fillRect(off + fx * cell, off + fy * cell, 7 * cell, 7 * cell);
      ctx.fillStyle = '#fff';
      ctx.fillRect(off + (fx + 1) * cell, off + (fy + 1) * cell, 5 * cell, 5 * cell);
      ctx.fillStyle = '#111418';
      ctx.fillRect(off + (fx + 2) * cell, off + (fy + 2) * cell, 3 * cell, 3 * cell);
    }
    finder(0, 0); finder(n - 7, 0); finder(0, n - 7);

    var s = cell * 7, x0 = (size - s) / 2;
    ctx.fillStyle = '#fff';
    ctx.fillRect(x0 - 2, x0 - 2, s + 4, s + 4);
    if (qrLogo.complete && qrLogo.naturalWidth) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, (s - 8) / 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(qrLogo, x0 + 4, x0 + 4, s - 8, s - 8);
      ctx.restore();
    }
  }

  $('#btn-qr-refresh').addEventListener('click', function () { startQR(); });
  $('#btn-qr-demo').addEventListener('click', function () {
    $('#qr-status').textContent = '已确认，正在登录…';
    $('#qr-status').classList.add('ok');
    doLogin({ name: '钉钉用户_8899', type: 'ding', ts: Date.now() });
  });
  $('#btn-login-close').addEventListener('click', closeLogin);
  $('#login-mask').addEventListener('click', function (e) { if (e.target === this) closeLogin(); });

  $('#btn-login-entry').addEventListener('click', function () {
    if (state.user) {
      state.user = null;
      nSet(K_USER, '');
      renderUser();
      toast('已退出登录');
    } else {
      openLogin();
    }
  });

  /* ------------------------------------------------------------------ */
  /* 顶部交互                                                            */
  /* ------------------------------------------------------------------ */
  $('#btn-history').addEventListener('click', openDrawer);
  $('#btn-close-drawer').addEventListener('click', closeDrawer);
  $('#drawer-mask').addEventListener('click', closeDrawer);
  $('#btn-back').addEventListener('click', goHome);
  $('#btn-new-top').addEventListener('click', function () {
    state.activeId = null;
    switchView('home');
    $('#view-home').scrollTop = 0;
    setTimeout(function () { $('#input-home').focus(); }, 120);
  });
  $('#btn-chat-new').addEventListener('click', function () {
    state.activeId = null;
    switchView('home');
    setTimeout(function () { $('#input-home').focus(); }, 120);
  });

  $$('.case-card, .cases-more').forEach(function (el) {
    el.addEventListener('click', function () { toast('精选案例为预览，敬请期待'); });
  });

  /* 返回键 */
  window.__back = function () {
    var sheet = $$('.sheet-mask').filter(function (m) { return m.classList.contains('show'); })[0];
    if (sheet) { closeSheets(); return true; }
    if ($('#login-mask').classList.contains('show')) { closeLogin(); return true; }
    if ($('#drawer').classList.contains('show')) { closeDrawer(); return true; }
    if (state.view === 'chat') { goHome(); return true; }
    return false;
  };

  /* ------------------------------------------------------------------ */
  /* 启动                                                                */
  /* ------------------------------------------------------------------ */
  function boot() {
    initComposer('home');
    initComposer('chat');
    syncSheet();
    renderUser();
    var ta = $('#input-home');
    autoGrow(ta);
    if (state.convs.length === 0) {
      // 首次进入不做任何打扰，保持与参考界面一致
    }
  }

  document.addEventListener('DOMContentLoaded', boot);
  if (document.readyState !== 'loading') boot();
})();
