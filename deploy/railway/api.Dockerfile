# Railway: NATEAT API (build context = repo root).
# Applies database/init/*.sql on first boot (empty DB), then starts Express on $PORT.
FROM node:20-alpine
WORKDIR /app
COPY backend/package.json backend/
RUN cd backend && npm install --omit=dev --no-audit --no-fund
COPY backend backend
COPY database/init database/init
WORKDIR /app/backend
ENV NODE_ENV=production
CMD ["sh", "-c", "node scripts/init-db.js && node server.js"]
