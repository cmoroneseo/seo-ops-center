export type BasecampDueDateOwner = 'app' | 'basecamp_after_create';

export function basecampDueDateOwner(
    value = process.env.BASECAMP_DUE_DATE_OWNER,
): BasecampDueDateOwner {
    return value === 'basecamp_after_create' ? value : 'app';
}
