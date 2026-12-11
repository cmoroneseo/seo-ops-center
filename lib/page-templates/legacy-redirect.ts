export function legacyPagePlaybookRedirect(param?: string | readonly string[]): string | null {
    switch (param) {
        case 'service-page':
            return '/page-templates?template=service';
        case 'city-page':
            return '/page-templates?template=location';
        case 'service-in-city':
            return '/page-templates?template=location&from=service-in-city';
        default:
            return null;
    }
}
