const service = process.env.SERVICE_NAME || 'service';

function fmt(level, msg, meta) {
  const line = { ts: new Date().toISOString(), level, service, msg };
  if (meta !== undefined) line.meta = meta instanceof Error ? { error: meta.message, stack: meta.stack } : meta;
  return JSON.stringify(line);
}

export const logger = {
  info: (msg, meta) => console.log(fmt('info', msg, meta)),
  warn: (msg, meta) => console.warn(fmt('warn', msg, meta)),
  error: (msg, meta) => console.error(fmt('error', msg, meta)),
};
