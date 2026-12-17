import { db } from '../config/database';
import { AuthEvent } from '../types';
import { PaginationMeta } from '../dto/pagination.dto';
import { LOGIN_FAILURE_EVENT_TYPES } from '../constants/authEvents';

export class AuthRepository {
  async getStats(from?: string, to?: string): Promise<any> {
    let successQuery = db('auth_events').where('event_type', 'login_success');
    if (from && to) {
      successQuery = successQuery.whereBetween('created_at', [from, to]);
    }
    const successResult = await successQuery.count('* as count').first() as any;

    // Failures are recorded under more than one event_type; count all of them.
    let failureQuery = db('auth_events').whereIn('event_type', LOGIN_FAILURE_EVENT_TYPES);
    if (from && to) {
      failureQuery = failureQuery.whereBetween('created_at', [from, to]);
    }
    const failureResult = await failureQuery.count('* as count').first() as any;

    let invalidQuery = db('auth_events').where('event_type', 'token_invalid');
    if (from && to) {
      invalidQuery = invalidQuery.whereBetween('created_at', [from, to]);
    }
    const invalidResult = await invalidQuery.count('* as count').first() as any;

    let expiredQuery = db('auth_events').where('event_type', 'token_expired');
    if (from && to) {
      expiredQuery = expiredQuery.whereBetween('created_at', [from, to]);
    }
    const expiredResult = await expiredQuery.count('* as count').first() as any;

    // pg returns COUNT(*) as a string.
    return {
      successful_logins: Number(successResult?.count ?? 0),
      failed_logins: Number(failureResult?.count ?? 0),
      token_invalid: Number(invalidResult?.count ?? 0),
      token_expired: Number(expiredResult?.count ?? 0),
    };
  }

  async getEvents(page: number, limit: number): Promise<{
    events: AuthEvent[];
    meta: PaginationMeta;
  }> {
    const offset = (page - 1) * limit;
    const total = await db('auth_events').count('*').first() as any;
    
    const events = await db('auth_events')
      .orderBy('created_at', 'desc')
      .limit(limit)
      .offset(offset);

    return {
      events: events as AuthEvent[],
      meta: {
        page,
        limit,
        total: total.count,
        pages: Math.ceil(total.count / limit),
      },
    };
  }
}
