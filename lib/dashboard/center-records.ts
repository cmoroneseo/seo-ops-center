import { z } from 'zod';

export const prompts = ['Completed work', 'Blockers', 'Decisions needed', 'Feedback', 'Growth', 'Follow-ups'];
export const dispositions = ['Open', 'Resolved', 'Never onboarded', 'Not applicable'] as const;
export const templates = {
    Hospitality: ['booking_click', 'property_outbound_click', 'buy_tickets_click'],
    Construction: ['estimate_request', 'qualified_call', 'project_inquiry'],
    HVAC: ['service_booking', 'qualified_call', 'quote_request'],
    Ecommerce: ['purchase', 'begin_checkout', 'add_to_cart'],
};
const base = { subject: z.uuid(), revision: z.number().int().min(0).max(1000000) };
export const recordInput = z.discriminatedUnion('kind', [
    z.strictObject({
        ...base,
        kind: z.literal('checkin'),
        key: z.iso.date().refine((v) => new Date(v).getUTCDay() === 1),
        body: z.strictObject({ notes: z.array(z.string().max(4000)).length(6) }),
    }),
    z.strictObject({
        ...base,
        kind: z.literal('audit'),
        key: z.union([z.uuid(), z.literal('onboarding')]),
        body: z.strictObject({ decision: z.enum(dispositions), reason: z.string().trim().min(1).max(1000) }),
    }),
    z.strictObject({
        ...base,
        kind: z.literal('event'),
        key: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/),
        body: z.strictObject({ rule: z.string().trim().min(1).max(500), assignee: z.uuid() }),
    }),
]);
export type RecordInput = z.infer<typeof recordInput>;
export type Saved = RecordInput & { createdAt: string };
export function ruleFor(name: string) {
    if (name === 'qualified_call') return 'Call duration greater than 60 seconds. Deduplicate by call ID.';
    if (name === 'property_outbound_click')
        return 'Capture property title and destination URL on outbound clicks.';
    return 'Verify trigger and source for ' + name + ' before publishing.';
}
