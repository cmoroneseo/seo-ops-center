'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CircleAlert } from 'lucide-react';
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

export function DeliverablesPlanShippingForm({ db, piece, onShipped, onCancel }: Props) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const required = requiresLiveUrl(piece.contentType);

    useEffect(() => {
        const node = dialog.current;
        if (!node || node.open) return;
        if (typeof node.showModal === 'function') node.showModal();
        else node.setAttribute('open', '');
        return () => { if (node?.open) node.close(); };
    }, []);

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
        <dialog ref={dialog} className="planProof" aria-label={`Shipping proof for ${piece.title}`}
            onCancel={event => { event.preventDefault(); if (!pending) onCancel(); }}>
            <form noValidate onSubmit={confirm}>
                <fieldset className="planProofFields" disabled={pending}>
                    <legend>{required ? 'Live URL (required)' : 'Proof link or short note (required)'}</legend>
                    <p className="muted">{piece.title}</p>
                    <label>
                        {required ? 'Live URL (required)' : 'Proof link'}
                        <input name="proofUrl" type="url" required={required}
                            aria-label={required ? 'Live URL (required)' : 'Proof link'} placeholder="https://" />
                    </label>
                    <label>
                        Proof note
                        <textarea name="proofNote" rows={3} aria-label="Proof note"
                            placeholder={required ? 'Optional note' : 'Short proof note (at least 3 characters)'} />
                    </label>
                    {error && <div role="alert" className="planError"><CircleAlert aria-hidden="true" />{error}</div>}
                    <div className="planProofActions">
                        <button type="button" className="planBtn" onClick={onCancel}>Cancel</button>
                        <button type="submit" className="planBtn primary">{pending ? 'Saving…' : 'Confirm shipped'}</button>
                    </div>
                </fieldset>
            </form>
        </dialog>
    );
}
