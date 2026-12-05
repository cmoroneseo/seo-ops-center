import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { SemrushPositionRow } from '@/lib/reports/position-tracking-semrush';
import { shortPath } from '@/lib/reports/position-tracking-semrush-summary';
import { ChangePill } from './ChangePill';

const columns = ['Keyword', 'Position', 'Change', 'Previous', 'Ranking page'];

export function KeywordTable({ rows, label }: { rows: readonly SemrushPositionRow[]; label: string }) {
    return (
        <div tabIndex={0} role="region" aria-label={`Keyword rankings for ${label}`}>
            <Table className="min-w-[36rem] table-fixed">
                <TableCaption className="sr-only">Keyword rankings for {label}</TableCaption>
                <TableHeader className="bg-muted/40">
                    <TableRow>
                        {columns.map((column, index) => <TableHead key={column} scope="col" className={`text-xs text-muted-foreground ${index === 0 ? 'w-[32%]' : index === 4 ? 'w-[26%]' : ''}`}>{column}</TableHead>)}
                    </TableRow>
                </TableHeader>
                <TableBody>
                    {rows.map(row => {
                        const path = shortPath(row.url);
                        return (
                            <TableRow key={row.keyword}>
                                <th scope="row" className="wrap-break-word px-3 py-2 text-left font-medium">{row.keyword}</th>
                                <TableCell className="py-2 tabular-nums">{row.position ?? '—'}</TableCell>
                                <TableCell className="py-2"><ChangePill row={row} /></TableCell>
                                <TableCell className="py-2 tabular-nums text-muted-foreground">{row.priorPosition ?? '—'}</TableCell>
                                <TableCell className="py-2">
                                    {path && row.url ? <a href={row.url} title={row.url} target="_blank" rel="noopener noreferrer" className="block truncate text-primary underline-offset-2 hover:underline">{path}</a> : '—'}
                                </TableCell>
                            </TableRow>
                        );
                    })}
                </TableBody>
            </Table>
        </div>
    );
}
