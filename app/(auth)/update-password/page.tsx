'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getPasswordRecoverySession, MIN_PASSWORD_LENGTH } from '@/lib/security/password-recovery';
import { createClient } from '@/lib/supabase/client';

export default function UpdatePasswordPage() {
    const [recoverySession, setRecoverySession] = useState<string | null>();
    const [password, setPassword] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [error, setError] = useState('');
    const [isSaving, setIsSaving] = useState(false);
    const [updated, setUpdated] = useState(false);
    const supabase = createClient();

    useEffect(() => {
        let active = true;
        const session = supabase
            ? getPasswordRecoverySession(() => supabase.auth.getClaims())
            : Promise.resolve(null);
        void session.then(id => { if (active) setRecoverySession(id); });
        return () => { active = false; };
    }, [supabase]);

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!supabase || !recoverySession || isSaving) return;
        if (password.length < MIN_PASSWORD_LENGTH) {
            setError(`Enter at least ${MIN_PASSWORD_LENGTH} characters.`);
            return;
        }
        if (password !== confirmation) {
            setError('The passwords do not match.');
            return;
        }

        setIsSaving(true);
        setError('');
        try {
            if (await getPasswordRecoverySession(() => supabase.auth.getClaims()) !== recoverySession) {
                setRecoverySession(null);
                return;
            }
            const { error } = await supabase.auth.updateUser({ password });
            if (error) {
                setError(error.message);
                return;
            }
            setPassword('');
            setConfirmation('');
            setUpdated(true);
        } catch {
            setError('We couldn’t update your password. Please try again.');
        } finally {
            setIsSaving(false);
        }
    };

    return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
            <div className="w-full max-w-md space-y-8">
                <h1 className="text-center text-4xl font-bold tracking-tight neon-gradient-text">Set a new password</h1>
                <div className="rounded-xl border border-border bg-card p-8 shadow-lg backdrop-blur-sm">
                    <div role="status" aria-live="polite" className="space-y-4 text-sm text-muted-foreground">
                        {updated ? (
                            <>
                                <p>Your password has been updated.</p>
                                <Link href="/dashboard" className="underline underline-offset-4 hover:text-primary">Continue to SEO OPS</Link>
                            </>
                        ) : recoverySession === undefined ? (
                            <p>Checking your reset link…</p>
                        ) : !recoverySession ? (
                            <>
                                <p>Open a valid reset link in the browser where you requested it. If the link has expired, you can request another.</p>
                                <Link href="/forgot-password" className="underline underline-offset-4 hover:text-primary">Request a new reset link</Link>
                            </>
                        ) : null}
                    </div>
                    {recoverySession && !updated && (
                        <form className="space-y-6" onSubmit={handleSubmit}>
                            {error && (
                                <p role="alert" className="rounded-md border border-red-500/50 bg-red-500/10 p-3 text-sm text-red-500">{error}</p>
                            )}
                            <div className="space-y-2">
                                <label className="text-sm font-medium" htmlFor="password">New password</label>
                                <Input
                                    className="h-10 bg-background"
                                    id="password"
                                    type="password"
                                    autoComplete="new-password"
                                    minLength={MIN_PASSWORD_LENGTH}
                                    aria-describedby="password-length"
                                    value={password}
                                    onChange={event => setPassword(event.target.value)}
                                    required
                                />
                                <p id="password-length" className="text-xs text-muted-foreground">Use at least {MIN_PASSWORD_LENGTH} characters.</p>
                            </div>
                            <div className="space-y-2">
                                <label className="text-sm font-medium" htmlFor="confirm-password">Confirm new password</label>
                                <Input
                                    className="h-10 bg-background"
                                    id="confirm-password"
                                    type="password"
                                    autoComplete="new-password"
                                    minLength={MIN_PASSWORD_LENGTH}
                                    value={confirmation}
                                    onChange={event => setConfirmation(event.target.value)}
                                    required
                                />
                            </div>
                            <Button className="w-full" size="lg" type="submit" disabled={isSaving}>
                                {isSaving ? 'Saving…' : 'Update password'}
                            </Button>
                        </form>
                    )}
                </div>
            </div>
        </main>
    );
}
