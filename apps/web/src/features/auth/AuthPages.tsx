import {
  ArrowRight,
  ChevronRight,
  KeyRound,
  Mail,
  Lock,
  Eye,
  EyeOff,
  UserRound,
} from 'lucide-react';
import { useLanguage } from '../../app/language';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Brand, Button, Loading, Tag } from '../../components/ui/primitives';
import { AuthLayout } from '../../layouts/AuthLayout';
import { LoginLayout } from '../../layouts/LoginLayout';
import { forgotPassword, register, resetPassword } from '../../lib/api';
import { useAuth } from '../../app/AuthProvider';
import { paths } from '../../app/routes';
import { ResendVerification } from './VerificationFlow';
import { GoogleAuth } from './GoogleAuth';
import { getMFAStatus } from './mfa-api';
import {
  authLink,
  clearGoogleReturn,
  pendingGoogleReturn,
  rememberVerificationReturn,
  safeReturnTo,
} from './auth-destination';
import {
  accountFailure,
  dismissSuccessFeedback,
  successFeedback,
} from '../../components/feedback/feedback';

// An account with MFA on opens the code challenge right after signing in, so
// protected store work is not interrupted later. Accounts without MFA, public
// destinations and a failed or slow status check keep the original path; the
// server still requires MFA once a store is live or money moves.
async function needsMFAFirst(destination: string) {
  if (destination !== paths.workspace && destination !== paths.setup)
    return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3000);
  try {
    const status = await getMFAStatus(controller.signal);
    return status.enabled && !status.session_verified;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function ErrorMessage({ message }: { message: string }) {
  const { localize } = useLanguage();

  return message ? (
    <p role="alert" className="auth-error">
      {localize(message ?? '')}
    </p>
  ) : null;
}

function PasswordField({
  value,
  onChange,
  autoComplete = 'current-password',
}: {
  value: string;
  onChange: (value: string) => void;
  autoComplete?: string;
}) {
  const { t } = useLanguage();

  const [visible, setVisible] = useState(false);
  return (
    <div className="auth-field-group">
      <label htmlFor="password">
        <Lock size={18} aria-hidden="true" />
        {t('auth.password')}
      </label>
      <div className="password-control auth-input-wrapper">
        <input
          id="password"
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={autoComplete}
          required
          minLength={autoComplete === 'current-password' ? undefined : 12}
          maxLength={128}
          placeholder={t('auth.password')}
        />
        <button
          type="button"
          className="auth-password-toggle"
          onClick={() => setVisible(!visible)}
          aria-label={visible ? t('auth.hidePassword') : t('auth.showPassword')}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
          <span>{visible ? t('auth.hide') : t('auth.show')}</span>
        </button>
      </div>
    </div>
  );
}

export function LoginPage() {
  const { t, localize, language } = useLanguage();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { signIn, signInWithGoogleLink } = useAuth();
  const linkingGoogle = params.get('google') === 'link_required';
  const returnTo =
    (linkingGoogle && params.get('returnTo') === paths.workspace
      ? pendingGoogleReturn()
      : null) ?? params.get('returnTo');
  const destination = safeReturnTo(returnTo, paths.setup);
  useEffect(() => {
    if (params.has('google') && !linkingGoogle) clearGoogleReturn();
  }, [params, linkingGoogle]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    dismissSuccessFeedback();
    setError('');
    setPending(true);
    try {
      const session = linkingGoogle
        ? await signInWithGoogleLink(email, password)
        : await signIn(email, password);
      if (!session) return;
      clearGoogleReturn();
      if (session.user.email_verified === false) {
        rememberVerificationReturn(session.user.id, destination);
        navigate(authLink(paths.verifyEmail, destination), { replace: true });
        return;
      }
      successFeedback(
        language === 'en' ? 'Signed in' : 'เข้าสู่ระบบแล้ว',
        language === 'en' ? 'Close notification' : 'ปิดการแจ้งเตือน',
      );
      const mfaFirst = await needsMFAFirst(destination);
      // The user may have navigated away while the status check was pending.
      if (!mounted.current) return;
      navigate(mfaFirst ? paths.security : destination, { replace: true });
    } catch (failure) {
      setError(accountFailure(failure, language === 'en'));
    } finally {
      setPending(false);
    }
  };
  return (
    <LoginLayout>
      <div className="auth-header-card">
        <div className="login-card-brand" aria-hidden="true">
          <Brand />
        </div>
        <h1 id="login-title">{t('auth.signIn')}</h1>
        <p>{t('auth.sharedSignInDescription')}</p>
      </div>
      {params.has('registered') && (
        <p role="status" className="auth-status-banner">
          {t('auth.accountCreatedSignInToContinue')}
        </p>
      )}
      {params.has('verified') && (
        <p role="status" className="auth-status-banner">
          {t('auth.verificationSuccess')}
        </p>
      )}
      {params.has('google') && (
        <p role="status" className="auth-status-banner">
          {t(
            linkingGoogle
              ? 'auth.googleLinkRequired'
              : params.get('google') === 'cancelled'
                ? 'auth.googleCancelled'
                : 'auth.googleFailed',
          )}
        </p>
      )}
      <form onSubmit={submit} className="auth-form-body">
        <fieldset disabled={pending}>
          <div className="auth-field-group">
            <label htmlFor="email">
              <Mail size={18} aria-hidden="true" />
              {t('auth.emailAddress')}
            </label>
            <div className="auth-input-wrapper">
              <input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="username"
                required
                maxLength={254}
                placeholder="name@company.com"
              />
            </div>
          </div>
          <PasswordField value={password} onChange={setPassword} />
          <Link
            to="/forgot-password"
            className="auth-recovery-link login-recovery-link"
          >
            {t('auth.forgotPassword')}
          </Link>
          <ErrorMessage message={localize(error ?? '')} />
          <Button type="submit" className="auth-submit-btn">
            {pending ? (
              <>
                <Loading /> {t('auth.signingIn')}
              </>
            ) : (
              <>
                {t(linkingGoogle ? 'auth.googleLinkAction' : 'auth.signIn')}
                <ArrowRight size={22} aria-hidden="true" />
              </>
            )}
          </Button>
        </fieldset>
      </form>
      {!linkingGoogle && (
        <GoogleAuth disabled={pending} returnTo={destination} />
      )}
      <div className="auth-links">
        <div className="auth-link-register-prompt">
          <span>{t('auth.noAccountYet')}</span>
          <Link to={authLink(paths.register, returnTo ?? '/')}>
            {t('auth.createAccount')}
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </LoginLayout>
  );
}

export function RegisterPage() {
  const { t, localize, language } = useLanguage();
  const [params] = useSearchParams();
  const destination = safeReturnTo(params.get('returnTo'));

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [registered, setRegistered] = useState(false);
  const [verificationEmailSent, setVerificationEmailSent] = useState(true);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    dismissSuccessFeedback();
    if (password !== confirm) {
      setError(t('auth.passwordsDoNotMatch'));
      return;
    }
    setError('');
    setPending(true);
    try {
      const result = await register(email, password, name);
      rememberVerificationReturn(result.id, destination);
      setVerificationEmailSent(result.verification_email_sent !== false);
      setRegistered(true);
      successFeedback(
        language === 'en' ? 'Account created' : 'สร้างบัญชีแล้ว',
        language === 'en' ? 'Close notification' : 'ปิดการแจ้งเตือน',
      );
    } catch (failure) {
      setError(accountFailure(failure, language === 'en'));
    } finally {
      setPending(false);
    }
  };
  if (registered)
    return (
      <LoginLayout titleId="verify-title" story="verify">
        <div className="auth-header-card">
          <Tag tone="amber">{t('auth.createAccount2')}</Tag>
          <h1 id="verify-title">
            {language === 'en' ? 'Verify your email' : 'ยืนยันอีเมล'}
          </h1>
          <p>{t('auth.verifyAccountToContinue')}</p>
        </div>
        <div className="auth-form-body">
          {!verificationEmailSent && (
            <p role="alert" className="auth-error">
              {t('auth.verificationDeliveryFailed')}
            </p>
          )}
          <p className="auth-status-banner">{t('auth.checkInbox')}</p>
          <ResendVerification initialEmail={email} />
        </div>
        <div className="auth-links auth-links-stacked">
          <div className="auth-link-register-prompt">
            <span>{t('auth.alreadyHaveAccountPrompt')}</span>
            <Link to={authLink(paths.login, destination)}>
              {t('auth.signIn')}
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </LoginLayout>
    );
  return (
    <LoginLayout titleId="register-title" story="register">
      <div className="auth-header-card">
        <h1 id="register-title">{t('auth.createAccount')}</h1>
        <p>{t('auth.registerInstructions')}</p>
      </div>
      <form onSubmit={submit} className="auth-form-body">
        <fieldset disabled={pending}>
          <div className="auth-field-group">
            <label htmlFor="display-name">
              <UserRound size={18} aria-hidden="true" />
              {t('auth.displayName')}
            </label>
            <div className="auth-input-wrapper">
              <input
                id="display-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
                maxLength={100}
                placeholder={t('auth.displayName')}
              />
            </div>
          </div>
          <div className="auth-field-group">
            <label htmlFor="email">
              <Mail size={18} aria-hidden="true" />
              {t('auth.emailAddress')}
            </label>
            <div className="auth-input-wrapper">
              <input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
                maxLength={254}
                placeholder="name@company.com"
              />
            </div>
          </div>
          <PasswordField
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
          />
          <small className="auth-password-hint">
            {t('auth.useAtLeast12CharactersMaximum128')}
          </small>
          <div className="auth-field-group">
            <label htmlFor="confirm-password">
              <Lock size={18} aria-hidden="true" />
              {t('auth.confirmPassword')}
            </label>
            <div className="auth-input-wrapper">
              <input
                id="confirm-password"
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                required
                placeholder={t('auth.confirmPassword')}
              />
            </div>
          </div>
          <ErrorMessage message={localize(error ?? '')} />
          <Button type="submit" className="auth-submit-btn">
            {pending ? (
              <>
                <Loading /> {t('auth.creatingAccount')}
              </>
            ) : (
              <>
                {t('auth.createAccount')}
                <ArrowRight size={22} aria-hidden="true" />
              </>
            )}
          </Button>
        </fieldset>
      </form>
      <GoogleAuth mode="register" disabled={pending} returnTo={destination} />
      <div className="auth-links auth-links-stacked">
        <div className="auth-link-register-prompt">
          <span>{t('auth.alreadyHaveAccountPrompt')}</span>
          <Link to={authLink(paths.login, destination)}>
            {t('auth.signIn')}
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </div>
        <div className="auth-link-register-prompt">
          <span>{t('auth.verificationRecoveryPrompt')}</span>
          <Link to={authLink(paths.verifyEmail, destination)}>
            {t('auth.verificationRecoveryAction')}
            <ChevronRight size={18} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </LoginLayout>
  );
}

