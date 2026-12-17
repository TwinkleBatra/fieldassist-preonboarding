import React, { useState, useEffect } from 'react';
import { ShieldCheck, ShieldAlert, X, Loader2, AlertCircle, KeyRound, Mail, Lock } from 'lucide-react';
import {
  requestHRCode,
  signInHRWithCode,
  signInHRWithPassword,
  isPasswordSignInEnabled
} from '../../services/hrSessionAuth';

interface HRAuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (email: string) => void;
  /** 'page' fills the screen, which is how the /admin sign-in is shown. */
  variant?: 'modal' | 'page';
}

/**
 * Two doors onto the same HR session:
 *   password  the shared HR password from HR_PASSWORD on the server. Shown only when
 *             the server says it is set, so nothing changes until then.
 *   code      the 6-digit code emailed to the HR address. Untouched, and still the
 *             way in once IT has turned SMTP on.
 */
export const HRAuthModal: React.FC<HRAuthModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  variant = 'modal'
}) => {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'password' | 'code'>('code');
  const [passwordEnabled, setPasswordEnabled] = useState(false);
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [notice, setNotice] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    setCode('');
    setPassword('');
    setStep('email');
    setNotice(null);
    setError(null);
    setMode('code');

    // Ask the server whether the password door exists. If the call fails, the
    // password form simply stays hidden and the code flow works as before.
    let cancelled = false;
    isPasswordSignInEnabled().then((enabled) => {
      if (cancelled) return;
      setPasswordEnabled(enabled);
      setMode(enabled ? 'password' : 'code');
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const usingPassword = mode === 'password' && passwordEnabled;

  const handleSendCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your work email address.');
      return;
    }

    setIsLoading(true);
    setError(null);

    const result = await requestHRCode(cleanEmail);

    setIsLoading(false);

    if (!result.ok) {
      setError(result.message || 'Could not send a code. Please try again.');
      return;
    }

    setStep('code');
    setNotice(result.message || 'If that address is approved, a 6-digit code is on its way.');
  };

  const handlePasswordSignIn = async () => {
    if (isLoading) return;

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Enter your work email and the HR password.');
      return;
    }

    setIsLoading(true);
    setError(null);

    const result = await signInHRWithPassword(cleanEmail, password);

    setIsLoading(false);

    if (!result.ok || !result.session) {
      setError(result.message || 'Sign-in failed. Please try again.');
      setPassword('');
      return;
    }

    setPassword('');
    onSuccess(result.session.email);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoading) return;

    if (usingPassword) {
      await handlePasswordSignIn();
      return;
    }

    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !code.trim()) {
      setError('Enter the 6-digit code from the email.');
      return;
    }

    setIsLoading(true);
    setError(null);

    const result = await signInHRWithCode(cleanEmail, code.trim());

    if (!result.ok || !result.session) {
      setError(result.message || 'Sign-in failed. Please try again.');
      setCode('');
      setIsLoading(false);
      return;
    }

    setIsLoading(false);
    setCode('');
    onSuccess(result.session.email);
  };

  const wrapperClass =
    variant === 'page'
      ? 'min-h-screen flex items-center justify-center p-4 bg-slate-100 animate-fadeIn'
      : 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-xs animate-fadeIn';

  const sendsCode = !usingPassword && step === 'email';
  const buttonLabel = sendsCode ? 'Email me a code' : 'Sign In';
  const busyLabel = sendsCode ? 'Sending...' : 'Checking...';

  return (
    <div className={wrapperClass}>
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-md w-full overflow-hidden">

        {/* Header */}
        <div className="bg-gradient-to-r from-purple-900 via-indigo-950 to-slate-900 p-6 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-purple-500/20 border border-purple-400/30 flex items-center justify-center">
              <ShieldCheck className="w-5 h-5 text-purple-300" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">HR Sign In</h3>
              <p className="text-xs text-purple-200">FieldAssist People Operations Portal</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="text-purple-300 hover:text-white transition p-1 rounded-lg hover:bg-white/10 cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-5" noValidate>

          <div className="bg-purple-50/70 border border-purple-200/80 rounded-xl p-4">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="w-5 h-5 text-purple-700 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-700 space-y-1">
                <p className="font-bold text-slate-900">Restricted Access</p>
                <p>
                  This dashboard contains confidential candidate documentation and joiner operations.
                  Only approved HR emails can sign in.
                </p>
              </div>
            </div>
          </div>

          {error && (
            <div className="bg-rose-50 border border-rose-200 text-rose-800 rounded-xl p-3.5 flex items-start gap-2.5 text-xs animate-fadeIn">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">{error}</div>
            </div>
          )}

          <div className="space-y-3">
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">HR Email</span>
              <div className="mt-1 relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="twinkle.verma@fieldassist.com"
                  className="w-full text-sm pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600 disabled:bg-slate-50 disabled:text-slate-500"
                  disabled={isLoading || (!usingPassword && step === 'code')}
                />
              </div>
            </label>

            {usingPassword && (
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">HR Password</span>
              <div className="mt-1 relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Your HR password"
                  autoComplete="current-password"
                  className="w-full text-sm pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600"
                  disabled={isLoading}
                />
              </div>
            </label>
            )}

            {!usingPassword && step === 'code' && (
            <label className="block">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">6-digit code</span>
              <div className="mt-1 relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="password"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className="w-full text-sm pl-9 pr-3 py-2.5 border border-slate-300 rounded-xl tracking-[0.4em] font-mono focus:outline-none focus:ring-2 focus:ring-purple-600/30 focus:border-purple-600"
                  disabled={isLoading}
                />
              </div>
            </label>
            )}
          </div>

          {notice && !usingPassword && step === 'code' && (
            <div className="bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl p-3.5 flex items-start gap-2.5 text-xs">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div className="flex-1 font-medium">{notice}</div>
            </div>
          )}

          <button
            type={sendsCode ? 'button' : 'submit'}
            onClick={sendsCode ? handleSendCode : undefined}
            disabled={isLoading}
            className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 text-white font-bold py-3 px-4 rounded-xl shadow-xs transition hover:shadow-md cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed text-sm"
          >
            {isLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{busyLabel}</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4 text-purple-200" />
                <span>{buttonLabel}</span>
              </>
            )}
          </button>

          {!usingPassword && step === 'code' && (
            <button
              type="button"
              onClick={() => { setStep('email'); setCode(''); setNotice(null); setError(null); }}
              className="w-full text-[11px] font-bold text-purple-700 hover:text-purple-900 underline cursor-pointer"
            >
              Use a different email or send a new code
            </button>
          )}

          {passwordEnabled && (
            <button
              type="button"
              onClick={() => {
                setMode(usingPassword ? 'code' : 'password');
                setCode('');
                setPassword('');
                setStep('email');
                setNotice(null);
                setError(null);
              }}
              className="w-full text-[11px] font-bold text-purple-700 hover:text-purple-900 underline cursor-pointer"
            >
              {usingPassword
                ? 'Use a 6-digit email code instead'
                : 'Use the HR password instead'}
            </button>
          )}

          <p className="text-[11px] text-slate-500 leading-relaxed">
            {usingPassword
              ? 'Sign in with the HR password. This device then stays signed in for 30 days, and you can sign out from the header.'
              : 'We email a 6-digit code to your HR address. It works once and expires in 10 minutes. This device then stays signed in for 30 days, and you can sign out from the header.'}
          </p>

          <div className="text-center pt-1">
            <p className="text-[11px] text-slate-400">
              FieldAssist / Flick2Know Technologies • Identity &amp; Access Management
            </p>
          </div>

        </form>

      </div>
    </div>
  );
};
