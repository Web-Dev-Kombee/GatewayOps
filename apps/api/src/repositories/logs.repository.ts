import { db } from '../config/database';
import { ApiLog } from '../types';
import { LogsQueryParams } from '../dto/logs.dto';
import { PaginationMeta } from '../dto/pagination.dto';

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

    if (from && to) {
      query = query.whereBetween('created_at', [from, to]);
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

    const serviceIds = [...new Set(logs.map((log) => log.service_id))];
    const services = await db('services').select('id', 'name').whereIn('id', serviceIds);
    const serviceNames = new Map(services.map((record) => [record.id, record.name]));
    for (const log of logs) {
      log.service_name = serviceNames.get(log.service_id);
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