export function ForgotPasswordPage() {
  const { t, localize, language } = useLanguage();

  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    dismissSuccessFeedback();
    setError('');
    setMessage('');
    setPending(true);
    try {
      await forgotPassword(email);
      const instructions =
        language === 'en'
          ? 'If an eligible account exists, check your email for reset instructions.'
          : 'หากบัญชีมีสิทธิ์ โปรดตรวจสอบอีเมลสำหรับคำแนะนำในการตั้งรหัสผ่านใหม่';
      setMessage(instructions);
      successFeedback(
        language === 'en' ? 'Request received' : 'รับคำขอแล้ว',
        language === 'en' ? 'Close notification' : 'ปิดการแจ้งเตือน',
        instructions,
      );
    } catch (failure) {
      setError(accountFailure(failure, language === 'en'));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthLayout titleId="forgot-title" story="recover">
      <div className="auth-header-card">
        <Tag tone="amber">
          <KeyRound size={17} aria-hidden="true" />
          {t('auth.accountRecovery')}
        </Tag>
        <h1 id="forgot-title">{t('auth.forgotPasswordTitle')}</h1>
        <p>{t('auth.forgotPasswordInstructions')}</p>
      </div>
      <form onSubmit={submit} className="auth-form-body">
        <fieldset disabled={pending}>
          <div className="auth-field-group">
            <label htmlFor="email">
              <Mail size={18} aria-hidden="true" />
              {t('auth.emailAddress')}
            </label>
            <div className="auth-input-wrapper">
              <input
                id="email"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                autoComplete="email"
                required
                maxLength={254}
                placeholder="name@company.com"
              />
            </div>
          </div>
          <ErrorMessage message={localize(error ?? '')} />
          <Button type="submit" className="auth-submit-btn">
            {pending ? (
              t('auth.sending')
            ) : (
              <>
                {t('auth.requestResetLink')}
                <ArrowRight size={22} aria-hidden="true" />
              </>
            )}
          </Button>
        </fieldset>
      </form>
      {message && <p className="auth-status-banner">{localize(message)}</p>}
      <p className="auth-links">
        <Link to="/login">{t('auth.backToSignIn')}</Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPasswordPage() {
  const { t, localize, language } = useLanguage();

  const [params] = useSearchParams();
  const [token] = useState(() => params.get('token') || '');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [pending, setPending] = useState(false);
  const { clear } = useAuth();
  useEffect(() => {
    if (token)
      window.history.replaceState(window.history.state, '', '/reset-password');
  }, [token]);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending || !token) return;
    dismissSuccessFeedback();
    if (password !== confirm) {
      setError(t('auth.passwordsDoNotMatch'));
      return;
    }
    setError('');
    setPending(true);
    try {
      await resetPassword(token, password);
      clear();
      setDone(true);
      successFeedback(
        language === 'en' ? 'Password changed' : 'เปลี่ยนรหัสผ่านแล้ว',
        language === 'en' ? 'Close notification' : 'ปิดการแจ้งเตือน',
        t('auth.passwordChangedExistingSessionsWereRevoked'),
      );
    } catch (failure) {
      setError(accountFailure(failure, language === 'en'));
    } finally {
      setPending(false);
    }
  };
  return (
    <AuthLayout titleId="reset-title" story="reset">
      <div className="auth-header-card">
        <Tag tone="amber">{t('auth.secureReset')}</Tag>
        <h1 id="reset-title">{t('auth.chooseANewPassword')}</h1>
        {!done && token && <p>{t('auth.resetPasswordInstructions')}</p>}
      </div>
      {done ? (
        <p className="auth-status-banner">
          {t('auth.passwordChangedExistingSessionsWereRevoked')}{' '}
          <Link to="/login">{t('auth.signInAgain')}</Link>.
        </p>
      ) : (
        <>
          {!token && (
            <p role="alert">{t('auth.thisResetLinkIsMissingAToken')}</p>
          )}
          <form onSubmit={submit} className="auth-form-body">
            <fieldset disabled={pending || !token}>
              <PasswordField
                value={password}
                onChange={setPassword}
                autoComplete="new-password"
              />
              <small>{t('auth.useAtLeast12CharactersMaximum128')}</small>
              <label htmlFor="confirm-password">
                {t('auth.confirmPassword')}
              </label>
              <input
                id="confirm-password"
                type="password"
                value={confirm}
                onChange={(event) => setConfirm(event.target.value)}
                autoComplete="new-password"
                required
              />
              <ErrorMessage message={localize(error ?? '')} />
              <Button type="submit" className="auth-submit-btn">
                {pending ? t('auth.resetting') : t('auth.changePassword')}
              </Button>
            </fieldset>
          </form>
          <Link className="auth-recovery-link" to="/forgot-password">
            {t('auth.requestAnotherReset')}
          </Link>
        </>
      )}
      <p className="auth-links">
        <Link to="/login">{t('auth.backToSignIn')}</Link>
      </p>
    </AuthLayout>
  );
}
