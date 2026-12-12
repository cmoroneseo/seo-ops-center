'use client';
import { Geist } from 'next/font/google';
import { Layers, Sun, Moon } from 'lucide-react';
import { useTheme } from 'next-themes';
import './review-pilot.css';
const geist = Geist({ subsets: ['latin'], variable: '--review-font', preload: false });

export function ReviewHeader({ client }: { client: string }) {
    const { resolvedTheme, setTheme } = useTheme();
    return (
        <header className={'reviewMast ' + geist.variable}>
            <div>
                <strong>
                    <span>{client.slice(0, 1)}</span>
                    {client}
                </strong>
                <span>Private review</span>
                <b>
                    <Layers size={18} /> Marketing Empire Group
                </b>
                <button
                    aria-label="Switch theme"
                    onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
                >
                    <Sun className="hidden dark:block" size={18} />
                    <Moon className="dark:hidden" size={18} />
                </button>
            </div>
        </header>
    );
}
