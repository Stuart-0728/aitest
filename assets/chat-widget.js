(function () {
  let mounted = false;
  let panel, fab, body, input, sendBtn, micBtn, ttsToggle;
  let client = null;
  let autoTTS = true;
  let sttController = null;
  let micStream = null;
  // Suggest 去抖/去重
  let lastSuggestAt = 0;
  let lastSuggestText = '';
  let suggestToast = null;

  const defaultOptions = {
    apiKey: null,
    endpoint: null,
    model: null,
    systemPrompt: '你是物理实验助手，请用简体中文回答，条理清晰、步骤明确，结合实验数据给出结论与建议。',
    tts: true,
    stt: true,
    title: 'AI 实验助手',
    greeting: '你好！我是你的物理实验 AI 助手，有什么想问我的吗？',
    contextProvider: null
  };

  function el(tag, attrs = {}, children = []) {
    const e = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => {
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v);
    });
    children.forEach((c) => e.appendChild(c));
    return e;
  }

  function renderMarkdown(src) {
    const esc = (s) => s.replace(/[&<>"']/g, c => ({'&':'&','<':'<','>':'>','"':'"',"'":'&#39;'}[c]));
    let s = esc(String(src || ''));
    // fenced code blocks
    s = s.replace(/```([\s\S]*?)```/g, (_, code) => '<pre><code>' + code.replace(/\n/g, '<br/>') + '</code></pre>');
    // inline code
    s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
    // headings
    s = s.replace(/^###### (.*)$/gm, '<h6>$1</h6>')
         .replace(/^##### (.*)$/gm, '<h5>$1</h5>')
         .replace(/^#### (.*)$/gm, '<h4>$1</h4>')
         .replace(/^### (.*)$/gm, '<h3>$1</h3>')
         .replace(/^## (.*)$/gm, '<h2>$1</h2>')
         .replace(/^# (.*)$/gm, '<h1>$1</h1>');
    // bold & italic
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
         .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    // links
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    // lists (naive)
    s = s.replace(/^(?:-|\*) (.*)$/gm, '<li>$1</li>');
    s = s.replace(/(?:<li>.*<\/li>\n?)+/g, m => '<ul>' + m.replace(/\n/g,'') + '</ul>');
    // line breaks
    s = s.replace(/\n/g, '<br/>');
    return s;
  }

  function addMessage(role, text) {
    const div = el('div', { class: 'cb-msg ' + (role === 'user' ? 'user' : 'bot') });
    div.innerHTML = renderMarkdown(text);
    body.appendChild(div);
    body.scrollTop = body.scrollHeight;
    return div;
  }

  function setLoading(loading) {
    sendBtn.disabled = loading;
    micBtn.disabled = loading && !sttController;
    if (loading) {
      sendBtn.classList.add('secondary');
      sendBtn.textContent = '发送中…';
    } else {
      sendBtn.classList.remove('secondary');
      sendBtn.textContent = '发送';
    }
  }

  async function send() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    addMessage('user', text);

    // 实验上下文
    let ctx = null;
    try {
      if (typeof client.options?.contextProvider === 'function') {
        ctx = client.options.contextProvider();
      } else if (typeof window.getExperimentContext === 'function') {
        ctx = window.getExperimentContext();
      }
    } catch (_) {}

    const msgs = [
      { role: 'system', content: client.system },
      ...(ctx ? [{ role: 'system', content: '实验上下文：' + JSON.stringify(ctx) }] : []),
      { role: 'user', content: text }
    ];

    setLoading(true);
    try {
      const ans = await client.chat(msgs);
      const m = addMessage('assistant', ans);
      if (autoTTS && isPanelOpen()) {
        AIUtils.speak(ans, { lang: 'zh-CN', rate: 1 });
      }
      return m;
    } catch (e) {
      addMessage('assistant', '请求失败：' + (e.message || e));
    } finally {
      setLoading(false);
    }
  }

  function togglePanel() {
    const shown = panel.style.display !== 'none';
    if (!shown) {
      panel.style.display = 'flex';
      panel.style.opacity = '0';
      panel.style.transform = 'translateY(12px)';
      requestAnimationFrame(() => {
        panel.style.opacity = '1';
        panel.style.transform = 'translateY(0)';
      });
    } else {
      panel.style.opacity = '0';
      panel.style.transform = 'translateY(12px)';
      setTimeout(() => { panel.style.display = 'none'; }, 180);
    }
  }
  function isPanelOpen() {
    return panel && panel.style.display !== 'none';
  }

  function mountUI(opts) {
    fab = el('button', { class: 'cb-chat-fab', title: 'AI 实验助手' });
    fab.innerHTML = '<span style="font-weight:800;font-style:italic;">AI</span>';
    fab.addEventListener('click', togglePanel);

    panel = el('div', { class: 'cb-chat-panel' });
    // 固定面板高度与布局（内联，避免依赖全局 CSS 未生效）
    panel.style.maxHeight = '800px';
    panel.style.minHeight = '360px';
    panel.style.height = '60vh';
    panel.style.flexDirection = 'column';

    // 全站样式增强：隐藏顶部导航（仅保留标题）+ 聊天动画与 Markdown 呈现样式
    try {
      const s = document.createElement('style');
      s.textContent = [
        '.topbar nav{display:none !important}',
        '.cb-chat-panel{transition:opacity .18s ease, transform .18s ease}',
        '.cb-msg.bot pre{background:rgba(255,255,255,0.06);padding:8px;border-radius:8px;overflow:auto}',
        '.cb-msg.bot code{background:rgba(255,255,255,0.08);padding:2px 4px;border-radius:4px}',
        '.cb-toast{position:fixed;right:94px;bottom:94px;max-width:320px;background:rgba(0,0,0,0.78);color:#fff;padding:10px 12px;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,0.3);opacity:0;transform:translateY(8px);transition:opacity .18s ease, transform .18s ease;z-index:9999}',
        '.cb-toast.show{opacity:1;transform:translateY(0)}',
        '.cb-toast button{margin-left:8px}',
        '.cb-mic-on{animation:cbPulse 1s ease-in-out infinite alternate}',
        '@keyframes cbPulse{from{filter:brightness(1)}to{filter:brightness(1.5)}}'
      ].join('');
      document.head.appendChild(s);
    } catch (e) {}

    const head = el('div', { class: 'cb-chat-head' });
    const htitle = el('div', { style: 'display:flex;gap:8px;align-items:center;' });
    const chip = el('span', { class: 'cb-chip', text: opts.title || 'AI 实验助手' });
    const ttsLabel = el('label', { class: 'cb-chip', title: '语音播报开关' });
    ttsToggle = el('input', { type: 'checkbox', style: 'margin-right:6px;' });
    ttsToggle.checked = !!opts.tts;
    autoTTS = ttsToggle.checked;
    ttsLabel.appendChild(ttsToggle);
    ttsLabel.appendChild(document.createTextNode('播报'));
    htitle.appendChild(chip);
    htitle.appendChild(ttsLabel);

    const closeBtn = el('button', { class: 'btn secondary' });
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => { panel.style.display = 'none'; });

    head.appendChild(htitle);
    head.appendChild(closeBtn);

    body = el('div', { class: 'cb-chat-body' });
    body.style.flex = '1';
    body.style.overflowY = 'auto';

    const inputWrap = el('div', { class: 'cb-chat-input' });
    input = el('textarea', { placeholder: '向 AI 提问…（可用语音输入）' });
    micBtn = el('button', { class: 'btn secondary', title: '语音输入' });
    micBtn.textContent = '🎤';
    sendBtn = el('button', { class: 'btn' });
    sendBtn.textContent = '发送';

    inputWrap.appendChild(input);
    inputWrap.appendChild(micBtn);
    inputWrap.appendChild(sendBtn);

    panel.appendChild(head);
    panel.appendChild(body);
    panel.appendChild(inputWrap);

    document.body.appendChild(fab);
    document.body.appendChild(panel);

    panel.style.display = 'none';

    ttsToggle.addEventListener('change', () => {
      autoTTS = ttsToggle.checked;
      if (!autoTTS) AIUtils.stopSpeak();
    });
    sendBtn.addEventListener('click', send);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault(); send();
      }
    });

    if (opts.stt) {
      const webSpeech = ('webkitSpeechRecognition' in window) || ('SpeechRecognition' in window);
      const hasAIUtils = (typeof AIUtils !== 'undefined' && typeof AIUtils.startSTT === 'function');
      if (!webSpeech) {
        micBtn.title = '当前浏览器不支持语音识别（建议使用 Chrome，且需 https 或 localhost）';
        micBtn.addEventListener('click', async () => {
          try {
            if (!micStream && navigator.mediaDevices?.getUserMedia) {
              micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            }
          } catch (e) {}
          alert('当前浏览器不支持 Web Speech 语音识别。请使用 Chrome，或在 AIUtils.startSTT 提供替代实现。');
        });
      } else {
        // 原生 Web Speech 兜底
        const startNativeSTT = () => {
          const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
          const rec = new SR();
          rec.lang = 'zh-CN';
          rec.interimResults = true;
          rec.continuous = true;
          rec.onstart = () => { micBtn.textContent = '🛑'; micBtn.classList.add('cb-mic-on'); };
          rec.onend = () => { micBtn.textContent = '🎤'; micBtn.classList.remove('cb-mic-on'); sttController = null; };
          rec.onerror = () => { micBtn.textContent = '🎤'; micBtn.classList.remove('cb-mic-on'); sttController = null; };
          rec.onresult = (e) => {
            const txt = Array.from(e.results).map(r => r[0].transcript).join('');
            input.value = txt;
          };
          rec.start();
          return { stop: () => rec.stop() };
        };
        micBtn.addEventListener('click', async () => {
          if (sttController) {
            sttController.stop();
            sttController = null;
            micBtn.textContent = '🎤';
            micBtn.classList.remove('cb-mic-on');
            return;
          }
          try {
            if (!micStream && navigator.mediaDevices?.getUserMedia) {
              micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            }
          } catch (e) {}
          sttController = hasAIUtils ? AIUtils.startSTT({
            lang: 'zh-CN',
            interimResults: true,
            continuous: true,
            onStart: () => { micBtn.textContent = '🛑'; micBtn.classList.add('cb-mic-on'); },
            onEnd: () => { micBtn.textContent = '🎤'; micBtn.classList.remove('cb-mic-on'); sttController = null; },
            onResult: (txt) => { input.value = txt; try { input.focus(); input.selectionStart = input.selectionEnd = input.value.length; } catch(e) {} },
            onError: () => { micBtn.textContent = '🎤'; micBtn.classList.remove('cb-mic-on'); sttController = null; }
          }) : startNativeSTT();
        });
      }
    } else {
      micBtn.style.display = 'none';
    }
  }

  function init(options = {}) {
    if (mounted) return;
    const opts = Object.assign({}, defaultOptions, options);

    client = new AIClient.DeepseekClient({
      apiKey: opts.apiKey || undefined,
      endpoint: opts.endpoint || undefined,
      model: opts.model || undefined,
      system: opts.systemPrompt || defaultOptions.systemPrompt
    });

    mountUI(opts);
    // 首条自动问候（仅在面板已打开且允许播报时朗读）
    const greet = (opts.greeting || defaultOptions.greeting);
    // 记录 opts 以便 send() 访问 contextProvider
    client.options = { contextProvider: opts.contextProvider || null };
    if (greet) {
      addMessage('assistant', greet);
      if (autoTTS && isPanelOpen()) {
        try { AIUtils.speak(greet, { lang: 'zh-CN', rate: 1 }); } catch(e) {}
      }
    }
    mounted = true;
  }

  function suggest(text, payload) {
    try {
      const now = Date.now();
      const COOLDOWN = 4000; // 4s 冷却
      const DEDUP_MS = 15000; // 15s 内相同文案不重复
      // 若已有提示在显示或处于冷却期，或短期内相同文本，则忽略
      if ((suggestToast && document.body.contains(suggestToast)) ||
          (now - lastSuggestAt < COOLDOWN) ||
          (text && text === lastSuggestText && now - lastSuggestAt < DEDUP_MS)) {
        return;
      }

      lastSuggestAt = now;
      lastSuggestText = String(text || '');

      const toast = document.createElement('div');
      suggestToast = toast;
      toast.className = 'cb-toast';
      toast.innerHTML = renderMarkdown(text) + ' <button class="btn secondary" style="padding:2px 6px;">填入</button>';
      document.body.appendChild(toast);
      requestAnimationFrame(()=> toast.classList.add('show'));
      const btn = toast.querySelector('button');

      function dispatchInputEvents(el) {
        try { el.dispatchEvent(new Event('input', { bubbles: true })); } catch(_) {}
        try { el.dispatchEvent(new Event('change', { bubbles: true })); } catch(_) {}
      }
      function defaultFill(obj) {
        if (!obj || typeof obj !== 'object') return false;
        let ok = false;
        Object.keys(obj).forEach((key) => {
          const spec = obj[key];
          const control = document.getElementById(key) || document.querySelector(`[name="${key}"]`);
          if (!control) return;
          let nextVal;
          if (spec && typeof spec === 'object' && Object.prototype.hasOwnProperty.call(spec, 'delta')) {
            const base = parseFloat(control.value);
            const delta = parseFloat(spec.delta) || 0;
            if (!isNaN(base)) nextVal = base + delta;
          } else {
            nextVal = spec;
          }
          if (typeof nextVal === 'number' && !isNaN(nextVal)) {
            control.value = String(nextVal);
            dispatchInputEvents(control);
            ok = true;
          } else if (typeof nextVal === 'string') {
            control.value = nextVal;
            dispatchInputEvents(control);
            ok = true;
          } else if (typeof nextVal === 'boolean') {
            try { control.checked = !!nextVal; } catch(_) {}
            dispatchInputEvents(control);
            ok = true;
          }
        });
        return ok;
      }

      btn.addEventListener('click', ()=> {
        try {
          let handled = false;
          if (typeof window.onChatWidgetFill === 'function') {
            window.onChatWidgetFill(payload || {});
            handled = true;
          } else if (payload && typeof payload === 'object') {
            handled = defaultFill(payload);
          }
          if (!handled) {
            alert('此页面未实现参数填入或未提供可用参数。');
          }
        } catch (_) {
          alert('参数填入失败，请手动调整。');
        }
        toast.classList.remove('show');
        setTimeout(()=> { if (suggestToast === toast) suggestToast = null; toast.remove(); }, 200);
      });

      setTimeout(()=> {
        toast.classList.remove('show');
        setTimeout(()=> { if (suggestToast === toast) suggestToast = null; toast.remove(); }, 200);
      }, 5000);
    } catch (_) {}
  }

  window.ChatWidget = { init, suggest };
})();
