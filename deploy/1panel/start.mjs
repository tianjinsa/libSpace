process.env.NODE_ENV = 'production';
process.env.HOST ||= '0.0.0.0';
process.env.PORT ||= '3100';
await import('./apps/server/dist/index.js');
