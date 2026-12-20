import { Router } from 'express';
import { createAuthRouter } from './authRoutes.js';
import { createBudgetRouter } from './budgetRoutes.js';
import { createCategoryRouter } from './categoryRoutes.js';
import { createDashboardRouter } from './dashboardRoutes.js';
import { createHealthRouter } from './healthRoutes.js';
import { createProfileRouter } from './profileRoutes.js';
import { createRecurringPlanRouter } from './recurringPlanRoutes.js';
import { createReportRouter } from './reportRoutes.js';
import { createTargetRouter } from './targetRoutes.js';
import { createTransactionRouter } from './transactionRoutes.js';
import { createAuthService } from '../services/authService.js';

/** Router utama di bawah prefix /api. */
export function createApiRouter(config, {
  authRepository,
  budgetRepository,
  categoryRepository,
  dashboardRepository,
  profileRepository,
  recurringPlanRepository,
  reportRepository,
  targetRepository,
  transactionRepository,
} = {}) {
  const router = Router();
  router.use('/health', createHealthRouter(config));

  if (authRepository) {
    const authService = createAuthService({ config, authRepository });
    router.use('/auth', createAuthRouter({ config, authService, authRepository }));
  }

  if (authRepository && dashboardRepository) {
    router.use('/dashboard', createDashboardRouter({
      authConfig: config.auth, authRepository, dashboardRepository,
    }));
  }

  if (authRepository && profileRepository) {
    router.use('/profile', createProfileRouter({
      authConfig: config.auth, authRepository, profileRepository,
    }));
  }

  if (authRepository && categoryRepository) {
    router.use('/categories', createCategoryRouter({
      authConfig: config.auth, authRepository, categoryRepository,
    }));
  }

  if (authRepository && targetRepository) {
    router.use('/targets', createTargetRouter({
      authConfig: config.auth, authRepository, targetRepository,
    }));
  }

  if (authRepository && transactionRepository) {
    router.use('/transactions', createTransactionRouter({
      authConfig: config.auth, authRepository, transactionRepository,
    }));
  }

  if (authRepository && recurringPlanRepository) {
    router.use('/recurring-plans', createRecurringPlanRouter({
      authConfig: config.auth, authRepository, recurringPlanRepository,
    }));
  }

  if (authRepository && budgetRepository) {
    router.use('/budgets', createBudgetRouter({
      authConfig: config.auth, authRepository, budgetRepository,
    }));
  }

  if (authRepository && reportRepository) {
    router.use('/reports', createReportRouter({
      authConfig: config.auth, authRepository, reportRepository,
    }));
  }

  return router;
}
