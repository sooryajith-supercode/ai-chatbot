/**
 * Embeddable AI chatbot widget.
 *
 * Install:
 *   <script src="https://YOUR-API/widget.js" data-bot-key="PUBLIC_KEY" defer></script>
 *
 * Optional attributes:
 *   data-api-url   Override the API base (defaults to the script's origin)
 *   data-open      "true" to open the panel on load
 *
 * Voice (if enabled in the dashboard): a Listen button on each answer, a header
 * toggle that reads every answer aloud, and a mic button to ask by voice
 * where the browser supports speech recognition.
 *
 * Runs inside a Shadow DOM so the host site's CSS can't break it and
 * the widget's CSS can't leak into the host site.
 */
(function () {
  if (window.__aiChatbotLoaded) return;
  window.__aiChatbotLoaded = true;

  var script =
    document.currentScript ||
    document.querySelector('script[data-bot-key]');
  if (!script) return;

  var BOT_KEY = script.getAttribute('data-bot-key');
  if (!BOT_KEY) {
    console.warn('[chatbot] data-bot-key attribute is missing');
    return;
  }
  var API = (script.getAttribute('data-api-url') || new URL(script.src).origin).replace(/\/$/, '');
  var STORE = 'aicb:' + BOT_KEY + ':';

  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(STORE + k);
      if (v === null) localStorage.removeItem(STORE + k);
      else localStorage.setItem(STORE + k, v);
    } catch (e) { /* storage blocked */ }
    return null;
  }

  var visitorId = store('visitor');
  if (!visitorId) {
    visitorId = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
    store('visitor', visitorId);
  }
  var conversationId = store('conversation');

  function api(path, opts) {
    return fetch(API + path, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) throw new Error(j.error || 'Request failed');
        return j;
      });
    });
  }

  function el(tag, attrs, children) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'text') n.textContent = attrs[k];
      else if (k === 'class') n.className = attrs[k];
      else n.setAttribute(k, attrs[k]);
    }
    (children || []).forEach(function (c) { n.appendChild(c); });
    return n;
  }

  /** Safe, minimal formatting: escapes HTML, then links URLs and **bold**. */
  function format(text) {
    var esc = text
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
    return esc
      .replace(/^[ \t]*[*-][ \t]+/gm, '• ')
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\n/g, '<br>');
  }

  function css(color, position) {
    var side = position === 'left' ? 'left' : 'right';
    return '' +
      ':host{all:initial}' +
      '*{box-sizing:border-box;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}' +
      '.launcher{position:fixed;bottom:20px;' + side + ':20px;z-index:2147483000;height:56px;min-width:56px;padding:0 18px;border-radius:28px;border:0;cursor:pointer;background:' + color + ';color:#fff;display:flex;align-items:center;gap:8px;justify-content:center;box-shadow:0 6px 20px rgba(0,0,0,.2);font-size:15px;font-weight:600;transition:transform .15s}' +
      '.launcher:hover{transform:translateY(-2px)}' +
      '.launcher svg{width:24px;height:24px;flex:none}' +
      '.panel{position:fixed;bottom:88px;' + side + ':20px;z-index:2147483000;width:380px;max-width:calc(100vw - 24px);height:600px;max-height:calc(100vh - 110px);background:#fff;border-radius:16px;box-shadow:0 12px 40px rgba(0,0,0,.22);display:none;flex-direction:column;overflow:hidden;color:#111827}' +
      '.panel.open{display:flex;animation:pop .18s ease-out}' +
      '@keyframes pop{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}' +
      '.header{background:' + color + ';color:#fff;padding:16px 18px;display:flex;align-items:center;justify-content:space-between}' +
      '.title{font-size:16px;font-weight:600;margin:0}' +
      '.subtitle{font-size:12px;opacity:.85;margin-top:2px}' +
      '.close{background:transparent;border:0;color:#fff;cursor:pointer;font-size:22px;line-height:1;padding:4px}' +
      '.messages{flex:1;overflow-y:auto;padding:16px;background:#f9fafb;display:flex;flex-direction:column;gap:10px}' +
      '.msg{max-width:85%;padding:10px 14px;border-radius:14px;font-size:14px;line-height:1.5;word-wrap:break-word;white-space:normal}' +
      '.msg a{color:inherit;text-decoration:underline}' +
      '.bot{background:#fff;border:1px solid #e5e7eb;align-self:flex-start;border-bottom-left-radius:4px}' +
      '.user{background:' + color + ';color:#fff;align-self:flex-end;border-bottom-right-radius:4px}' +
      '.error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;align-self:flex-start}' +
      '.typing{display:inline-flex;gap:4px}.typing span{width:6px;height:6px;border-radius:50%;background:#9ca3af;animation:b 1.2s infinite}' +
      '.typing span:nth-child(2){animation-delay:.15s}.typing span:nth-child(3){animation-delay:.3s}' +
      '@keyframes b{0%,60%,100%{opacity:.3;transform:none}30%{opacity:1;transform:translateY(-3px)}}' +
      '.suggestions{display:flex;flex-wrap:wrap;gap:6px;padding:0 16px 10px;background:#f9fafb}' +
      '.chip{border:1px solid ' + color + ';color:' + color + ';background:#fff;border-radius:999px;padding:6px 12px;font-size:13px;cursor:pointer}' +
      '.form{display:flex;gap:8px;padding:12px;border-top:1px solid #e5e7eb;background:#fff}' +
      '.input{flex:1;resize:none;border:1px solid #d1d5db;border-radius:10px;padding:10px 12px;font-size:14px;max-height:120px;outline:none;color:#111827;background:#fff}' +
      '.input:focus{border-color:' + color + '}' +
      '.send{border:0;border-radius:10px;background:' + color + ';color:#fff;padding:0 14px;cursor:pointer;font-weight:600}' +
      '.send:disabled{opacity:.5;cursor:default}' +
      '.speak{display:inline-flex;align-items:center;gap:4px;margin-top:6px;border:0;background:none;padding:2px 0;color:#6b7280;font-size:12px;cursor:pointer}' +
      '.speak:hover,.speak.on{color:' + color + '}' +
      '.speak svg{width:14px;height:14px}' +
      '.hbtns{display:flex;align-items:center;gap:2px}' +
      '.hbtn{background:transparent;border:0;color:#fff;cursor:pointer;padding:6px;border-radius:8px;display:flex;opacity:.85}' +
      '.hbtn:hover{opacity:1;background:rgba(255,255,255,.15)}' +
      '.hbtn svg{width:18px;height:18px}' +
      '.hbtn.off{opacity:.55}' +
      '.mic{border:1px solid #d1d5db;border-radius:10px;background:#fff;color:#374151;padding:0 10px;cursor:pointer;display:flex;align-items:center}' +
      '.mic svg{width:18px;height:18px}' +
      '.mic.listening{background:' + color + ';border-color:' + color + ';color:#fff;animation:pulse 1.2s infinite}' +
      '@keyframes pulse{50%{opacity:.6}}' +
      'button:focus-visible{outline:2px solid ' + color + ';outline-offset:2px}' +
      '.footer{text-align:center;font-size:11px;color:#9ca3af;padding:0 0 8px;background:#fff}' +
      '@media (max-width:480px){.panel{bottom:0;' + side + ':0;width:100vw;max-width:100vw;height:100%;max-height:100%;border-radius:0}}';
  }

  var ICON_CHAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
  var ICON_SPEAKER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';
  var ICON_MUTED = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
  var ICON_STOP = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>';
  var ICON_MIC = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v5"/></svg>';
  var ICON_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  // ---------------------------------------------------------------------
  // Voice: read answers aloud (speechSynthesis) and speak questions
  // (SpeechRecognition). Both are built into the browser: no keys, no cost.
  // ---------------------------------------------------------------------
  var synth = window.speechSynthesis;
  var Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;

  /** What a listener should hear: no markdown symbols, no long URLs. */
  function speakable(text) {
    return text
      .replace(/https?:\/\/\S+/g, 'the link in the chat')
      .replace(/\*\*(.+?)\*\*/g, '$1')
      .replace(/^\s*[-*•]\s+/gm, '')
      .replace(/[#*_`>]/g, '')
      .replace(/\s*\n+\s*/g, '. ')
      .replace(/\.\s*\./g, '.')
      .replace(/([:;,!?])\.\s/g, '$1 ')
      .trim();
  }

  /** Chrome stops long utterances after ~15 s, so speak sentence by sentence. */
  function sentences(text) {
    var parts = text.match(/[^.!?。！？]+[.!?。！？]*/g) || [text];
    var out = [], cur = '';
    parts.forEach(function (p) {
      if ((cur + p).length > 220 && cur) { out.push(cur); cur = p; } else cur += p;
    });
    if (cur.trim()) out.push(cur);
    return out;
  }

  var speakingButton = null;
  function stopSpeaking() {
    if (synth) synth.cancel();
    if (speakingButton) speakingButton.setSpeaking(false);
    speakingButton = null;
  }

  function speak(text, button) {
    if (!synth) return;
    stopSpeaking();
    var lang = document.documentElement.lang || navigator.language || 'en';
    var chunks = sentences(speakable(text));
    speakingButton = button || null;
    if (speakingButton) speakingButton.setSpeaking(true);
    chunks.forEach(function (chunk, i) {
      var u = new SpeechSynthesisUtterance(chunk);
      u.lang = lang;
      u.rate = 1;
      if (i === chunks.length - 1) u.onend = u.onerror = function () { if (speakingButton === button) stopSpeaking(); };
      synth.speak(u);
    });
  }

  function mount(config) {
    var a = config.appearance || {};
    var color = /^#[0-9a-fA-F]{6}$/.test(a.primaryColor || '') ? a.primaryColor : '#4f46e5';

    // Voice is on unless the dashboard turned it off and the browser can speak.
    var voiceOn = a.voice !== false && !!synth;

    var host = el('div', { id: 'ai-chatbot-root' });
    document.body.appendChild(host);
    var root = host.attachShadow({ mode: 'open' });
    root.appendChild(el('style', { text: css(color, a.position) }));

    var launcher = el('button', { class: 'launcher', 'aria-label': 'Open chat' });
    var messages = el('div', { class: 'messages', role: 'log', 'aria-live': 'polite' });
    var suggestions = el('div', { class: 'suggestions' });
    var input = el('textarea', { class: 'input', rows: '1', placeholder: a.placeholder || 'Type your message…', 'aria-label': 'Message' });
    var send = el('button', { class: 'send', type: 'submit', text: 'Send' });
    var mic = el('button', { class: 'mic', type: 'button', 'aria-label': 'Ask by voice', title: 'Ask by voice' });
    mic.innerHTML = ICON_MIC;
    var micOn = voiceOn && !!Recognition;
    var form = el('form', { class: 'form' }, micOn ? [input, mic, send] : [input, send]);
    var closeBtn = el('button', { class: 'close', 'aria-label': 'Close chat', text: '×' });

    var autoSpeak = store('autospeak') === '1';
    var autoBtn = el('button', { class: 'hbtn', type: 'button' });
    function renderAuto() {
      autoBtn.innerHTML = autoSpeak ? ICON_SPEAKER : ICON_MUTED;
      autoBtn.classList.toggle('off', !autoSpeak);
      autoBtn.setAttribute('aria-pressed', autoSpeak ? 'true' : 'false');
      autoBtn.setAttribute('aria-label', autoSpeak ? 'Read answers aloud: on' : 'Read answers aloud: off');
      autoBtn.title = autoSpeak ? 'Answers are read aloud. Click to turn off.' : 'Read answers aloud';
    }
    autoBtn.onclick = function () {
      autoSpeak = !autoSpeak;
      store('autospeak', autoSpeak ? '1' : null);
      if (!autoSpeak) stopSpeaking();
      renderAuto();
    };
    renderAuto();

    var header = el('div', { class: 'header' }, [
      el('div', null, [
        el('p', { class: 'title', text: a.title || config.name || 'Chat with us' }),
        a.subtitle ? el('div', { class: 'subtitle', text: a.subtitle }) : el('span'),
      ]),
      el('div', { class: 'hbtns' }, voiceOn ? [autoBtn, closeBtn] : [closeBtn]),
    ]);
    var panel = el('div', { class: 'panel', role: 'dialog', 'aria-label': 'Chat' }, [
      header, messages, suggestions, form, el('div', { class: 'footer', text: 'AI assistant · answers may need verification' }),
    ]);
    root.appendChild(panel);
    root.appendChild(launcher);

    function setLauncher(open) {
      launcher.innerHTML = open ? ICON_CLOSE : ICON_CHAT + (a.launcherText ? '<span>' + format(a.launcherText) + '</span>' : '');
      launcher.setAttribute('aria-label', open ? 'Close chat' : 'Open chat');
    }
    setLauncher(false);

    function addMessage(role, text) {
      var m = el('div', { class: 'msg ' + role });
      m.innerHTML = format(text);
      if (role === 'bot' && voiceOn) {
        var b = el('button', { class: 'speak', type: 'button' });
        b.setSpeaking = function (on) {
          b.classList.toggle('on', on);
          b.innerHTML = (on ? ICON_STOP : ICON_SPEAKER) + '<span>' + (on ? 'Stop' : 'Listen') + '</span>';
          b.setAttribute('aria-label', on ? 'Stop reading' : 'Read this answer aloud');
        };
        b.setSpeaking(false);
        b.onclick = function () { if (speakingButton === b) stopSpeaking(); else speak(text, b); };
        m.appendChild(el('div', null, [b]));
        m.speakButton = b;
      }
      messages.appendChild(m);
      messages.scrollTop = messages.scrollHeight;
      return m;
    }

    function renderSuggestions() {
      suggestions.innerHTML = '';
      (a.suggestedQuestions || []).forEach(function (q) {
        var chip = el('button', { class: 'chip', type: 'button', text: q });
        chip.onclick = function () { submit(q); };
        suggestions.appendChild(chip);
      });
    }

    var historyLoaded = false;
    function loadHistory() {
      if (historyLoaded) return;
      historyLoaded = true;
      if (a.greeting) addMessage('bot', a.greeting);
      if (!conversationId) { renderSuggestions(); return; }
      api('/v1/widget/history?key=' + encodeURIComponent(BOT_KEY) +
          '&conversationId=' + encodeURIComponent(conversationId) +
          '&visitorId=' + encodeURIComponent(visitorId))
        .then(function (r) {
          if (!r.messages.length) { renderSuggestions(); return; }
          r.messages.forEach(function (m) { addMessage(m.role === 'user' ? 'user' : 'bot', m.content); });
        })
        .catch(renderSuggestions);
    }

    var isOpen = false;
    function toggle(open) {
      isOpen = open === undefined ? !isOpen : open;
      panel.classList.toggle('open', isOpen);
      setLauncher(isOpen);
      if (isOpen) { loadHistory(); setTimeout(function () { input.focus(); }, 50); }
    }
    launcher.onclick = function () { toggle(); };
    closeBtn.onclick = function () { stopSpeaking(); toggle(false); };

    var busy = false;
    var askedByVoice = false;
    function submit(text) {
      text = (text || '').trim();
      if (!text || busy) return;
      busy = true;
      send.disabled = true;
      suggestions.innerHTML = '';
      addMessage('user', text);
      input.value = '';
      input.style.height = '';
      var typing = el('div', { class: 'msg bot' });
      typing.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
      messages.appendChild(typing);
      messages.scrollTop = messages.scrollHeight;

      api('/v1/widget/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: BOT_KEY,
          message: text,
          conversationId: conversationId,
          visitorId: visitorId,
          pageUrl: location.href,
        }),
      })
        .then(function (r) {
          typing.remove();
          conversationId = r.conversationId;
          store('conversation', conversationId);
          var m = addMessage('bot', r.reply);
          if (voiceOn && (autoSpeak || askedByVoice) && m.speakButton) speak(r.reply, m.speakButton);
          askedByVoice = false;
        })
        .catch(function (e) {
          typing.remove();
          addMessage('error', e.message || 'Something went wrong. Please try again.');
        })
        .then(function () {
          busy = false;
          send.disabled = false;
          input.focus();
        });
    }

    form.onsubmit = function (e) { e.preventDefault(); submit(input.value); };

    // Ask by voice: the transcript fills the box live and is sent when the visitor stops talking.
    var recog = null;
    mic.onclick = function () {
      if (recog) { recog.stop(); return; }
      stopSpeaking();
      recog = new Recognition();
      recog.lang = document.documentElement.lang || navigator.language || 'en-US';
      recog.interimResults = true;
      recog.continuous = false;
      mic.classList.add('listening');
      mic.setAttribute('aria-label', 'Stop listening');
      var finalText = '';
      recog.onresult = function (e) {
        var interim = '';
        for (var i = e.resultIndex; i < e.results.length; i++) {
          if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
          else interim += e.results[i][0].transcript;
        }
        input.value = (finalText + interim).trim();
      };
      recog.onerror = function (e) {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') addMessage('error', 'Microphone access is blocked. Allow it in your browser to ask by voice.');
      };
      recog.onend = function () {
        recog = null;
        mic.classList.remove('listening');
        mic.setAttribute('aria-label', 'Ask by voice');
        if (finalText.trim()) { askedByVoice = true; submit(finalText); }
      };
      recog.start();
    };
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(input.value); }
    });
    input.addEventListener('input', function () {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 120) + 'px';
    });

    // Public API for the host page
    window.AIChatbot = {
      open: function () { toggle(true); },
      close: function () { toggle(false); },
      ask: function (q) { toggle(true); submit(q); },
      speak: function (t) { speak(t); },
      stopSpeaking: stopSpeaking,
      reset: function () { stopSpeaking(); conversationId = null; store('conversation', null); messages.innerHTML = ''; historyLoaded = false; if (isOpen) loadHistory(); },
    };

    if (script.getAttribute('data-open') === 'true') toggle(true);
  }

  function start() {
    api('/v1/widget/config?key=' + encodeURIComponent(BOT_KEY))
      .then(mount)
      .catch(function (e) { console.warn('[chatbot] not loaded:', e.message); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
