'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { Mark } from '@/components/Shell';

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setInfo(null);
    const { data, error } =
      mode === 'signin'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });
    setBusy(false);
    if (error) return setError(error.message);
    if (mode === 'signup' && !data.session) return setInfo('Check your email to confirm your account, then sign in.');
    router.replace('/');
  }

  return (
    <div className="auth-wrap">
    <div className="auth card">
      <div className="brand-dark"><Mark dark /> AI Chatbot</div>
      <h1>{mode === 'signin' ? 'Sign in' : 'Create account'}</h1>
      <p className="muted" style={{ marginTop: 0 }}>Manage your website assistants.</p>
      {error && <div className="alert error">{error}</div>}
      {info && <div className="alert success">{info}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label>Email</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </div>
        <div className="field">
          <label>Password</label>
          <input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'signin' ? 'current-password' : 'new-password'} />
        </div>
        <button className="btn primary" disabled={busy} style={{ width: '100%', height: 34 }}>
          {busy ? 'Please wait…' : mode === 'signin' ? 'Sign in' : 'Create account'}
        </button>
      </form>
      <p className="muted small" style={{ marginTop: 16 }}>
        {mode === 'signin' ? 'No account yet? ' : 'Already have an account? '}
        <a href="#" onClick={(e) => { e.preventDefault(); setMode(mode === 'signin' ? 'signup' : 'signin'); }}>
          {mode === 'signin' ? 'Create one' : 'Sign in'}
        </a>
      </p>
    </div>
    </div>
  );
}
