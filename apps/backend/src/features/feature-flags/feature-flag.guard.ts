import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PURPOSE_FLAGS, type FlagKey } from './flag-catalog.js';
import { FeatureFlagsService } from './services/feature-flags.service.js';

const FLAGS = 'lens:feature-flags';
const PURPOSE = 'lens:feature-flags:purpose';
/** New paid/online work behind these kill switches. Put after AccessTokenGuard so 401 stays 401. */
export const RequireFlag = (...keys: FlagKey[]) => SetMetadata(FLAGS, keys);
/** Also require the flag of `body.purpose` (calendar-draft → calendarDraft, rag-index → ragIndex). */
export const RequirePurposeFlag = () => SetMetadata(PURPOSE, true);

@Injectable()
export class FeatureFlagGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly flags: FeatureFlagsService) {}
  async canActivate(context: ExecutionContext) {
    const targets = [context.getHandler(), context.getClass()];
    const keys = [...(this.reflector.getAllAndMerge<FlagKey[]>(FLAGS, targets) ?? [])];
    if (this.reflector.getAllAndOverride<boolean>(PURPOSE, targets)) {
      const purpose = (context.switchToHttp().getRequest().body as { purpose?: unknown } | undefined)?.purpose;
      const key = typeof purpose === 'string' && Object.hasOwn(PURPOSE_FLAGS, purpose) ? PURPOSE_FLAGS[purpose] : undefined;
      if (key) keys.push(key);
    }
    if (keys.length) await this.flags.assert(...keys);
    return true;
  }
}
