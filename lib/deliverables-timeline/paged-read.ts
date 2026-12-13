interface Page<T> {
    data: T[] | null;
    error: { message: string } | null;
}

export async function readPages<T>(query: (from: number, to: number) => PromiseLike<Page<T>>): Promise<T[]> {
    const size = 500;
    const rows: T[] = [];
    for (let offset = 0; ; offset += size) {
        const { data, error } = await query(offset, offset + size - 1);
        if (error) throw new Error(error.message);
        if (!data) throw new Error('Missing query result');
        rows.push(...data);
        if (data.length < size) return rows;
    }
}
