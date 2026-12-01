# Railway: NATEAT user app (build context = repo root). Static SPA served on $PORT.
FROM node:20-alpine AS build
WORKDIR /app
COPY frontend/frontend-user/package.json ./
RUN npm install --no-audit --no-fund --legacy-peer-deps
COPY frontend/frontend-user ./
# Railway passes the service variable VITE_API_BASE_URL in as a build arg.
ARG VITE_API_BASE_URL
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
RUN rm -f .env && npm run build

FROM node:20-alpine
RUN npm install -g serve@14 --no-audit --no-fund
COPY --from=build /app/dist /site
CMD ["sh", "-c", "serve -s /site -l tcp://0.0.0.0:${PORT:-8080}"]
