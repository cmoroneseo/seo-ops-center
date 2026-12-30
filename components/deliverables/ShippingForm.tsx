'use client';

import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { requiresLiveUrl, validateShippingProof, type DeliverablePlanPiece } from '@/lib/deliverables-plan/tracking';
import { markDeliverablePieceShipped } from '@/lib/deliverables-plan/tracking-db';
import { parseHttpUrl } from '@/lib/search-reporting/proof';

interface Props {
    db: SupabaseClient;
    piece: DeliverablePlanPiece;
    onShipped: (piece: DeliverablePlanPiece) => void;
    onCancel: () => void;
}

export function ShippingForm({ db, piece, onShipped, onCancel }: Props) {
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const required = requiresLiveUrl(piece.contentType);

    async function confirm(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pending) return;
        const fields = new FormData(event.currentTarget);
        const proof = validateShippingProof(piece.contentType, {
            proofUrl: String(fields.get('proofUrl')).trim(),
            proofNote: String(fields.get('proofNote')).trim(),
        });
        if (!proof.ok) return setError(proof.error);
        if (proof.proofUrl && !parseHttpUrl(proof.proofUrl)) return setError('Enter a live HTTP or HTTPS URL.');
        setError('');
        setPending(true);
        try {
            onShipped(await markDeliverablePieceShipped(db, piece.id, proof));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not mark this item shipped. Please try again.');
        } finally {
            setPending(false);
        }
    }

    return (
        <form noValidate onSubmit={confirm} aria-label={`Shipping proof for ${piece.title}`}
            className="mt-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
            <fieldset className="min-w-0 space-y-3" disabled={pending}>
                <legend className="mb-2 font-medium">{required ? 'Live URL (required)' : 'Proof link or short note (required)'}</legend>
                <input name="proofUrl" type="url" required={required} aria-label={required ? 'Live URL (required)' : 'Proof link'}
                    placeholder="https://" className="w-full rounded-md border border-border bg-card px-3 py-2" />
                <textarea name="proofNote" rows={2} aria-label="Proof note"
                    placeholder={required ? 'Optional note' : 'Short proof note (at least 3 characters)'}
                    className="block w-full rounded-md border border-border bg-card px-3 py-2" />
                {error && <div role="alert" className="text-destructive">{error}</div>}
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={onCancel} className="rounded-md px-3 py-2 hover:bg-muted">Cancel</button>
                    <button type="submit" className="rounded-md bg-primary px-3 py-2 font-medium text-primary-foreground disabled:opacity-60">
                        {pending ? 'Saving…' : 'Confirm shipped'}
                    </button>
                </div>
            </fieldset>
        </form>
    );
}
