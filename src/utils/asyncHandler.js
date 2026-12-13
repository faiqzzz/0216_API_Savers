/**
 * Pembungkus handler async untuk Express 4 agar rejection Promise
 * diteruskan ke errorHandler terpusat.
 */
export function asyncHandler(handler) {
  return function wrappedAsyncHandler(req, res, next) {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}
