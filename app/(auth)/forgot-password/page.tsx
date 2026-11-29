'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { requestPasswordReset } from '@/lib/security/password-recovery';
import { createClient } from '@/lib/supabase/client';

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [confirmation, setConfirmation] = useState('');

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setIsLoading(true);
        setConfirmation('');
        const message = await requestPasswordReset(email.trim(), window.location.origin, async (email, options) => {
            await createClient()?.auth.resetPasswordForEmail(email, options);
        });
        setConfirmation(message);
        setIsLoading(false);
    };

    return (
        <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
            <div className="w-full max-w-md space-y-8">
                <div className="text-center">
                    <h1 className="mb-2 text-4xl font-bold tracking-tight neon-gradient-text">Reset your password</h1>
                    <p className="text-muted-foreground">Enter your email to request a reset link.</p>
                </div>
                <div className="rounded-xl border border-border bg-card p-8 shadow-lg backdrop-blur-sm">
                    <form className="space-y-6" onSubmit={handleSubmit}>
                        <div className="space-y-2">
                            <label className="text-sm font-medium" htmlFor="email">Email</label>
                            <Input
                                className="h-10 bg-background"
                                id="email"
                                type="email"
                                autoComplete="email"
                                placeholder="name@example.com"
                                value={email}
                                onChange={event => setEmail(event.target.value)}
                                required
                            />
                        </div>
                        <Button className="w-full" size="lg" type="submit" disabled={isLoading}>
                            {isLoading ? 'Sending…' : 'Send reset link'}
                        </Button>
                    </form>
                    <div role="status" aria-live="polite" className="text-sm text-muted-foreground">
                        {confirmation && <p className="mt-4">{confirmation}</p>}
                    </div>
                    <p className="mt-6 text-center text-sm text-muted-foreground">
                        <Link href="/login" className="underline underline-offset-4 hover:text-primary">Back to sign in</Link>
                    </p>
                </div>
            </div>
        </main>
    );
}
