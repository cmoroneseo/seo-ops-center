'use client';

import { User } from 'lucide-react';

interface ProfileInformationCardProps {
    fullName: string;
    email: string;
    onFullNameChange: (value: string) => void;
}

export function ProfileInformationCard({
    fullName,
    email,
    onFullNameChange,
}: ProfileInformationCardProps) {
    return (
        <div className="rounded-xl border border-border bg-card p-6">
            <div className="mb-6 flex items-center gap-4">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-primary/10">
                    <User className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-lg font-medium">Profile Information</h3>
                    <p className="text-sm text-muted-foreground">Update your personal details.</p>
                </div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-2">
                    <label htmlFor="profile-full-name" className="text-sm font-medium">Full Name</label>
                    <input
                        id="profile-full-name"
                        type="text"
                        name="fullName"
                        autoComplete="name"
                        placeholder="Your full name"
                        value={fullName}
                        onChange={(event) => onFullNameChange(event.target.value)}
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                </div>
                <div className="space-y-2">
                    <label htmlFor="profile-email" className="text-sm font-medium">Email</label>
                    <input
                        id="profile-email"
                        type="email"
                        name="email"
                        autoComplete="email"
                        placeholder="name@example.com"
                        value={email}
                        disabled
                        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm disabled:opacity-50"
                    />
                </div>
            </div>
        </div>
    );
}
