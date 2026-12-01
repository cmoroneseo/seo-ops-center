import { randomUUID } from 'node:crypto';
import type { createAdminClient } from '@/lib/supabase/admin';
import { isMockupKey, mockupBucket, mockupFiles, validMockupFile, type MockupFileKey } from './mockup';

type Admin = ReturnType<typeof createAdminClient>;
type MockupStorage = ReturnType<Admin['storage']['from']>;

export function mockupStorage(admin: Admin) {
  return admin.storage.from(mockupBucket);
}

export function newMockupObjectKey(orgId: string, uploadId: string, slot: MockupFileKey) {
  return `${orgId}/${uploadId}/${randomUUID()}.${mockupFiles[slot].extension}`;
}

export async function signMockupUpload(storage: MockupStorage, objectKey: string) {
  const { data } = await storage.createSignedUploadUrl(objectKey, { upsert: false });
  return data?.signedUrl ?? null;
}

export async function verifyMockupUpload(
  storage: MockupStorage, orgId: string, slot: MockupFileKey, objectKey: string, expectedSize?: number,
) {
  if (!isMockupKey(objectKey, orgId, mockupFiles[slot].extension)) return false;
  const { data, error } = await storage.info(objectKey);
  const mime = data?.contentType ?? data?.metadata?.mimetype;
  const size = data?.size ?? data?.metadata?.size;
  return !error && !!data && validMockupFile(slot, typeof mime === 'string' ? mime.split(';')[0] : mime, size)
    && (expectedSize === undefined || size === expectedSize);
}
