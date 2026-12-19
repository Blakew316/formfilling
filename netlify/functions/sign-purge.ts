/** Deletes expired signing links once a day; reads also delete expired links when they touch them. */
import { signStore } from '../lib/blobs';
import { purgeExpired } from '../lib/signServer';

export default async (): Promise<Response> => {
  await purgeExpired(signStore(), Date.now());
  return new Response(null, { status: 204 });
};

export const config = { schedule: '@daily' };
