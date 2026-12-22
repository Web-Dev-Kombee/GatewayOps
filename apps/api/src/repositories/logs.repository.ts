import { db } from '../config/database';
import { ApiLog } from '../types';
import { LogsQueryParams } from '../dto/logs.dto';
import { PaginationMeta } from '../dto/pagination.dto';

function isDateOnly(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function startOfUtcDay(date: string, daysLater = 0): string {
  const day = new Date(`${date}T00:00:00.000Z`);
  day.setUTCDate(day.getUTCDate() + daysLater);
  return day.toISOString();
}

export class LogsRepository {
  async findAll(params: LogsQueryParams & { page: number; limit: number }) {
    const { page, limit, service, statusCode, from, to, search } = params;

    let query = db('api_logs');

    if (service) {
      const serviceRecord = await db('services').where('slug', service).first();
      if (serviceRecord) {
        query = query.where('service_id', serviceRecord.id);
      }
    }

    if (statusCode) {
      query = query.orWhere('status_code', statusCode);
    }

    if (from) {
      query = query.where('created_at', '>=', isDateOnly(from) ? startOfUtcDay(from) : from);
    }

    if (to) {
      // A bare end date includes that whole day, so stop just before the next one.
      query = isDateOnly(to)
        ? query.where('created_at', '<', startOfUtcDay(to, 1))
        : query.where('created_at', '<=', to);
    }

    if (search) {
      query = query.where('endpoint', 'like', `%${search}%`);
    }

    const total = await query.clone().count('* as count').first() as any;
    const offset = page * limit;

    const logs = await query
      .orderBy('created_at', 'desc')
      .limit(limit)
      .offset(offset);

    for (const log of logs) {
      const service = await db('services').where('id', log.service_id).first();
      (log as any).service_name = service?.name;
    }

    return {
      logs: logs as ApiLog[],
      meta: {
        page,
        limit,
        total: total.count,
        pages: Math.ceil(total.count / limit),
      } as PaginationMeta,
    };
  }

  async findById(id: string): Promise<ApiLog | null> {
    return await db('api_logs').where('id', id).first();
  }
}
