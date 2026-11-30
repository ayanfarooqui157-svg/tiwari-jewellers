import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X, Lock, Mail, User, Phone, ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { useShop } from '../context/useShop';
import { isValidGmail } from '../utils/api';

const ENV_GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID || '').trim();

export const AuthModal = () => {
  const { isAuthOpen, setIsAuthOpen, login, showToast } = useShop();

  const [mode, setMode] = useState('login'); // 'login', 'signup', 'forgot'
  const [loginMethod, setLoginMethod] = useState('password'); // 'password', 'otp'
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [providers, setProviders] = useState({
    googleEnabled: Boolean(ENV_GOOGLE_CLIENT_ID),
    googleClientId: ENV_GOOGLE_CLIENT_ID,
    otpEnabled: false
  });

  const googleButtonRef = useRef(null);
  const loginRef = useRef(login);
  const showToastRef = useRef(showToast);

  useEffect(() => {
    loginRef.current = login;
    showToastRef.current = showToast;
  }, [login, showToast]);

  // Fetch backend auth provider capabilities when modal opens
  useEffect(() => {
    if (!isAuthOpen) return;
    let active = true;
    fetch('/api/auth/providers')
      .then(res => res.json())
      .then(data => {
        if (!active || !data?.success) return;
        const resolvedClientId = ENV_GOOGLE_CLIENT_ID || data.googleClientId || '';
        setProviders({
          googleEnabled: Boolean(resolvedClientId),
          googleClientId: resolvedClientId,
          otpEnabled: Boolean(data.otpEnabled)
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isAuthOpen]);

  // Countdown timer for OTP resend cooldown
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setInterval(() => {
      setOtpCooldown(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpCooldown]);

  // Render Google Identity Services "Continue with Google" button when configured
  useEffect(() => {
    const clientId = providers.googleClientId;
    if (!isAuthOpen || mode === 'forgot' || !clientId) return;
    let active = true;

    const handleGoogleCredential = async (response) => {
      if (!response?.credential) return;
      try {
        setLoading(true);
        setErrorMsg('');
        const res = await fetch('/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ credential: response.credential })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          loginRef.current(data.user, data.token);
          showToastRef.current('Google Verified', `Signed in as ${data.user.name}`, 'gold');
        } else {
          setErrorMsg(data.message || 'Google sign-in failed.');
        }
      } catch (err) {
        setErrorMsg(err.message || 'Google sign-in error.');
      } finally {
        if (active) setLoading(false);
      }
    };

    const renderGoogleBtn = () => {
      if (!active || !window.google?.accounts?.id || !googleButtonRef.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: handleGoogleCredential
      });
      googleButtonRef.current.innerHTML = '';
      window.google.accounts.id.renderButton(googleButtonRef.current, {
        theme: 'outline',
        size: 'large',
        text: mode === 'signup' ? 'signup_with' : 'continue_with',
        shape: 'pill',
        width: 340
      });
    };

    if (window.google?.accounts?.id) {
      renderGoogleBtn();
    } else {
      let script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (!script) {
        script = document.createElement('script');
        script.src = 'https://accounts.google.com/gsi/client';
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener('load', renderGoogleBtn);
      return () => {
        active = false;
        script.removeEventListener('load', renderGoogleBtn);
      };
    }

    return () => {
      active = false;
    };
  }, [isAuthOpen, mode, providers.googleClientId]);

  // Lock body scroll when auth modal is open
  useEffect(() => {
    if (isAuthOpen) {
      const originalOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = originalOverflow;
      };
    }
  }, [isAuthOpen]);

  if (!isAuthOpen) return null;

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setErrorMsg('');
    setOtpSent(false);
    setOtpCode('');
    setOtpCooldown(0);
  };

  const switchLoginMethod = (nextMethod) => {
    setLoginMethod(nextMethod);
    setErrorMsg('');
    setOtpSent(false);
    setOtpCode('');
    setOtpCooldown(0);
  };

  const validateEmailField = (cleanEmail) => {
    if (!isValidGmail(cleanEmail)) {
      setErrorMsg('Please use a valid Gmail address (e.g. yourname@gmail.com).');
      return false;
    }
    return true;
  };

  const handleSendOtp = async (purpose) => {
    setErrorMsg('');
    const cleanEmail = email.trim().toLowerCase();
    if (!validateEmailField(cleanEmail)) return;

    if (purpose === 'register') {
      if (!name.trim()) {
        setErrorMsg('Please enter your full name first.');
        return;
      }
      if (password.length < 6) {
        setErrorMsg('Password must be at least 6 characters long.');
        return;
      }
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          purpose,
          name: name.trim()
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOtpSent(true);
        setOtpCooldown(30);
        showToast('OTP Dispatched', data.message || `6-digit code sent to ${cleanEmail}`, 'gold');
      } else {
        setErrorMsg(data.message || 'Could not send OTP to your Gmail.');
      }
    } catch (err) {
      setErrorMsg(err.message || 'Could not contact verification server.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    const cleanEmail = email.trim().toLowerCase();
    if (!validateEmailField(cleanEmail)) return;

    const usesOtpFlow =
      (mode === 'signup' && providers.otpEnabled) ||
      (mode === 'forgot' && providers.otpEnabled) ||
      (mode === 'login' && loginMethod === 'otp' && providers.otpEnabled);

    // Step 1 for OTP flows: send OTP first
    if (usesOtpFlow && !otpSent) {
      const purpose = mode === 'signup' ? 'register' : mode === 'forgot' ? 'reset' : 'login';
      await handleSendOtp(purpose);
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login' && loginMethod === 'password') {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, password })
        });
        const data = await res.json();
        if (data.success) {
          login(data.user, data.token);
          showToast('Welcome', `Signed in as ${data.user.name}`, 'gold');
        } else {
          setErrorMsg(data.message || 'Login failed. Please check credentials.');
        }
      } else if (mode === 'login' && loginMethod === 'otp') {
        const res = await fetch('/api/auth/login-otp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: cleanEmail, otp: otpCode.trim() })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          login(data.user, data.token);
          showToast('Welcome', `Signed in via Gmail OTP as ${data.user.name}`, 'gold');
        } else {
          setErrorMsg(data.message || 'Invalid OTP code.');
        }
      } else if (mode === 'signup') {
        if (!name.trim()) {
          setErrorMsg('Please enter your full name.');
          return;
        }
        if (password.length < 6) {
          setErrorMsg('Password must be at least 6 characters long.');
          return;
        }
        const res = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: name.trim(),
            email: cleanEmail,
            password,
            phone: phone.trim(),
            ...(providers.otpEnabled ? { otp: otpCode.trim() } : {})
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          login(data.user, data.token);
          showToast('Account Created', `Welcome to Tiwari Jewellers, ${data.user.name}`, 'gold');
        } else if (data.requiresOtp) {
          setProviders(prev => ({ ...prev, otpEnabled: true }));
          await handleSendOtp('register');
        } else {
          setErrorMsg(data.message || 'Registration failed. Please check your inputs.');
        }
      } else if (mode === 'forgot') {
        if (!providers.otpEnabled) {
          showToast('Password Reset', `Please contact support at tiwarijewellersdholpur@gmail.com to reset access for ${cleanEmail}.`, 'info');
          switchMode('login');
          return;
        }
        const res = await fetch('/api/auth/reset-password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            otp: otpCode.trim(),
            newPassword
          })
        });
        const data = await res.json();
        if (res.ok && data.success) {
          showToast('Password Reset', 'Password updated successfully. Please sign in.', 'gold');
          setPassword('');
          setNewPassword('');
          switchMode('login');
        } else {
          setErrorMsg(data.message || 'Could not reset password.');
        }
      }
    } catch (err) {
      setErrorMsg(err.message || 'Network error occurred. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
      <div className="fixed inset-0" onClick={() => setIsAuthOpen(false)} aria-hidden="true" />
      <div 
        className="relative z-10 bg-white rounded-3xl max-w-md w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-ivory-300 animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close Button */}
        <button
          onClick={() => setIsAuthOpen(false)}
          className="absolute top-4 right-4 z-20 w-8 h-8 rounded-full bg-ivory flex items-center justify-center text-charcoal-400 hover:text-burgundy transition-colors"
          aria-label="Close modal"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Header Bar */}
        <div className="bg-burgundy text-white p-6 text-center relative overflow-hidden">
          <div className="relative z-10">
            <h2 className="font-serif text-2xl font-bold text-ivory tracking-wide">
              TIWARI JWELLERS
            </h2>
            <p className="text-[10px] tracking-widest text-gold-300 uppercase mt-0.5">
              Patron Portal & Verified Gmail Access
            </p>
          </div>
          <div className="absolute -bottom-8 -right-8 w-28 h-28 bg-gold/15 rounded-full blur-xl pointer-events-none"></div>
        </div>

        {/* Tab Toggle */}
        {mode !== 'forgot' && (
          <div className="flex border-b border-ivory-200 bg-ivory/40">
            <button
              type="button"
              onClick={() => switchMode('login')}
              className={`flex-1 py-3 text-xs font-semibold uppercase tracking-wider transition-colors ${
                mode === 'login'
                  ? 'border-b-2 border-burgundy text-burgundy bg-white'
                  : 'text-charcoal-400 hover:text-charcoal'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className={`flex-1 py-3 text-xs font-semibold uppercase tracking-wider transition-colors ${
                mode === 'signup'
                  ? 'border-b-2 border-burgundy text-burgundy bg-white'
                  : 'text-charcoal-400 hover:text-charcoal'
              }`}
            >
              Create Account
            </button>
          </div>
        )}

        <div className="p-6">
          {errorMsg && (
            <div className="mb-4 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
              {errorMsg}
            </div>
          )}

          {/* Sign in with Google (OAuth 2.0) — shown only when Google Client ID is configured */}
          {mode !== 'forgot' && providers.googleEnabled && providers.googleClientId && (
            <div className="mb-5">
              <div className="flex flex-col items-center">
                <div ref={googleButtonRef} className="w-full flex justify-center" />
              </div>

              <div className="relative flex items-center justify-center my-4">
                <span className="border-t border-ivory-300 w-full"></span>
                <span className="bg-white px-3 text-[10px] uppercase tracking-wider font-semibold text-charcoal-400 whitespace-nowrap">
                  Or continue with Gmail
                </span>
                <span className="border-t border-ivory-300 w-full"></span>
              </div>
            </div>
          )}

          {/* Login Method Selector (Password vs Gmail OTP when SMTP is active) */}
          {mode === 'login' && providers.otpEnabled && (
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-ivory mb-4 border border-ivory-200">
              <button
                type="button"
                onClick={() => switchLoginMethod('password')}
                className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                  loginMethod === 'password' ? 'bg-white text-burgundy shadow-sm' : 'text-charcoal-500'
                }`}
              >
                Password
              </button>
              <button
                type="button"
                onClick={() => switchLoginMethod('otp')}
                className={`py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                  loginMethod === 'otp' ? 'bg-white text-burgundy shadow-sm' : 'text-charcoal-500'
                }`}
              >
                Gmail OTP Code
              </button>
            </div>
          )}

          {/* Form */}
          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <div>
                <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider mb-1">
                  Full Name
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    disabled={otpSent}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Radhika Kapoor"
                    className="w-full pl-9 pr-3 py-2.5 text-xs border border-ivory-300 rounded-xl outline-none focus:border-burgundy disabled:bg-ivory"
                  />
                </div>
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider mb-1">
                Gmail Address
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  disabled={otpSent}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="yourname@gmail.com"
                  className="w-full pl-9 pr-3 py-2.5 text-xs border border-ivory-300 rounded-xl outline-none focus:border-burgundy disabled:bg-ivory"
                />
              </div>
              <p className="text-[10px] text-charcoal-400 mt-1">
                Only verified @gmail.com accounts are supported.
              </p>
            </div>

            {mode === 'signup' && (
              <div>
                <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider mb-1">
                  Contact Number
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    disabled={otpSent}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 93141 62588"
                    className="w-full pl-9 pr-3 py-2.5 text-xs border border-ivory-300 rounded-xl outline-none focus:border-burgundy disabled:bg-ivory"
                  />
                </div>
              </div>
            )}

            {(mode === 'signup' || (mode === 'login' && loginMethod === 'password')) && (
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider">
                    Password
                  </label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] text-burgundy hover:underline"
                    >
                      Forgot?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="password"
                    required
                    disabled={mode === 'signup' && otpSent}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-3 py-2.5 text-xs border border-ivory-300 rounded-xl outline-none focus:border-burgundy disabled:bg-ivory"
                  />
                </div>
              </div>
            )}

            {/* OTP Verification Field (Step 2) */}
            {otpSent && (mode === 'signup' || mode === 'forgot' || (mode === 'login' && loginMethod === 'otp')) && (
              <div className="p-3.5 rounded-2xl bg-ivory border border-gold/40 space-y-3">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-burgundy flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    Code sent to {email.trim().toLowerCase()}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setOtpSent(false);
                      setOtpCode('');
                    }}
                    className="text-charcoal-500 hover:text-burgundy underline"
                  >
                    Edit
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider mb-1">
                    6-Digit Gmail OTP
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      placeholder="Enter 6-digit code"
                      className="w-full pl-9 pr-3 py-2.5 text-xs font-mono tracking-widest border border-ivory-300 rounded-xl outline-none focus:border-burgundy bg-white"
                    />
                  </div>
                </div>

                {mode === 'forgot' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal uppercase tracking-wider mb-1">
                      New Password
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-charcoal-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="w-full pl-9 pr-3 py-2.5 text-xs border border-ivory-300 rounded-xl outline-none focus:border-burgundy bg-white"
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={otpCooldown > 0 || loading}
                    onClick={() => handleSendOtp(mode === 'signup' ? 'register' : mode === 'forgot' ? 'reset' : 'login')}
                    className="text-[11px] font-semibold text-burgundy hover:underline disabled:text-charcoal-400 disabled:no-underline"
                  >
                    {otpCooldown > 0 ? `Resend OTP in ${otpCooldown}s` : 'Resend OTP'}
                  </button>
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-burgundy hover:bg-burgundy-600 disabled:opacity-60 text-gold-200 font-sans font-bold text-xs uppercase tracking-widest rounded-xl transition-all shadow-md flex items-center justify-center gap-2 mt-2"
            >
              {loading ? (
                <span>Please wait...</span>
              ) : mode === 'login' && loginMethod === 'password' ? (
                <>Sign In <ArrowRight className="w-4 h-4" /></>
              ) : mode === 'login' && loginMethod === 'otp' ? (
                <>{otpSent ? 'Verify OTP & Sign In' : 'Send Login OTP to Gmail'} <ArrowRight className="w-4 h-4" /></>
              ) : mode === 'signup' ? (
                <>
                  {providers.otpEnabled
                    ? (otpSent ? 'Verify Gmail & Create Account' : 'Send Verification OTP')
                    : 'Create Patron Account'}{' '}
                  <ArrowRight className="w-4 h-4" />
                </>
              ) : (
                <>
                  {providers.otpEnabled
                    ? (otpSent ? 'Verify OTP & Reset Password' : 'Send Reset OTP')
                    : 'Request Password Reset'}{' '}
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {mode === 'forgot' && (
            <div className="mt-4 text-center">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className="text-xs text-burgundy hover:underline"
              >
                Back to Sign In
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
