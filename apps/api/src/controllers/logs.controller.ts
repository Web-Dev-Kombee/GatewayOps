import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth.middleware';
import { LogsService } from '../services/logs.service';
import { AppError } from '../middleware/errorHandler';

const logsService = new LogsService();

/**
 * A date or ISO date-time whose calendar date really exists. Date.parse alone is not
 * enough: it accepts "2024-02-30", which Postgres rejects with an error.
 */
function isValidDateInput(value: string): boolean {
  if (Number.isNaN(Date.parse(value))) return false;
  const day = value.match(/^(\d{4}-\d{2}-\d{2})/)?.[1];
  if (!day) return true;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day;
}

export class LogsController {
  async findAll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const {
        page = '1',
        limit = '10',
        service,
        statusCode,
        from,
        to,
        search,
      } = req.query as {
        page?: string;
        limit?: string;
        service?: string;
        statusCode?: string;
        from?: string;
        to?: string;
        search?: string;
      };

      // Reject unparseable dates with a clear 400 instead of a database error (500).
      for (const [name, value] of [['from', from], ['to', to]] as const) {
        if (value && !isValidDateInput(value)) {
          throw new AppError(400, `Invalid "${name}" date: ${value}`);
        }
      }

      const result = await logsService.getLogs({
        page: parseInt(page, 10),
        limit: parseInt(limit, 10),
        service,
        statusCode: statusCode && !Number.isNaN(parseInt(statusCode, 10))
          ? parseInt(statusCode, 10)
          : undefined,
        from,
        to,
        search,
      });

      res.json(result);
    } catch (error) {
      next(error);
    }
  }

  async findOne(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const log = await logsService.getLogById(id);
      res.json({ data: log });
    } catch (error) {
      next(error);
    }
  }
}
