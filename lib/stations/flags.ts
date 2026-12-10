export function stationLineEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.STATION_LINE_ENABLED === 'true';
}
