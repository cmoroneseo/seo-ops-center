'use client';

import { useState } from 'react';
import { ArrowDownToLine, CalendarDays, Check, ChevronDown, FileText, MapPin } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { type SemrushPositionCampaign } from '@/lib/reports/position-tracking-semrush';
import { RANGE_PRESET_LABELS, type RangePreset } from '@/lib/reports/position-tracking-semrush-range';
import { locationsTriggerLabel, rangeTriggerLabel, updatedDateLabel, type CheckRange } from '@/lib/reports/position-tracking-semrush-ui';

const presets: RangePreset[] = ['last_check', 'last_month', 'last_3_months', 'custom'];
const selectClass = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm';
const dateLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function ReportToolbar({
    site, keywordCount, campaigns, selectedId, dates, preset, range, onLocationChange, onPresetChange, onRangeChange, onSpreadsheet, onPdf,
}: {
    campaigns: readonly SemrushPositionCampaign[];
    site?: string;
    keywordCount?: number;
    selectedId: string | null;
    dates: readonly string[];
    preset: RangePreset;
    range: CheckRange | null;
    onLocationChange?: (id: string | null) => void;
    onPresetChange?: (preset: RangePreset) => void;
    onRangeChange?: (range: CheckRange) => void;
    onSpreadsheet?: () => void;
    onPdf?: () => void;
}) {
    const [rangeOpen, setRangeOpen] = useState(false);
    const [locationOpen, setLocationOpen] = useState(false);
    const locationsLabel = locationsTriggerLabel(selectedId, campaigns);
    const options = [{ id: null, label: 'All locations', details: '' }, ...campaigns.map(campaign => ({
        id: campaign.id,
        label: campaign.location ?? campaign.title,
        details: [campaign.device, campaign.engine, campaign.language].filter(Boolean).join(' · '),
    }))];
    const rangeLabel = rangeTriggerLabel(preset, range);
    return (
        <div className="space-y-2 print:hidden">
            <div role="group" aria-label="Keyword report controls" className="flex flex-wrap items-center gap-2">
                {site && <strong className="break-all text-sm">{site}</strong>}
                {campaigns.length === 1 && (
                    <span className="flex min-w-0 items-center gap-1 text-sm text-muted-foreground"><MapPin className="size-4" aria-hidden /><span className="truncate">{locationsTriggerLabel(campaigns[0].id, campaigns)}</span></span>
                )}
                {campaigns.length > 1 && (
                    <Popover open={locationOpen} onOpenChange={setLocationOpen}>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="ghost" size="sm" className="max-w-full text-primary" aria-label={`Locations, ${locationsLabel}`} disabled={!onLocationChange}>
                                <MapPin aria-hidden /><span className="truncate">{locationsLabel}</span><ChevronDown aria-hidden />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" aria-label="Locations" className="w-80 max-w-[calc(100vw-2rem)] p-0">
                            <Command>
                                <CommandInput aria-label="Find a location" placeholder="Find a location" />
                                <CommandList className="p-1">
                                    <CommandEmpty>No matching locations.</CommandEmpty>
                                    {options.map(({ id, label, details }) => (
                                        <CommandItem key={id ?? 'all'} value={id ?? 'all'} keywords={[label, details]}
                                            aria-label={`${label}${details ? `, ${details}` : ''}${selectedId === id ? ', current location' : ''}`}
                                            onSelect={() => {
                                                onLocationChange?.(id);
                                                setLocationOpen(false);
                                            }}>
                                            <Check aria-hidden className={selectedId === id ? 'opacity-100' : 'opacity-0'} />
                                            <span className="min-w-0">
                                                <span className="block truncate">{label}</span>
                                                {details && <span className="block text-xs text-muted-foreground">{details}</span>}
                                            </span>
                                        </CommandItem>
                                    ))}
                                </CommandList>
                            </Command>
                        </PopoverContent>
                    </Popover>
                )}
                {dates[0] && <span className="text-xs text-muted-foreground">Updated {updatedDateLabel(dates[0])}</span>}
                {keywordCount !== undefined && <span className="text-xs text-muted-foreground">Keywords: {keywordCount.toLocaleString('en-US')}</span>}
                <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
                    <Popover open={rangeOpen && dates.length >= 2} onOpenChange={setRangeOpen}>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" className="max-w-full" aria-label={`Date range, ${rangeLabel}`} disabled={dates.length < 2 || !onPresetChange}>
                                <CalendarDays aria-hidden /><span className="truncate">{rangeLabel}</span><ChevronDown aria-hidden />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" aria-label="Date range" className="w-64 p-2">
                            <div role="group" aria-label="Saved date ranges" className="grid gap-0.5">
                                {presets.map(option => (
                                    <Button key={option} type="button" variant={preset === option ? 'secondary' : 'ghost'} className="justify-start"
                                        aria-pressed={preset === option} onClick={() => {
                                            onPresetChange?.(option);
                                            if (option !== 'custom') setRangeOpen(false);
                                        }}>
                                        {RANGE_PRESET_LABELS[option]}
                                    </Button>
                                ))}
                            </div>
                            {preset === 'custom' && range && (
                                <div className="grid gap-3 border-t border-border px-2 pb-2 pt-3">
                                    <label className="grid gap-1 text-xs font-medium">
                                        Current check
                                        <select className={selectClass} value={range.currentDate} onChange={event => {
                                            const currentDate = event.target.value;
                                            const priorDate = range.priorDate < currentDate ? range.priorDate : dates.find(date => date < currentDate);
                                            if (priorDate) onRangeChange?.({ currentDate, priorDate });
                                        }}>
                                            {dates.slice(0, -1).map(date => <option key={date} value={date}>{dateLabel.format(new Date(date))}</option>)}
                                        </select>
                                    </label>
                                    <label className="grid gap-1 text-xs font-medium">
                                        Compare with
                                        <select className={selectClass} value={range.priorDate} onChange={event => onRangeChange?.({ ...range, priorDate: event.target.value })}>
                                            {dates.filter(date => date < range.currentDate).map(date => <option key={date} value={date}>{dateLabel.format(new Date(date))}</option>)}
                                        </select>
                                    </label>
                                </div>
                            )}
                        </PopoverContent>
                    </Popover>
                    <Button type="button" variant="outline" disabled={!onSpreadsheet} onClick={onSpreadsheet}><ArrowDownToLine aria-hidden />Download spreadsheet</Button>
                    <Button type="button" variant="outline" disabled={!onPdf} onClick={onPdf}><FileText aria-hidden />Download PDF</Button>
                </div>
            </div>
            <p className="text-xs text-muted-foreground">Each report uses about 10 Semrush units per keyword per location. Reopening a report you already loaded is free.</p>
        </div>
    );
}
