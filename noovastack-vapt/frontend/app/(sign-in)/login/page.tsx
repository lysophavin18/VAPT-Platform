'use client';

import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight, Eye, EyeOff, Fingerprint, Loader2, LockKeyhole, Mail, Pause, Play, ScanLine, ShieldCheck } from 'lucide-react';
import { NstLogo } from '@/components/branding/nst-logo';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { BRAND } from '@/lib/branding';
import { APP_NAME } from '@/lib/constants';
import { loginSchema } from '@/lib/validation';
import type { z } from 'zod';
import styles from './login.module.css';

type LoginValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const [showPassword, setShowPassword] = useState(false);
  const [radarPaused, setRadarPaused] = useState(false);
  const [signInError, setSignInError] = useState('');
  const { login } = useAuth();
  const { control, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<LoginValues>({ resolver: zodResolver(loginSchema), defaultValues: { email: '', password: '', rememberDevice: false } });

  useEffect(() => {
    const emailInput = document.querySelector<HTMLInputElement>('#login-email');
    const passwordInput = document.querySelector<HTMLInputElement>('#login-password');
    if (!emailInput || !passwordInput) return;
    const timer = window.setTimeout(() => {
      if (emailInput.value) setValue('email', emailInput.value, { shouldDirty: true });
      if (passwordInput.value) setValue('password', passwordInput.value, { shouldDirty: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [setValue]);

  async function onSubmit(values: LoginValues) {
    setSignInError('');
    try {
      await login(values.email, values.password);
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'Sign in failed');
    }
  }

  return (
    <main className={styles.shell}>
      <section className={styles.showcase} aria-label="About NoovaStack">
        <div className={styles.brand}><span className={styles.brandIcon}><NstLogo variant="mark" className="h-7 w-7" /></span><span>NoovaStack<small>VAPT PLATFORM</small></span></div>
        <div className={styles.radarFrame}>
          <div className={styles.radar} data-paused={radarPaused} aria-hidden="true">
            <span className={styles.sweep} />
            <span className={styles.core}><ShieldCheck size={32} strokeWidth={1.5} /></span>
            <i /><i /><i />
          </div>
          <div className={styles.radarCaption}>
            <span className={styles.coordinate} aria-hidden="true"><ScanLine size={14} /> ATTACK SURFACE</span>
            <button type="button" className={styles.radarControl} onClick={() => setRadarPaused((paused) => !paused)} aria-label={radarPaused ? 'Resume radar animation' : 'Pause radar animation'}>
              {radarPaused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
            </button>
          </div>
        </div>
        <div className={styles.story}>
          <h2>Find the risk.<br /><span>Track the fix.</span></h2>
          <p>Manage vulnerability assessments, remediation, and retesting in one workspace.</p>
        </div>
      </section>
      <section className={styles.formPanel} aria-labelledby="login-title">
        <div className={styles.formContent}>
          <div className={styles.mobileBrand}><NstLogo variant="mark" className="h-9 w-9" /> <span>NoovaStack</span></div>
          <header className={styles.formHeader}>
            <Fingerprint size={23} className={styles.fingerprint} aria-hidden="true" />
            <h1 id="login-title">Sign in to <span>{APP_NAME}</span></h1>
            <p>Use your work credentials to access your workspace.</p>
          </header>
          <form className={styles.form} onSubmit={handleSubmit(onSubmit)} noValidate>
            <div className={styles.field}>
              <label htmlFor="login-email">Email</label>
              <div className={styles.inputWrap}>
                <Mail size={17} aria-hidden="true" />
                <Controller name="email" control={control} render={({ field }) => <Input id="login-email" name={field.name} type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? 'login-email-error' : undefined} value={field.value} onChange={field.onChange} onBlur={field.onBlur} />} />
              </div>
              {errors.email && <p className={styles.fieldError} id="login-email-error" role="alert">{errors.email.message}</p>}
            </div>
            <div className={styles.field}>
              <label htmlFor="login-password">Password</label>
              <div className={styles.inputWrap}>
                <LockKeyhole size={17} aria-hidden="true" />
                <Controller name="password" control={control} render={({ field }) => <Input id="login-password" name={field.name} className="pr-12" type={showPassword ? 'text' : 'password'} autoComplete="current-password" aria-invalid={Boolean(errors.password)} aria-describedby={errors.password ? 'login-password-error' : undefined} value={field.value} onChange={field.onChange} onBlur={field.onBlur} />} />
                <button type="button" className={styles.visibility} onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? <EyeOff size={17} /> : <Eye size={17} />}</button>
              </div>
              {errors.password && <p className={styles.fieldError} id="login-password-error" role="alert">{errors.password.message}</p>}
            </div>
            {signInError && <p className={styles.signInError} role="alert">{signInError}</p>}
            <Button type="submit" className={styles.submit} disabled={isSubmitting} aria-busy={isSubmitting}>{isSubmitting ? <><Loader2 size={17} className="motion-safe:animate-spin" aria-hidden="true" /> Signing in…</> : <>Sign In <ArrowRight size={17} aria-hidden="true" /></>}</Button>
          </form>
          <div className={styles.links}><a href="/forgot-password">Forgot password?</a></div>
          <footer className={styles.footer}>{BRAND.companyName}</footer>
        </div>
      </section>
    </main>
  );
}
