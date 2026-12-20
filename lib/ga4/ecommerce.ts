export const earnedChannels = {
    organic_search: 'Organic Search',
    organic_shopping: 'Organic Shopping',
    ai_assistant: 'AI Assistant',
} as const;

export type EarnedChannel = keyof typeof earnedChannels;
export const channelKeys = Object.keys(earnedChannels) as EarnedChannel[];

export function isEarnedChannel(value: unknown): value is EarnedChannel {
    return typeof value === 'string' && Object.hasOwn(earnedChannels, value);
}

export function missingEcommerceSchema(error: unknown) {
    return !!error && typeof error === 'object' && 'code' in error &&
        ['42P01', '42703', 'PGRST205', 'PGRST204'].includes(String(error.code));
}

export type DailySale = { day: string; channel_group: EarnedChannel; purchases: number; purchase_revenue: number };
export type ItemSale = { day: string; channel_group: EarnedChannel; item_name: string; items_purchased: number; item_revenue: number };
export type LandingSale = { day: string; landing_page_norm: string; ecommerce_purchases: number; purchase_revenue: number };
