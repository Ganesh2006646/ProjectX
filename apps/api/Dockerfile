FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json prisma.config.ts ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @projectx/api --include-workspace-root=false
COPY apps/api apps/api
RUN npm run db:generate --workspace @projectx/api && npm run build --workspace @projectx/api
EXPOSE 4000
CMD ["node", "apps/api/dist/server.js"]
