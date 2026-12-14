'use client';

import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react';
import { useRouter } from 'next/navigation';
import { openTaskEditor } from '@/app/(staff-preview)/experience/tasks/editor';
import { TaskPilot } from './TaskPilot';
import { CreateTaskModal } from '@/components/tasks/CreateTaskModal';
import { TaskDetailModal } from '@/components/tasks/TaskDetailModal';
import { TimerProvider } from '@/components/providers/timer-provider';
import { ToastGateProvider } from '@/components/providers/toast-gate';
import { FloatingTimer } from '@/components/timer/FloatingTimer';
import { useClients } from '@/lib/hooks/use-clients';
import { TASK_DATA_CHANGED_EVENT } from '@/lib/tasks/my-tasks';
import type { Task } from '@/lib/types';

type Props = Omit<ComponentProps<typeof TaskPilot>, 'editor'> & { organizationId: string };
type Editor = { kind: 'create'; clientId: string } | { kind: 'edit'; task: Task };

export function OwnerTaskWorkspace({ workLinks, organizationId, userId, data, initialClient }: Props) {
    const router = useRouter();
    const [editor, setEditor] = useState<Editor | null>(null);
    const [pending, setPending] = useState(false);
    const [error, setError] = useState('');
    const [created, setCreated] = useState<Task | null>(null);
    const { clients } = useClients({ statuses: ['Active'] });
    const trigger = useRef<HTMLElement | null>(null);
    const refresh = useCallback(() => router.refresh(), [router]);
    useEffect(() => {
        window.addEventListener(TASK_DATA_CHANGED_EVENT, refresh);
        return () => window.removeEventListener(TASK_DATA_CHANGED_EVENT, refresh);
    }, [refresh]);

    async function open(client: string, id?: string) {
        if (pending || editor) return;
        trigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setPending(true);
        setError('');
        try {
            const result = await openTaskEditor(id ?? null, client || null);
            if (!result || result.userId !== userId || result.organizationId !== organizationId ||
                (id && result.task?.id !== id)) {
                setError('Access or task details changed. Reload this page before editing.');
                return;
            }
            setCreated(null);
            setEditor(result.task ? { kind: 'edit', task: result.task } : { kind: 'create', clientId: client });
        } catch {
            setError('Could not open the task editor. Try again.');
        } finally {
            setPending(false);
        }
    }

    function close() {
        if (editor?.kind === 'edit') refresh();
        setEditor(null);
        const opener = trigger.current;
        requestAnimationFrame(() => {
            if (opener?.isConnected) opener.focus({ preventScroll: true });
            else document.querySelector<HTMLButtonElement>('.taskPilot .addTask')?.focus();
        });
    }

    const options = data?.clients.map(c => ({ id: c.id, clientName: c.name })) ?? [];
    return <>
        <TaskPilot workLinks={workLinks} initialClient={initialClient} userId={userId} data={data}
            editor={{ open, pending, error, created }} />
        <TimerProvider>
            <ToastGateProvider>
                <div className="staff-canvas contents">
                    {editor?.kind === 'create' && <CreateTaskModal isOpen onClose={close}
                        organizationId={organizationId} currentUserId={userId} clients={options}
                        defaultClientId={editor.clientId || undefined}
                        defaultClientName={options.find(c => c.id === editor.clientId)?.clientName}
                        onCreated={setCreated} />}
                    {editor?.kind === 'edit' && <TaskDetailModal isOpen task={editor.task}
                        currentUserId={userId} onClose={close}
                        onUpdate={task => setEditor(current => current?.kind === 'edit' &&
                            current.task.id === task.id ? { kind: 'edit', task } : current)} />}
                    <FloatingTimer clients={clients} />
                </div>
            </ToastGateProvider>
        </TimerProvider>
    </>;
}
