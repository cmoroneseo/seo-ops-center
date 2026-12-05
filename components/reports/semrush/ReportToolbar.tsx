'use client';

import { useState } from 'react';
import { ArrowDownToLine, CalendarDays, ChevronDown, FileText, MapPin, Square, SquareCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { SEMRUSH_MAX_LOCATIONS, type SemrushPositionCampaign } from '@/lib/reports/position-tracking-semrush';
import { RANGE_PRESET_LABELS, type RangePreset } from '@/lib/reports/position-tracking-semrush-range';
import { locationsTriggerLabel, rangeTriggerLabel, type CheckRange } from '@/lib/reports/position-tracking-semrush-ui';

const presets: RangePreset[] = ['last_check', 'last_month', 'last_3_months', 'custom'];
const selectClass = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm';
const dateLabel = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

export function ReportToolbar({
    campaigns, selectedIds, dates, preset, range, onLocationsChange, onPresetChange, onRangeChange, onSpreadsheet, onPdf,
}: {
    campaigns: readonly SemrushPositionCampaign[];
    selectedIds: readonly string[];
    dates: readonly string[];
    preset: RangePreset;
    range: CheckRange | null;
    onLocationsChange?: (ids: string[]) => void;
    onPresetChange?: (preset: RangePreset) => void;
    onRangeChange?: (range: CheckRange) => void;
    onSpreadsheet?: () => void;
    onPdf?: () => void;
}) {
    const [rangeOpen, setRangeOpen] = useState(false);
    const locationsLabel = locationsTriggerLabel(selectedIds, campaigns);
    const rangeLabel = rangeTriggerLabel(preset, range);
    return (
        <div className="print-hidden space-y-2">
            <div role="group" aria-label="Semrush report controls" className="flex flex-wrap items-center gap-2">
                {campaigns.length > 1 && (
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button type="button" variant="outline" className="max-w-full" aria-label={`Locations, ${locationsLabel}`} disabled={!onLocationsChange}>
                                <MapPin aria-hidden /><span className="truncate">{locationsLabel}</span><ChevronDown aria-hidden />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent align="start" aria-label="Locations" className="w-80 max-w-[calc(100vw-2rem)] p-0">
                            <Command>
                                <CommandInput aria-label="Find a location" placeholder="Find a location" />
                                <CommandList className="p-1">
                                    <CommandEmpty>No matching locations.</CommandEmpty>
                                    {campaigns.map(campaign => {
                                        const checked = selectedIds.includes(campaign.id);
                                        const Checkbox = checked ? SquareCheck : Square;
                                        const label = campaign.location ?? campaign.title;
                                        const details = [campaign.device, campaign.engine, campaign.language?.toUpperCase()].filter(Boolean).join(' · ');
                                        return (
                                            <CommandItem key={campaign.id} value={campaign.id} keywords={[label, details]} aria-label={`${label}, ${details}, ${checked ? 'checked' : 'unchecked'}`}
                                                onSelect={() => onLocationsChange?.(checked ? selectedIds.filter(id => id !== campaign.id) : [...selectedIds, campaign.id])}
                                                disabled={!checked && selectedIds.length >= SEMRUSH_MAX_LOCATIONS}>
                                                <Checkbox aria-hidden />
                                                <span className="min-w-0">
                                                    <span className="block truncate">{label}</span>
                                                    {details && <span className="block text-xs text-muted-foreground">{details}</span>}
                                                </span>
                                            </CommandItem>
                                        );
                                    })}
                                </CommandList>
                            </Command>
                        </PopoverContent>
                    </Popover>
                )}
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
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                    <Button type="button" variant="outline" disabled={!onSpreadsheet} onClick={onSpreadsheet}><ArrowDownToLine aria-hidden />Download spreadsheet</Button>
                    <Button type="button" variant="outline" disabled={!onPdf} onClick={onPdf}><FileText aria-hidden />Download PDF</Button>
                </div>
            </div>
            <p className="text-xs text-muted-foreground">Each report uses about 10 Semrush units per keyword per location. Reopening a report you already loaded is free.</p>
        </div>
    );
}
