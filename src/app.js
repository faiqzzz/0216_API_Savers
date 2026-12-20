import express from 'express';
import { createApiRouter } from './routes/index.js';
import { createAuthRepository } from './repositories/authRepository.js';
import { createBudgetRepository } from './repositories/budgetRepository.js';
import { createCategoryRepository } from './repositories/categoryRepository.js';
import { createDashboardRepository } from './repositories/dashboardRepository.js';
import { createProfileRepository } from './repositories/profileRepository.js';
import { createRecurringPlanRepository } from './repositories/recurringPlanRepository.js';
import { createReportRepository } from './repositories/reportRepository.js';
import { createTargetRepository } from './repositories/targetRepository.js';
import { createTransactionRepository } from './repositories/transactionRepository.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import { errorHandler } from './middleware/errorHandler.js';

export function createApp(config, {
  pool = null,
  authRepository = null,
  budgetRepository = null,
  categoryRepository = null,
  dashboardRepository = null,
  profileRepository = null,
  recurringPlanRepository = null,
  reportRepository = null,
  targetRepository = null,
  transactionRepository = null,
} = {}) {
  const app = express();
  const resolvedAuthRepository = authRepository || (pool ? createAuthRepository(pool) : null);
  const resolvedBudgetRepository = budgetRepository || (pool ? createBudgetRepository(pool) : null);
  const resolvedCategoryRepository = categoryRepository || (pool ? createCategoryRepository(pool) : null);
  const resolvedDashboardRepository = dashboardRepository || (pool ? createDashboardRepository(pool) : null);
  const resolvedProfileRepository = profileRepository || (pool ? createProfileRepository(pool) : null);
  const resolvedRecurringPlanRepository = recurringPlanRepository || (pool ? createRecurringPlanRepository(pool) : null);
  const resolvedReportRepository = reportRepository || (pool ? createReportRepository(pool) : null);
  const resolvedTargetRepository = targetRepository || (pool ? createTargetRepository(pool) : null);
  const resolvedTransactionRepository = transactionRepository || (pool ? createTransactionRepository(pool) : null);

  app.disable('x-powered-by');
  if (config.nodeEnv === 'production' || config.nodeEnv === 'demo') {
    app.set('trust proxy', 1);
  }
  app.use(express.json({ limit: config.http.jsonBodyLimit }));
  app.use('/api', createApiRouter(config, {
    authRepository: resolvedAuthRepository,
    budgetRepository: resolvedBudgetRepository,
    categoryRepository: resolvedCategoryRepository,
    dashboardRepository: resolvedDashboardRepository,
    profileRepository: resolvedProfileRepository,
    recurringPlanRepository: resolvedRecurringPlanRepository,
    reportRepository: resolvedReportRepository,
    targetRepository: resolvedTargetRepository,
    transactionRepository: resolvedTransactionRepository,
  }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
