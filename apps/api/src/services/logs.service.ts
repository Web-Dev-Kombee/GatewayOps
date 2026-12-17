import { LogsRepository } from '../repositories/logs.repository';
import { LogsQueryParams } from '../dto/logs.dto';

const logsRepo = new LogsRepository();
const MAX_LIMIT = 100;

export class LogsService {
  async getLogs(params: LogsQueryParams) {
    // Guard against NaN / zero / negative values from the query string.
    const page = Number.isInteger(params.page) && params.page! >= 1 ? params.page! : 1;
    const limit = Number.isInteger(params.limit) && params.limit! >= 1
      ? Math.min(params.limit!, MAX_LIMIT)
      : 10;

    return await logsRepo.findAll({
      ...params,
      page,
      limit,
    });
  }

  async getLogById(id: string) {
    return await logsRepo.findById(id);
  }
}
