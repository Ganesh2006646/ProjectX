FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace @projectx/web --include-workspace-root=false
COPY apps/web apps/web
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ARG NEXT_PUBLIC_WEBHOOK_URL
ARG API_PROXY_TARGET
RUN npm run build --workspace @projectx/web
EXPOSE 3000
CMD ["npm", "run", "start", "--workspace", "@projectx/web"]
