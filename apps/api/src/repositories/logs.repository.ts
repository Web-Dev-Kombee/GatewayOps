import { db } from '../config/database';
import { ApiLog } from '../types';
import { LogsQueryParams } from '../dto/logs.dto';
import { PaginationMeta } from '../dto/pagination.dto';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export class LogsRepository {
  async findAll(params: LogsQueryParams & { page: number; limit: number }) {
    const { page, limit, service, statusCode, from, to, search } = params;

    // Join once instead of looking up the service per row (N+1).
    // Every filter below is AND-ed: never use orWhere here.
    let query = db('api_logs').join('services', 'api_logs.service_id', 'services.id');

    if (service) {
      // An unknown slug must match nothing, not silently drop the filter.
      query = query.where('services.slug', service);
    }

    if (statusCode !== undefined) {
      if (statusCode >= 1 && statusCode <= 5) {
        // Status class as sent by the UI ("5" = 5xx).
        query = query.whereBetween('api_logs.status_code', [statusCode * 100, statusCode * 100 + 99]);
      } else {
        query = query.where('api_logs.status_code', statusCode);
      }
    }

    if (from) {
      query = query.where('api_logs.created_at', '>=', from);
    }

    if (to) {
      if (DATE_ONLY.test(to)) {
        // A bare date means the whole day: everything before the next midnight.
        query = query.whereRaw(`api_logs.created_at < (?::date + interval '1 day')`, [to]);
      } else {
        query = query.where('api_logs.created_at', '<=', to);
      }
    }

    if (search) {
      query = query.where('api_logs.endpoint', 'like', `%${search}%`);
    }

    const totalResult = await query.clone().count('* as count').first() as any;
    const total = Number(totalResult?.count ?? 0);

    // Pages are 1-based: page 1 -> offset 0.
    const offset = (page - 1) * limit;

    const logs = await query
      .select('api_logs.*', 'services.name as service_name')
      .orderBy('api_logs.created_at', 'desc')
      // Tiebreaker: rows sharing a timestamp must keep a stable order across pages.
      .orderBy('api_logs.id', 'desc')
      .limit(limit)
      .offset(offset);

    // Shape matches PaginatedResponse<T> ({ data, meta }) consumed by the web app.
    return {
      data: logs as ApiLog[],
      meta: {
        page,
        limit,
        total,
        pages: Math.max(1, Math.ceil(total / limit)),
      } as PaginationMeta,
    };
  }

  async findById(id: string): Promise<ApiLog | null> {
    return await db('api_logs').where('id', id).first();
  }
}
