'use client';

import { Loader2, Plus } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';

interface Props {
    organizationId: string;
    onInvited: () => void;
}

export function TeamInviteForm({ organizationId, onInvited }: Props) {
    const roleId = useId();
    const explanationId = useId();
    const [isInviteLoading, setIsInviteLoading] = useState(false);
    const [inviteError, setInviteError] = useState<string | null>(null);
    const [inviteSuccess, setInviteSuccess] = useState(false);

    async function handleInvite(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        const form = event.currentTarget;
        const fields = new FormData(form);
        const email = String(fields.get('email') ?? '').trim();
        const role = fields.get('role');
        if (!email || (role !== 'member' && role !== 'viewer')) return;

        setIsInviteLoading(true);
        setInviteError(null);
        setInviteSuccess(false);
        try {
            const res = await fetch('/api/invite', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, organizationId, role }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed to send invite');
            setInviteSuccess(true);
            form.reset();
            onInvited();
        } catch (err) {
            setInviteError(err instanceof Error ? err.message : 'Failed to send invite');
        } finally {
            setIsInviteLoading(false);
        }
    }

    return (
        <form onSubmit={handleInvite} aria-describedby={explanationId} className="w-full min-w-0 space-y-2">
            <p id={explanationId} className="text-sm text-muted-foreground">
                We'll email them an invite to join this organization. Members can do day-to-day work. Viewers can look, but they can't make changes.
            </p>
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <input
                    name="email"
                    type="email"
                    aria-label="Email address"
                    placeholder="teammate@example.com"
                    className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring sm:w-auto sm:min-w-48 sm:flex-1"
                    required
                />
                <div className="flex items-center gap-2">
                    <label htmlFor={roleId} className="text-sm font-medium">Role</label>
                    <select
                        id={roleId}
                        name="role"
                        defaultValue="member"
                        className="h-10 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                        <option value="member">Member</option>
                        <option value="viewer">Viewer</option>
                    </select>
                </div>
                <button type="submit" disabled={isInviteLoading} className="flex h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50">
                    {isInviteLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                    Add Member
                </button>
            </div>
            {inviteError && <p role="alert" className="text-xs text-red-500">{inviteError}</p>}
            {inviteSuccess && <p role="status" className="text-xs text-green-500">✓ Invitation sent!</p>}
        </form>
    );
}
