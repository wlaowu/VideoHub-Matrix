import { HttpException, Inject, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { MatrixPairingService, type DeviceContext } from '@gitroom/nestjs-libraries/matrix/devices';

type Proof = Pick<DeviceContext, 'organizationId' | 'identityRef'> & Partial<DeviceContext>;
interface Identity {
  resolve(request: Request): Proof | undefined | Promise<Proof | undefined>;
}

// Only a trusted transport can replace this provider. No client-controlled fallback.
export const deviceIdentity = {
  provide: 'MATRIX_WORKSTATION_IDENTITY',
  inject: [MatrixPairingService],
  useFactory: (pairing: MatrixPairingService) => ({
    resolve: (req: Request) => pairing.authenticate(req.headers.authorization),
  }),
};

export function deny(status: number, code: string): never {
  throw new HttpException({ version: 1, code }, status);
}
export function input(body: Record<string, unknown>, fields: string[]) {
  if (body?.version !== 1 || Object.keys(body).some((k) => k !== 'version' && !fields.includes(k)))
    deny(400, 'INVALID_INPUT');
}

@Injectable()
export class DeviceAdapter {
  constructor(@Inject(deviceIdentity.provide) private readonly identity: Identity) {}
  private readonly verified = new WeakMap<Request, Proof>();
  async identify(req: Request) {
    const proof = this.verified.get(req) ?? (await this.identity.resolve(req));
    if (proof) this.verified.set(req, proof);
    return proof;
  }
  async run<T>(request: Request, work: (actor: DeviceContext) => Promise<T>, register = false) {
    try {
      const actor = await this.identify(request);
      if (!actor?.organizationId || !actor.identityRef) deny(403, 'STATION_DENIED');
      if (!register && (!actor.workstationId || !actor.sessionId)) deny(401, 'SESSION_INVALID');
      return await work(actor as DeviceContext);
    } catch (error) {
      if (error instanceof HttpException) {
        const status = error.getStatus();
        const body = error.getResponse() as { code?: string; version?: number };
        if (body.version === 1 && body.code) throw error;
        if (status === 403) deny(403, 'STATION_DENIED');
        if (status === 401) deny(401, 'SESSION_INVALID');
        if (status === 409) deny(409, 'ASSIGNMENT_CHANGED');
      }
      deny(503, 'AUTH_UNAVAILABLE');
    }
  }
}
