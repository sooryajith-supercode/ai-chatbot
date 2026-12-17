'use client';
import { useState } from 'react';
import { api, Bot, json } from '@/lib/api';

export function Install({ bot, onSaved }: { bot: Bot; onSaved: (b: Bot) => void }) {
  const [copied, setCopied] = useState(false);
  const [domains, setDomains] = useState(bot.allowed_domains.join('\n'));
  const [active, setActive] = useState(bot.is_active);
  const [msg, setMsg] = useState<{ type: string; text: string } | null>(null);

  async function copy() {
    await navigator.clipboard.writeText(bot.install_snippet);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function save() {
    setMsg(null);
    try {
      const updated = await api<Bot>(`/bots/${bot.id}`, {
        method: 'PATCH',
        body: json({ allowed_domains: domains.split(/[\n,]/).map((d) => d.trim()).filter(Boolean), is_active: active }),
      });
      onSaved(updated);
      setDomains(updated.allowed_domains.join('\n'));
      setMsg({ type: 'success', text: 'Saved.' });
    } catch (e: any) {
      setMsg({ type: 'error', text: e.message });
    }
  }

  async function rotate() {
    if (!confirm('Generate a new key? The current script tag will stop working until you update it on your website.')) return;
    try { onSaved(await api<Bot>(`/bots/${bot.id}/rotate-key`, { method: 'POST' })); }
    catch (e: any) { setMsg({ type: 'error', text: e.message }); }
  }

  return (
    <div className="grid grid-2" style={{ alignItems: 'start' }}>
      <div className="card">
        <h2>Add the chatbot to your website</h2>
        <p>Paste this line just before the closing <code>&lt;/body&gt;</code> tag on every page where the chatbot should appear. Nothing else on your website or database changes.</p>
        <pre className="code">{bot.install_snippet}</pre>
        <div className="row">
          <button className="btn primary" onClick={copy}>{copied ? 'Copied ✓' : 'Copy code'}</button>
          <button className="btn" onClick={rotate}>Regenerate key</button>
        </div>
        <h3 style={{ marginTop: 20 }}>Platform guides</h3>
        <ul className="small">
          <li><b>WordPress:</b> Appearance → Theme File Editor → footer.php, or use a "header & footer scripts" plugin.</li>
          <li><b>Shopify:</b> Online Store → Themes → Edit code → theme.liquid, before <code>&lt;/body&gt;</code>.</li>
          <li><b>Wix / Squarespace:</b> Settings → Custom code → add to "Body – end".</li>
          <li><b>React / Next.js:</b> add it to your root layout, or load it with <code>next/script</code>.</li>
        </ul>
        <h3>Control it from your own page code</h3>
        <pre className="code">{`AIChatbot.open();\nAIChatbot.ask('What are your opening hours?');\nAIChatbot.close();`}</pre>
      </div>

      <div className="card">
        <h2>Security</h2>
        {msg && <div className={`alert ${msg.type}`}>{msg.text}</div>}
        <div className="field">
          <label>Allowed domains</label>
          <textarea rows={4} value={domains} onChange={(e) => setDomains(e.target.value)} placeholder={'acme.com\nshop.acme.com'} />
          <div className="hint">The chatbot only answers on these domains and their subdomains. localhost always works for testing. Leave empty to allow any site (not recommended).</div>
        </div>
        <div className="field row">
          <input id="active" type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          <label htmlFor="active" style={{ margin: 0 }}>Chatbot is live</label>
        </div>
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </div>
  );
}
