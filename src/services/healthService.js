/**
 * Layanan health check dasar.
 * Sengaja hanya mengembalikan metadata aman tanpa kredensial atau detail internal.
 */
export function getHealthStatus(config) {
  return {
    status: 'ok',
    service: config.serviceName,
    environment: config.nodeEnv,
    timestamp: new Date().toISOString(),
  };
}
