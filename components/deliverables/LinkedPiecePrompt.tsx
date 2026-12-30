'use client';

import { useCallback, useEffect, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deliverablesPlanEnabled } from '@/lib/deliverables-plan/flag';
import { findUnshippedPieceForTask } from '@/lib/deliverables-plan/tracking-db';
import type { DeliverablePlanPiece } from '@/lib/deliverables-plan/tracking';
import { createClient } from '@/lib/supabase/client';
import type { Task, TaskStatus } from '@/lib/types';
import { ShippingForm } from './ShippingForm';

export async function pieceForCompletion(db: SupabaseClient, previous: TaskStatus, saved: Pick<Task, 'id' | 'status'>) {
    if (!deliverablesPlanEnabled() || previous === 'done' || saved.status !== 'done') return null;
    // Tracking is optional, including while the pieces migration is rolling out.
    return findUnshippedPieceForTask(db, saved.id).catch(() => null);
}

export function useLinkedPiecePrompt(taskId: string | undefined, open: boolean) {
    const [linked, setLinked] = useState<{ db: SupabaseClient; piece: DeliverablePlanPiece } | null>(null);
    const [completion, setCompletion] = useState<{ parentId: string; previous: TaskStatus; saved: Task } | null>(null);
    const check = useCallback((previous: TaskStatus, saved: Task) => {
        if (!taskId || !open || !deliverablesPlanEnabled()) return;
        setCompletion(saved.status === 'done' ? { parentId: taskId, previous, saved } : null);
    }, [taskId, open]);

    useEffect(() => {
        setLinked(null);
        if (!open || completion?.parentId !== taskId) {
            setCompletion(null);
            return;
        }
        if (!completion) return;
        const db = createClient();
        if (!db) return;
        let cancelled = false;
        void pieceForCompletion(db, completion.previous, completion.saved).then(piece => {
            if (!cancelled && piece) setLinked({ db, piece });
        });
        return () => { cancelled = true; };
    }, [completion, open, taskId]);

    const prompt = open && linked && completion?.parentId === taskId && (
        <LinkedPiecePrompt {...linked} onDismiss={() => setCompletion(null)} />
    );
    return { check, prompt };
}

export function LinkedPiecePrompt({ db, piece, onDismiss }: {
    db: SupabaseClient; piece: DeliverablePlanPiece; onDismiss: () => void;
}) {
    const [confirming, setConfirming] = useState(false);
    return (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm">
            <div role="status" className="[overflow-wrap:anywhere]">Linked deliverable “{piece.title}” is still open.</div>
            {confirming ? <ShippingForm db={db} piece={piece} onCancel={() => setConfirming(false)} onShipped={onDismiss} /> :
                <div className="mt-2 flex gap-4">
                    <button type="button" className="font-medium text-primary" onClick={() => setConfirming(true)}>Mark shipped</button>
                    <button type="button" className="text-muted-foreground" onClick={onDismiss}>Dismiss</button>
                </div>}
        </div>
    );
}
