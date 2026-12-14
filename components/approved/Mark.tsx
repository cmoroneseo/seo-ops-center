import type { ClientProject } from '@/lib/types';

export function Mark({ client, name }: { client?: ClientProject; name: string }) {
    return (
        <span className="logo">
            {client?.logoUrl ? (
                <img width={25} height={25} alt="" src={client.logoUrl} />
            ) : (
                <b>{name?.slice(0, 1).toUpperCase()}</b>
            )}
        </span>
    );
}
