/**
 * Helper amplop respons sukses dan error sesuai API_CONTRACT_v0.3.md Bagian 3.
 */
export function sendSuccess(res, data, statusCode = 200, meta = undefined) {
  const payload = meta !== undefined ? { data, meta } : { data };
  return res.status(statusCode).json(payload);
}

export function sendError(res, { statusCode = 500, code, message, fields = undefined }) {
  const errorBody = {
    code,
    message,
  };

  if (fields && typeof fields === 'object' && Object.keys(fields).length > 0) {
    errorBody.fields = fields;
  }

  return res.status(statusCode).json({ error: errorBody });
}
