/** The signing relay for "Send for signature" (logic and routes: netlify/lib/signServer.ts). */
import { signStore } from '../lib/blobs';
import { handleSign } from '../lib/signServer';

export default async (req: Request, context?: { ip?: string }): Promise<Response> => handleSign(req, { store: signStore(), now: Date.now(), ip: context?.ip });

export const config = { path: ['/api/sign', '/api/sign/*'] };
