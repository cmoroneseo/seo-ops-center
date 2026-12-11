import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_LOCATION_PAGE_CAP, pagePlaybookKey, validatePagePlaybookSet } from './uniqueness.ts';

test('duplicate keys ignore case and spacing and preserve tuple boundaries', () => {
    const original = { templateId: 'location', service: 'Hardwood floor', location: 'Example City' } as const;
    const duplicate = { templateId: 'location', service: '  Hardwood\t FLOOR ', location: 'example   city ' } as const;
    assert.equal(pagePlaybookKey(original), pagePlaybookKey(duplicate));
    assert.notEqual(pagePlaybookKey({ ...original, service: 'a|b', location: 'c' }),
        pagePlaybookKey({ ...original, service: 'a', location: 'b|c' }));
    assert.deepEqual(validatePagePlaybookSet([original, duplicate]).errors.map(error => error.code), ['duplicate-key']);
});

test('a service page for a city already covered by a location page is a doorway conflict regardless of order', () => {
    const service = { templateId: 'service', service: 'Hardwood', location: '  EXAMPLE city' } as const;
    const location = { templateId: 'location', service: 'Flooring', location: 'Example City' } as const;
    assert.deepEqual(validatePagePlaybookSet([service, location]).errors.map(error => error.code), ['service-x-city']);
    assert.deepEqual(validatePagePlaybookSet([location, service]).errors.map(error => error.code), ['service-x-city']);
    assert.deepEqual(validatePagePlaybookSet([location, { ...service, location: 'Other City' }]).errors, []);
    assert.deepEqual(validatePagePlaybookSet([location, { ...service, location: undefined }]).errors, []);
});

test('a location page requires a nonblank location', () => {
    for (const location of [undefined, '   ']) {
        assert.deepEqual(validatePagePlaybookSet([{ templateId: 'location', location }]).errors.map(error => error.code),
            ['missing-location']);
    }
});

test('the location cap warns above ten without failing the set', () => {
    assert.equal(DEFAULT_LOCATION_PAGE_CAP, 10);
    const locations = Array.from({ length: 11 }, (_, index) => ({ templateId: 'location' as const, location: 'City ' + index }));
    assert.deepEqual(validatePagePlaybookSet(locations.slice(0, 10)).warnings, []);
    const result = validatePagePlaybookSet(locations);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings.map(warning => warning.code), ['location-cap']);
});
