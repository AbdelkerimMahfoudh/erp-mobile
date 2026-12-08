/**
 * BRANCH_ENTITLEMENTS=enforce, seen from the app (docs/125). Every refusal `enforce` can send — on a read or a write,
 * for a store never opened or one whose access ended — must reach the app as a known, final answer: the store's own
 * words, never "you lack permission", and never a write the offline queue keeps sending again.
 *
 * The same file is run against the released build's source (iOS 1.0 build 6, `5dcfb74`) — see docs/125 §4.
 */
import { ApiError } from '../lib/api-client';
import { toFriendlyError } from '../lib/errors';
import { classifyError } from '../lib/offline/classify';

/** The bodies the server's interceptor throws under enforce (branch-entitlement.service.ts readRefusal/writeRefusal). */
const ENFORCE_REFUSALS = [
  { code: 'BRANCH_LOCKED', state: 'locked' },
  { code: 'BRANCH_ENTITLEMENT_WRITE_BLOCKED', state: 'expired' },
  { code: 'BRANCH_ENTITLEMENT_WRITE_BLOCKED', state: 'trial_expired' },
  { code: 'BRANCH_ENTITLEMENT_WRITE_BLOCKED', state: 'suspended' },
] as const;

describe('every enforce refusal is a known, final answer in the app', () => {
  it.each(ENFORCE_REFUSALS)('$code ($state): the store’s own words, not retried, not a permission problem', ({ code }) => {
    const error = new ApiError('refused', 403, code);
    const friendly = toFriendlyError(error);
    expect(friendly.titleKey).toBe(code === 'BRANCH_LOCKED' ? 'access.branch.locked.title' : 'access.branch.ended.title');
    expect(friendly.retryable).toBe(false);
    expect(friendly.permissionDenied).toBe(false);
    expect(classifyError(error).kind).toBe('entitlement_blocked');
  });
});
