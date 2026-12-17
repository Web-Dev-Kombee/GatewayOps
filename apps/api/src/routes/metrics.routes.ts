import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { roleGuard } from '../middleware/roleGuard';
import { MetricsController } from '../controllers/metrics.controller';

const router = Router();
const controller = new MetricsController();

// Everything under /admin requires a valid token AND the admin role.
// Mounted before any route so it always runs first: Express runs handlers in
// order, and a guard listed after the handler never executes.
router.use('/admin', authMiddleware, roleGuard('admin'));

router.get('/summary', (req, res, next) => controller.getSummary(req, res, next));
router.get('/requests-over-time', (req, res, next) => controller.getRequestsOverTime(req, res, next));
router.get('/error-trends', (req, res, next) => controller.getErrorTrends(req, res, next));
router.get('/service-distribution', (req, res, next) => controller.getServiceDistribution(req, res, next));
router.get('/admin/detailed', (req, res, next) => controller.getDetailedMetrics(req, res, next));

export default router;
