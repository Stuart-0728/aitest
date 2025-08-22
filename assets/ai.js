(function () {
  const DEFAULT_ENDPOINT = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';
  const DEFAULT_MODEL = 'deepseek-v3-250324';
  // 注意：仅用于本地测试演示。生产环境请放到服务端代理，或通过环境变量注入。
  const DEFAULT_KEY = (typeof window !== 'undefined' && window.DEEPSEEK_API_KEY) || '5d279090-d1a3-4c6e-b0c0-8ad4c8a71deb';

  class DeepseekClient {
    constructor(opts = {}) {
      this.endpoint = opts.endpoint || DEFAULT_ENDPOINT;
      this.model = opts.model || DEFAULT_MODEL;
      this.apiKey = opts.apiKey || DEFAULT_KEY;
      this.system = opts.system || '你是物理实验助手，请用简体中文，分步骤清晰说明，必要时给出近似公式与操作建议。';
      this.extraHeaders = opts.headers || {};
    }

    async chat(messages, options = {}) {
      const body = {
        model: this.model,
        messages: messages,
        stream: false
      };
      const headers = Object.assign(
        {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + this.apiKey
        },
        this.extraHeaders
      );
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: options.signal
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error('AI 请求失败: ' + res.status + ' ' + text);
      }
      const data = await res.json();
      // 兼容 OpenAI/Ark 风格
      const content =
        data?.choices?.[0]?.message?.content ??
        data?.choices?.[0]?.delta?.content ??
        '';
      return String(content || '').trim();
    }
  }

  function voicesReady() {
    return new Promise((resolve) => {
      const have = speechSynthesis.getVoices();
      if (have && have.length) return resolve(have);
      speechSynthesis.onvoiceschanged = () => resolve(speechSynthesis.getVoices());
      // 保险：若浏览器没有触发事件，1s 后也返回
      setTimeout(() => resolve(speechSynthesis.getVoices()), 1000);
    });
  }

  async function speak(text, opts = {}) {
    if (!('speechSynthesis' in window)) return false;
    if (!text) return false;
    const { lang = 'zh-CN', rate = 1, pitch = 1, volume = 1, voiceName } = opts;
    await voicesReady();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = rate;
    u.pitch = pitch;
    u.volume = volume;

    const vs = speechSynthesis.getVoices();
    let target = null;
    if (voiceName) {
      target = vs.find(v => v.name === voiceName);
    }
    if (!target) {
      target = vs.find(v => (v.lang || '').toLowerCase().startsWith('zh')) || vs[0];
    }
    if (target) u.voice = target;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
    return true;
  }

  function stopSpeak() {
    if ('speechSynthesis' in window) {
      speechSynthesis.cancel();
    }
  }

  function startSTT(options = {}) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;
    const {
      lang = 'zh-CN',
      interimResults = false,
      continuous = false,
      onResult,
      onStart,
      onEnd,
      onError
    } = options;

    const rec = new SR();
    rec.lang = lang;
    rec.interimResults = interimResults;
    rec.continuous = continuous;

    rec.onstart = () => onStart && onStart();
    rec.onend = () => onEnd && onEnd();
    rec.onerror = (e) => onError && onError(e);
    rec.onresult = (ev) => {
      let finalText = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (res.isFinal) {
          finalText += res[0].transcript;
        } else if (interimResults) {
          finalText += res[0].transcript;
        }
      }
      if (finalText && onResult) onResult(finalText);
    };

    try {
      rec.start();
    } catch (e) {
      // 某些浏览器重复 start 会抛错
    }

    return {
      stop: () => {
        try { rec.stop(); } catch (e) {}
      }
    };
  }

  window.AIClient = { DeepseekClient };
  window.AIUtils = { speak, stopSpeak, startSTT, voicesReady };
})();